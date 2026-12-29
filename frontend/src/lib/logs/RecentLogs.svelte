<!--
  The dashboard's newest log lines, from every container in the cluster: the
  counterpart of its recent events. The heading leads to the log overview, and a
  row to that line opened there, among the ones around it.
-->
<script lang="ts">
    import { untrack } from 'svelte';
    import { LogService } from '../../../bindings/github.com/k8sdockside/k8sdockside/internal/services';
    import { DASHBOARD, LOG_OVERVIEW } from '../catalogue';
    import { formatTime } from '../datetime.svelte';
    import type { Row } from '../state/adopt';
    import { fields } from '../state/fields';
    import { resourceTabId } from '../state/panes';
    import { workspace } from '../state/workspace.svelte';
    import { everyWhileVisible } from '../visibility';
    import { LEVELS, adoptOverview, headline, sortEntries, type Entry, type Level, type Overview } from './model';
    import RecentList, { STEP } from './RecentList.svelte';

    interface Props {
        contextId: string;
        /** Changes when the dashboard is refreshed by hand. */
        refreshKey?: number;
    }

    let { contextId, refreshKey = 0 }: Props = $props();

    type Choice = 'all' | Exclude<Level, ''>;
    const CHOICES: { value: Choice; label: string }[] = [
        { value: 'all', label: 'All' },
        ...LEVELS.flatMap((l) => (l.level ? [{ value: l.level, label: l.label }] : [])),
    ];
    /** The same half-minute as the rest of the dashboard. */
    const REFRESH_MS = 30_000;
    const COLUMNS = ['Time', 'Level', 'Namespace', 'Pod', 'Message'];

    const tab = untrack(() => resourceTabId(contextId, DASHBOARD));
    let chosen = $state<Choice>(fields.recall(tab, 'recent logs', 'all'));
    $effect(() => fields.keep(tab, 'recent logs', chosen));

    let latest = $state.raw<Overview | null>(null);
    /** The level `latest` was read for, which is not yet the chosen one just after a click. */
    let readFor = $state<Choice>('all');
    let answered = $derived(readFor === chosen);
    /** Whether what is here was read further back than the first few lines. */
    let deep = $state(false);
    let error = $state('');
    let reading = $state(false);
    /** Whether it is older lines that are being read. */
    let fetching = $state(false);
    let count = $state(STEP);
    /** Further back than the newest lines, and so left still. */
    let held = $derived(count > STEP);
    /** Which reading is the current one, so a slow one cannot land over it. */
    let turn = 0;

    // Compared by value, so that being handed the same cluster again neither
    // clears the lines nor reads them once more.
    let cluster = $derived(contextId);

    // Another cluster's lines must not stand under this one's name.
    $effect(() => {
        void cluster;
        latest = null;
    });
    // Another level starts from its newest lines. The ones here stay until it
    // has been read, those of them that are of that level.
    $effect(() => {
        void [cluster, chosen];
        error = '';
        count = STEP;
    });

    /** Reads the lines, up to a moment when they are to join the ones on screen. */
    async function read(further: boolean, until = Infinity): Promise<boolean> {
        const mine = ++turn;
        const level = chosen;
        reading = true;
        try {
            const result = adoptOverview(await LogService.Latest(cluster, level === 'all' ? '' : level, further));
            if (mine !== turn) return false;
            latest = { ...result, entries: result.entries.filter((e) => e.time <= until) };
            readFor = level;
            deep = further || level !== 'all';
            error = '';
            return true;
        } catch (err) {
            if (mine === turn) error = (err instanceof Error ? err.message : String(err)) || 'The logs could not be read.';
            return false;
        } finally {
            if (mine === turn) reading = false;
        }
    }

    $effect(() => {
        void [cluster, chosen, refreshKey];
        untrack(() => {
            if (!held) void read(false);
        });
        const stop = everyWhileVisible(REFRESH_MS, () => {
            // A large cluster can take longer to answer than the timer waits.
            if (!held && !reading) void read(false);
        });
        return stop;
    });
    $effect(() => () => void turn++);

    /**
     * Goes further back. The first time asks the cluster for older lines, less
     * any written since, which would push down the ones being read; after that
     * they are here already.
     */
    async function more(): Promise<void> {
        if (!deep) {
            const newest = Math.max(...(latest?.entries ?? []).map((e) => e.time));
            fetching = true;
            const arrived = await read(true, newest);
            fetching = false;
            if (!arrived) return;
        }
        count += STEP;
    }

    function toLatest(): void {
        count = STEP;
        void read(false);
    }

    const cell = (text: string, tone = '', sort = '') => ({ text, tone, sort, pills: [] });

    function rowOf(e: Entry): Row {
        return {
            id: String(e.id),
            name: e.pod,
            namespace: e.namespace,
            cells: [
                cell(formatTime(e.at, { seconds: true }), '', e.at),
                cell(LEVELS.find((l) => l.level === e.level)?.one ?? '', e.level === 'error' || e.level === 'warn' ? e.level : 'info'),
                cell(e.namespace),
                cell(e.pod),
                cell(headline(e.text)),
            ],
        };
    }

    let entries = $derived(
        sortEntries(
            (latest?.entries ?? []).filter((e) => chosen === 'all' || e.level === chosen),
            { by: 'time', descending: true },
        ),
    );
    let rows = $derived(entries.slice(0, count).map(rowOf));
    let further = $derived(answered && (entries.length > count || (!deep && entries.length >= STEP)));
    let empty = $derived.by(() => {
        // Not having asked yet, or in vain, is not the same as there being none.
        if (!answered) return error ? 'These lines could not be read.' : 'Reading…';
        return chosen === 'all' ? 'Nothing was logged in the last hour.' : 'No lines of this level in the last hour.';
    });

    function open(row: Row): void {
        const line = latest?.entries.find((e) => String(e.id) === row.id);
        if (line) workspace.openLogLine(contextId, line);
    }

    /** What is missing from the list, since a gap must not read as silence. */
    let gaps = $derived.by(() => {
        const out: string[] = [];
        if (latest?.skipped) out.push(`${latest.skipped} more containers were not read.`);
        const failed = latest?.failed ?? [];
        if (failed.length > 0) {
            out.push(`${failed.length} ${failed.length === 1 ? 'container' : 'containers'} could not be read: ${failed[0]!.error}`);
        }
        if (deep && !further && latest?.partial) {
            out.push(`${latest.partial} ${latest.partial === 1 ? 'container has' : 'containers have'} logged more than is read here. The log overview reads further back.`);
        }
        return out;
    });
</script>

<RecentList
    title="Recent logs"
    hint="Open the log overview"
    onopen={() => workspace.openTab(contextId, LOG_OVERVIEW)}
    choices={CHOICES}
    {chosen}
    onchoose={(next) => (chosen = next)}
    columns={COLUMNS}
    {rows}
    {empty}
    onselect={open}
    more={further}
    busy={fetching}
    onmore={more}
    {held}
    onlatest={toLatest}
    waiting={latest ? '' : error || 'Reading the newest log lines…'}
    notes={gaps}
    message
>
    {#if error && latest}
        <p class="error">Could not refresh, so these are the last lines read: {error}</p>
    {/if}
</RecentList>

<style>
    .error {
        margin: 6px 0;
        font-size: 12px;
        color: var(--text-dim);
        overflow-wrap: anywhere;
    }
</style>

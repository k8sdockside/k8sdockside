<!--
  The log overview: what a whole cluster, or some of its namespaces, has been
  logging, on one page.

  It answers "is something complaining, since when, and who" from the top down:
  how many lines of each severity, when they came, which containers they came
  from, and the lines themselves. Everything on the page is a filter on
  everything else, so a click on a red bar and one on a pod is the search.

  Read when asked rather than followed: Kubernetes has no index of logs, so
  each reading asks every container in turn. Following one workload live is
  what the log view does, and every line here leads to it.
-->
<script lang="ts">
    import { tick, untrack } from 'svelte';
    import { LOG_OVERVIEW } from '../catalogue';
    import { formatDateTime, formatTime } from '../datetime.svelte';
    import ErrorState from '../components/ErrorState.svelte';
    import Icon from '../components/Icon.svelte';
    import { detail } from '../state/detail.svelte';
    import { logFocus, type LogLine } from '../state/eventfocus.svelte';
    import { fields } from '../state/fields';
    import { resourceTabId } from '../state/panes';
    import { workspace } from '../state/workspace.svelte';
    import LogBar from './LogBar.svelte';
    import LogChart from './LogChart.svelte';
    import LogLevels from './LogLevels.svelte';
    import { pageState } from './pagestate';
    import { readerFor } from './reader.svelte';
    import {
        LEVELS,
        bucketise,
        countLevels,
        countSources,
        filterEntries,
        headline,
        matcher,
        pretty,
        sortEntries,
        sourceOf,
        type Entry,
        type Level,
        type Sort,
        type SortBy,
        type SourceOrder,
    } from './model';

    interface Props {
        contextId: string;
    }

    let { contextId }: Props = $props();

    /** How many lines are drawn at a time; more are a click away. */
    const PAGE = 200;
    const REFRESH_MS = 15_000;
    /** The windows the bar offers, for one wide enough for a line asked for. */
    const WINDOWS = [5, 15, 60, 360, 1440];

    const tab = untrack(() => resourceTabId(contextId, LOG_OVERVIEW));
    const reader = untrack(() => readerFor(contextId, LOG_OVERVIEW));
    const saved = untrack(() => pageState.of(contextId, LOG_OVERVIEW));
    // The reader outlives the page and may still be as another part of the app
    // set it; what was saved is the reader's own choice.
    untrack(() => {
        reader.minutes = saved.recall('minutes', reader.minutes);
        reader.namespaces = saved.recall('namespaces', reader.namespaces);
    });
    let query = $state(saved.recall('query', ''));
    let regex = $state(saved.recall('regex', false));
    let hidden = $state<Level[]>(saved.recall('hidden', []));
    let source = $state<string | null>(saved.recall('source', '') || null);
    let span = $state<{ from: number; to: number } | null>(fields.recall(tab, 'span', null));
    let sort = $state<Sort>(saved.recall('sort', { by: 'time', descending: true }));
    let order = $state<SourceOrder>(saved.recall('order', 'errors'));
    let auto = $state(saved.recall('auto', false));

    /**
     * The filters as they were before a line was opened from elsewhere, and as
     * that set them: a click away, and what is saved, until one is changed by
     * hand. As on the Events page.
     */
    interface Filters {
        query: string;
        regex: boolean;
        hidden: Level[];
        source: string;
        minutes: number;
        namespaces: string[];
    }
    let aside = $state.raw<{ before: Filters; set: string } | null>(null);
    let filters = $derived<Filters>({
        query,
        regex,
        hidden: $state.snapshot(hidden),
        source: source ?? '',
        minutes: reader.minutes,
        namespaces: $state.snapshot(reader.namespaces),
    });
    let mine = $derived(aside && aside.set === JSON.stringify(filters) ? aside.before : null);
    $effect(() => {
        fields.keep(tab, 'span', span);
        saved.keep({ ...(mine ?? filters), sort, order, auto });
    });

    function restore(to: Filters): void {
        ({ query, regex, hidden } = to);
        source = to.source || null;
        span = null;
        reader.minutes = to.minutes;
        reader.namespaces = to.namespaces;
        reader.ensure();
    }

    let overview = $derived(reader.overview);
    let { error, loading } = $derived(reader);
    let opened = $state<number | null>(null);
    /** The line that was asked for, until it is found or dismissed. */
    let wanted = $state.raw<LogLine | null>(null);
    let limit = $state(PAGE);
    let linesEl = $state<HTMLElement | null>(null);

    let context = $derived(workspace.contexts.find((c) => c.id === contextId) ?? null);

    const isLine = (e: LogLine, line: LogLine) => e.at === line.at && e.text === line.text && sourceOf(e) === sourceOf(line);

    // A line has been opened from elsewhere. Only what would hide it is
    // changed. Before the effect that makes the first reading, so that there
    // is one reading and not two.
    $effect(() => {
        const line = logFocus.take(contextId);
        if (!line) return;
        untrack(() => {
            const before = mine ?? filters;
            clearFilters();
            opened = null;
            wanted = line;
            if (!reader.overview?.entries.some((e) => isLine(e, line))) {
                // A minute over, for a cluster whose clock is not this one's.
                const age = (Date.now() - new Date(line.at).getTime()) / 60_000 + 1;
                reader.minutes = Math.max(reader.minutes, WINDOWS.find((w) => w >= age) ?? WINDOWS[WINDOWS.length - 1]!);
                if (!reader.namespaces.includes(line.namespace)) reader.namespaces = [];
                void reader.read();
            }
            const set = JSON.stringify(filters);
            aside = set === JSON.stringify(before) ? null : { before, set };
        });
    });

    $effect(() => {
        // Read again, or for the first time: the lines are others now.
        if (reader.overview !== undefined) opened = null;
    });
    $effect(() => {
        // Named so that this runs again once a reading has been forgotten,
        // which is what a changed kubeconfig does. It asks the cluster only if
        // what is here is not what the controls now say.
        void reader.overview;
        untrack(() => reader.ensure());
    });

    $effect(() => {
        if (!auto) return;
        const timer = setInterval(() => {
            // Not while one is under way, nor under a line being read.
            if (!reader.loading && opened === null) void reader.read();
        }, REFRESH_MS);
        return () => clearInterval(timer);
    });

    let filter = $derived({ query, regex, hidden, source, span });
    let search = $derived(matcher(query, regex));
    let all = $derived(overview?.entries ?? []);
    let shown = $derived(sortEntries(filterEntries(all, filter, search.match), sort));
    let levels = $derived(countLevels(filterEntries(all, filter, search.match, 'level')));
    let sources = $derived(countSources(filterEntries(all, filter, search.match, 'source'), order));
    let busiest = $derived(Math.max(1, ...sources.map((s) => s.total)));
    let buckets = $derived(
        overview
            ? bucketise(
                  filterEntries(all, filter, search.match, 'span'),
                  new Date(overview.from).getTime(),
                  new Date(overview.to).getTime(),
              )
            : [],
    );
    let filtered = $derived(query.trim() !== '' || hidden.length > 0 || source !== null || span !== null);

    // A different set of lines starts from its first page.
    $effect(() => {
        void [query, regex, hidden, source, span, sort];
        limit = PAGE;
    });

    // After the effects that close a line and go back to the first page.
    $effect(() => {
        const line = wanted;
        const list = shown;
        if (!line) return;
        const at = list.findIndex((e) => isLine(e, line));
        if (at >= 0) untrack(() => void show(list[at]!.id, at));
    });

    async function show(id: number, at: number): Promise<void> {
        wanted = null;
        opened = id;
        await tick();
        limit = Math.max(limit, at + 1);
        await tick();
        const row = linesEl?.querySelector<HTMLElement>(`[data-line="${id}"]`);
        row?.scrollIntoView({ block: 'center' });
        row?.querySelector('button')?.focus({ preventScroll: true });
    }

    /** What the reading left out, said in full: a gap must not read as silence. */
    let gaps = $derived.by(() => {
        if (!overview) return [];
        const out: string[] = [];
        if (overview.skipped > 0) {
            out.push(`${overview.skipped} more containers were not read. Choose namespaces to narrow it down.`);
        }
        if (overview.partial > 0) {
            out.push(
                `${overview.partial} ${overview.partial === 1 ? 'container' : 'containers'} logged more than is read of any one, so only the newest lines of ${overview.partial === 1 ? 'it' : 'each'} are here.`,
            );
        }
        if (overview.truncated) out.push(`Only the newest ${all.length.toLocaleString()} lines are kept.`);
        return out;
    });

    function setWindow(next: number): void {
        reader.minutes = next;
        span = null;
        reader.ensure();
    }

    function setNamespaces(next: string[]): void {
        reader.namespaces = next;
        reader.ensure();
    }

    function sortBy(by: SortBy): void {
        sort = sort.by === by ? { by, descending: !sort.descending } : { by, descending: by !== 'source' };
    }

    function clearFilters(): void {
        query = '';
        hidden = [];
        source = null;
        span = null;
    }

    const ariaSort = (by: SortBy) => (sort.by !== by ? 'none' : sort.descending ? 'descending' : 'ascending');
    const podOf = (e: LogLine) => ({ contextId, kind: 'pods', namespace: e.namespace, name: e.pod });
</script>

{#snippet heading(by: SortBy, label: string)}
    <th aria-sort={ariaSort(by)}>
        <button onclick={() => sortBy(by)}>
            {label}
            {#if sort.by === by}<Icon name={sort.descending ? 'chevron-down' : 'chevron-up'} size={11} />{/if}
        </button>
    </th>
{/snippet}

{#snippet acts(e: LogLine)}
    <div class="acts">
        <span class="selectable">{formatDateTime(e.at, { seconds: true })} · {sourceOf(e)}</span>
        <button class="act" onclick={() => workspace.openLogs(podOf(e))}><Icon name="terminal" size={12} /> Follow this pod</button>
        <button class="act" onclick={() => void detail.open(podOf(e))}><Icon name="box" size={12} /> Pod details</button>
        <button class="act" onclick={() => (source = sourceOf(e))}><Icon name="search" size={12} /> Only this container</button>
        <button class="act" onclick={() => void navigator.clipboard.writeText(e.text)}><Icon name="copy" size={12} /> Copy</button>
    </div>
    <pre class="selectable">{pretty(e.text)}</pre>
{/snippet}

<div class="overview">
    <LogBar
        {reader}
        bind:query
        placeholder="Search lines, pods and namespaces"
        problem={search.error}
        {loading}
        onrefresh={() => void reader.read()}
        onnamespaces={setNamespaces}
        onwindow={setWindow}
    >
        {#snippet beside()}
            <label class="check" title="Read the search as a regular expression">
                <input type="checkbox" bind:checked={regex} /> Regex
            </label>
        {/snippet}
        {#snippet end()}
            <label class="check" title="Read the logs again every 15 seconds">
                <input type="checkbox" bind:checked={auto} /> Auto-refresh
            </label>
        {/snippet}
    </LogBar>

    {#if error && !overview}
        <ErrorState message={error} {context} onRetry={() => void reader.read()} />
    {:else if !overview}
        <p class="note">Reading the logs of every container…</p>
    {:else}
        <div class={['page', { stale: loading }]}>
            {#if error}<p class="note error">Could not refresh, so this is the last reading: {error}</p>{/if}
            {#if search.error}<p class="note error">{search.error}</p>{/if}
            {#if wanted && !loading}
                <div class="asked" role="status">
                    <p class="note">
                        The line you opened is not among the ones read here: its container has logged a lot since, or is gone. This is the line.
                        <button class="clear" onclick={() => (wanted = null)}>Dismiss</button>
                    </p>
                    {@render acts(wanted)}
                </div>
            {/if}

            <div class="levels" role="group" aria-label="Levels to show">
                <LogLevels counts={levels} {hidden} onchange={(next) => (hidden = next)} />
                {#if mine}
                    {const before = $derived(mine)}
                    <button class="clear" title="They were changed to show the line you opened" onclick={() => restore(before)}>Back to my filters</button>
                {/if}
                {#if filtered}<button class="clear" onclick={clearFilters}>Clear filters</button>{/if}
            </div>

            <LogChart {buckets} {span} onpick={(next) => (span = next)} />

            {#each gaps as gap (gap)}<p class="note">{gap}</p>{/each}
            {#if overview.failed.length > 0}
                <details class="note">
                    <summary>{overview.failed.length} {overview.failed.length === 1 ? 'container' : 'containers'} could not be read</summary>
                    {#each overview.failed as f (sourceOf(f))}<p class="selectable">{sourceOf(f)}: {f.error}</p>{/each}
                </details>
            {/if}

            <div class="split">
                <section class="sources" aria-label="Where the lines came from">
                    <header>
                        <h2>Containers</h2>
                        <select bind:value={order} aria-label="Order containers by">
                            <option value="errors">Most errors</option>
                            <option value="lines">Most lines</option>
                            <option value="name">Name</option>
                        </select>
                    </header>
                    <div class="list">
                        {#each sources as s (s.key)}
                            <button
                                class={['source', { on: source === s.key }]}
                                aria-pressed={source === s.key}
                                title="{s.key}: {s.error} errors, {s.warn} warnings, {s.total} lines"
                                onclick={() => (source = source === s.key ? null : s.key)}
                            >
                                <span class="pod">{s.pod}</span>
                                <span class="count">{(order === 'errors' ? s.error : s.total).toLocaleString()}</span>
                                <span class="where">{s.namespace} · {s.container}</span>
                                <span class="meter" style:width="{(s.total / busiest) * 100}%">
                                    {#if s.error}<i class="error" style:flex-grow={s.error}></i>{/if}
                                    {#if s.warn}<i class="warn" style:flex-grow={s.warn}></i>{/if}
                                    {#if s.total > s.error + s.warn}<i style:flex-grow={s.total - s.error - s.warn}></i>{/if}
                                </span>
                            </button>
                        {:else}
                            <p class="note">None.</p>
                        {/each}
                    </div>
                </section>

                <section class="lines" aria-label="Log lines" bind:this={linesEl}>
                    <table>
                        <thead>
                            <tr>
                                {@render heading('time', 'Time')}
                                {@render heading('level', 'Level')}
                                {@render heading('source', 'Pod')}
                                <th class="wide">
                                    Message
                                    <span class="total">{shown.length.toLocaleString()} of {all.length.toLocaleString()} lines</span>
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {#each shown.slice(0, limit) as e (e.id)}
                                <tr class={['entry', e.level || 'none', { open: opened === e.id }]} data-line={e.id}>
                                    <td class="time" title={formatDateTime(e.at, { seconds: true })}>{formatTime(e.at, { seconds: true })}</td>
                                    <td class="sev">{LEVELS.find((l) => l.level === e.level)?.one}</td>
                                    <td class="from" title={sourceOf(e)}>{e.pod}</td>
                                    <td class="text">
                                        <button aria-expanded={opened === e.id} onclick={() => (opened = opened === e.id ? null : e.id)}>{headline(e.text) || ' '}</button>
                                    </td>
                                </tr>
                                {#if opened === e.id}
                                    <tr class="more">
                                        <td colspan="4">
                                            {@render acts(e)}
                                        </td>
                                    </tr>
                                {/if}
                            {/each}
                        </tbody>
                    </table>
                    {#if shown.length === 0}
                        <p class="note">{all.length === 0 ? 'Nothing was logged in this window.' : 'No lines match the filters.'}</p>
                    {:else if shown.length > limit}
                        <button class="act next" onclick={() => (limit += PAGE)}>
                            Show {Math.min(PAGE, shown.length - limit)} more
                        </button>
                    {/if}
                </section>
            </div>
        </div>
    {/if}
</div>

<style>
    .overview {
        display: flex;
        flex-direction: column;
        height: 100%;
        min-height: 0;
        container-type: inline-size;
    }

    .check {
        display: flex;
        align-items: center;
        gap: 5px;
        font-size: 11.5px;
        color: var(--text-dim);
    }

    .act {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 24px;
        padding: 0 9px;
        font-size: 11.5px;
        color: var(--text);
        background: var(--bg-raised);
        border-radius: var(--radius-sm);
        box-shadow: inset 0 0 0 1px var(--border);
        white-space: nowrap;
    }

    .act:hover {
        background: var(--bg-active);
    }

    .page {
        display: flex;
        flex-direction: column;
        gap: 10px;
        flex: 1 1 auto;
        min-height: 0;
        padding: 12px 14px;
        overflow: auto;
    }

    .page.stale {
        opacity: 0.7;
    }

    .levels {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
    }

    .clear {
        padding: 0 6px;
        font-size: 11.5px;
        color: var(--text-dim);
        text-decoration: underline;
    }

    .note {
        margin: 0;
        font-size: 12px;
        color: var(--text-dim);
    }

    .overview > .note {
        padding: 14px;
    }

    .asked {
        flex: none;
        display: grid;
        gap: 8px;
        padding: 10px 12px;
        border: 1px solid var(--border);
        border-radius: var(--radius);
        background: var(--bg-panel);
    }

    .note.error {
        color: var(--error);
    }

    .split {
        display: grid;
        grid-template-columns: 250px minmax(0, 1fr);
        gap: 12px;
        flex: 1 0 280px;
        min-height: 280px;
    }

    .sources,
    .lines {
        min-height: 0;
        border: 1px solid var(--border);
        border-radius: var(--radius);
        background: var(--bg-panel);
    }

    .sources {
        display: flex;
        flex-direction: column;
    }

    .sources header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 6px 10px;
        border-bottom: 1px solid var(--border);
    }

    h2 {
        margin: 0;
        font-size: 12px;
        font-weight: 600;
    }

    select {
        height: 22px;
        font: inherit;
        font-size: 11px;
        color: var(--text);
        background: var(--bg-panel);
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
    }

    .list {
        flex: 1 1 0;
        min-height: 0;
        overflow: auto;
    }

    .list .note {
        padding: 10px;
    }

    .source {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 1px 8px;
        width: 100%;
        padding: 6px 10px;
        text-align: left;
        font-size: 12px;
        color: var(--text);
    }

    .source:hover {
        background: var(--bg-hover);
    }

    .source.on {
        background: var(--bg-active);
    }

    .pod,
    .where {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .count {
        font-variant-numeric: tabular-nums;
    }

    .where {
        grid-column: 1 / -1;
        font-size: 11px;
        color: var(--text-faint);
    }

    .meter {
        grid-column: 1 / -1;
        display: flex;
        gap: 2px;
        height: 4px;
        min-width: 4px;
        margin-top: 3px;
        border-radius: 2px;
        overflow: hidden;
    }

    .meter i {
        min-width: 2px;
        flex-basis: 0;
        background: color-mix(in srgb, var(--text-faint) 50%, var(--bg-panel));
    }

    .meter i.error {
        background: var(--error);
    }

    .meter i.warn {
        background: var(--warn);
    }

    .lines {
        overflow: auto;
    }

    table {
        width: 100%;
        table-layout: fixed;
        border-collapse: collapse;
        font-size: 11.5px;
    }

    th {
        position: sticky;
        top: 0;
        z-index: 1;
        width: 92px;
        padding: 6px 10px;
        text-align: left;
        font-weight: 600;
        color: var(--text-dim);
        background: var(--bg-raised);
    }

    th:nth-child(2) {
        width: 78px;
    }

    th:nth-child(3) {
        width: 190px;
    }

    th.wide {
        width: auto;
    }

    th button {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font: inherit;
        color: inherit;
    }

    .total {
        float: right;
        font-weight: 400;
        color: var(--text-faint);
    }

    td {
        padding: 3px 10px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        border-top: 1px solid var(--border-soft);
    }

    .entry:hover,
    .entry.open {
        background: var(--bg-hover);
    }

    .entry td:first-child {
        box-shadow: inset 3px 0 0 transparent;
    }

    .entry.error td:first-child {
        box-shadow: inset 3px 0 0 var(--error);
    }

    .entry.warn td:first-child {
        box-shadow: inset 3px 0 0 var(--warn);
    }

    .time {
        color: var(--text-dim);
        font-variant-numeric: tabular-nums;
    }

    .sev,
    .from {
        color: var(--text-dim);
    }

    .text button {
        display: block;
        width: 100%;
        overflow: hidden;
        text-align: left;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-family: var(--mono);
        font-size: 11.5px;
        color: var(--text);
    }

    .more td {
        padding: 8px 12px 12px;
        white-space: normal;
        background: var(--bg);
    }

    .acts {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        color: var(--text-dim);
    }

    .acts span {
        margin-right: auto;
    }

    pre {
        margin: 8px 0 0;
        max-height: 340px;
        overflow: auto;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        font-family: var(--mono);
        font-size: 11.5px;
        line-height: 1.5;
    }

    .lines > .note {
        padding: 14px;
    }

    .next {
        margin: 10px;
    }

    /* Narrow: the containers go above the lines rather than beside them. */
    @container (max-width: 720px) {
        .split {
            grid-template-columns: minmax(0, 1fr);
            grid-template-rows: 170px minmax(260px, 1fr);
        }

        th:nth-child(3) {
            width: 110px;
        }
    }
</style>

<!--
  The cluster's events: what happened, to what, how often and since when.

  Live, like any other list of objects: the rows come from the same watch. It
  has a page of its own because an event is read differently from an object --
  by when, by reason, by what it is about -- and because every event shown
  elsewhere in the app leads here, to that event opened in place among the ones
  around it.
-->
<script lang="ts">
    import { tick, untrack } from 'svelte';
    import { EVENTS } from '../catalogue';
    import ErrorState from '../components/ErrorState.svelte';
    import Icon from '../components/Icon.svelte';
    import LoadingState from '../components/LoadingState.svelte';
    import { formatDateTime, formatTime, liveAge } from '../datetime.svelte';
    import {
        eventId,
        eventsOf,
        filterEvents,
        sortEvents,
        startsDescending,
        tally,
        type ClusterEvent,
        type EventFilter,
        type EventOrder,
    } from '../events';
    import { detail } from '../state/detail.svelte';
    import { eventFocus } from '../state/eventfocus.svelte';
    import { fields } from '../state/fields';
    import { clusters } from '../state/health.svelte';
    import { resourceTabId } from '../state/panes';
    import { subscribe, type Subscription } from '../state/subscriptions';
    import { views } from '../state/views';
    import { workspace } from '../state/workspace.svelte';
    import LogBar from './LogBar.svelte';
    import LogChart from './LogChart.svelte';
    import { bucketise } from './model';
    import { pageState } from './pagestate';
    import { readerFor } from './reader.svelte';

    interface Props {
        contextId: string;
    }

    let { contextId }: Props = $props();

    /** How many rows are drawn at a time. */
    const PAGE = 200;
    const MINUTE = 60_000;
    const COLUMNS: { order: EventOrder; label: string }[] = [
        { order: 'last', label: 'Last seen' },
        { order: 'type', label: 'Type' },
        { order: 'reason', label: 'Reason' },
        { order: 'object', label: 'Object' },
        { order: 'namespace', label: 'Namespace' },
        { order: 'count', label: 'Count' },
    ];

    const tab = untrack(() => resourceTabId(contextId, EVENTS));
    // For the list of namespaces alone; the rows come from a watch.
    const reader = untrack(() => readerFor(contextId, EVENTS));
    const saved = untrack(() => pageState.of(contextId, EVENTS));

    // Falls back on what the tab itself was saved with, before this page was.
    let namespaces = $state<string[]>(saved.recall('namespaces', untrack(() => views.recall(tab)?.namespaces ?? [])));
    let query = $state(saved.recall('query', ''));
    let warnings = $state(saved.recall('warnings', true));
    let normal = $state(saved.recall('normal', true));
    let reason = $state(saved.recall('reason', ''));
    let about = $state(saved.recall('about', ''));
    /** How far back, or 0 for every event the cluster still has. */
    let minutes = $state(saved.recall('minutes', 0));
    let span = $state<{ from: number; to: number } | null>(fields.recall(tab, 'span', null));
    let order = $state<EventOrder>(saved.recall('order', 'last'));
    let descending = $state(saved.recall('descending', true));

    /**
     * The filters as they were before another part of the app asked for
     * something, and as it set them. They are the reader's own, so they are a
     * click away, and what is saved, until a filter is changed by hand.
     */
    let aside = $state.raw<{ before: Filters; set: string } | null>(null);
    type Filters = Pick<EventFilter, 'query' | 'warnings' | 'normal' | 'reason' | 'about'> & { minutes: number; namespaces: string[] };
    let filters = $derived<Filters>({ query, warnings, normal, reason, about, minutes, namespaces: $state.snapshot(namespaces) });
    let mine = $derived(aside && aside.set === JSON.stringify(filters) ? aside.before : null);
    $effect(() => {
        fields.keep(tab, 'span', span);
        saved.keep({ ...(mine ?? filters), order, descending });
    });

    function apply(to: Filters): void {
        ({ query, warnings, normal, reason, about, minutes, namespaces } = to);
        span = null;
    }

    let events = $state.raw<ClusterEvent[] | null>(null);
    /** The rows as they were when the list was paused, while it is. */
    let paused = $state.raw<ClusterEvent[] | null>(null);
    let error = $state('');
    let phase = $state<'connecting' | 'reading'>('connecting');
    let attempt = $state(0);
    let now = $state(Date.now());
    let opened = $state<string | null>(null);
    /** The event that was asked for, until it is found or something else is. */
    let wanted = $state<string | null>(null);
    let limit = $state(PAGE);
    let listEl = $state<HTMLElement | null>(null);

    let context = $derived(workspace.contexts.find((c) => c.id === contextId) ?? null);

    let subscription: Subscription | null = null;
    $effect(() => {
        const id = contextId;
        void attempt;
        events = null;
        paused = null;
        error = '';
        phase = 'connecting';
        const sub = subscribe(
            id,
            'events',
            untrack(() => $state.snapshot(namespaces)),
            (table) => {
                error = table.error;
                if (table.error) return;
                events = eventsOf(table);
                now = Date.now();
                clusters.report(id, 'connected');
            },
            (message) => {
                error = message;
                clusters.report(id, 'error', message);
            },
            () => (phase = 'reading'),
            () => (attempt += 1),
        );
        subscription = sub;
        return () => {
            subscription = null;
            sub.close();
        };
    });

    // The filter moves on the open watch.
    $effect(() => {
        const chosen = $state.snapshot(namespaces);
        subscription?.setNamespaces(chosen);
    });

    // "The last hour" moves on when nothing happens in the cluster too.
    $effect(() => {
        const timer = setInterval(() => (now = Date.now()), 30_000);
        return () => clearInterval(timer);
    });

    let rows = $derived(paused ?? events ?? []);
    let since = $derived(minutes > 0 ? now - minutes * MINUTE : 0);
    let filter = $derived({
        query,
        warnings,
        normal,
        reason,
        about,
        from: Math.max(since, span?.from ?? 0),
        to: span?.to ?? Infinity,
    });
    let shown = $derived(sortEvents(filterEvents(rows, filter), order, descending));

    let typed = $derived(filterEvents(rows, filter, 'type'));
    let warned = $derived(typed.filter((e) => e.warning).length);
    let reasons = $derived(tally(filterEvents(rows, filter, 'reason'), (e) => e.reason, reason));
    let kinds = $derived(tally(filterEvents(rows, filter, 'about'), (e) => e.about, about));
    let filtered = $derived(
        query.trim() !== '' || !warnings || !normal || reason !== '' || about !== '' || minutes > 0 || span !== null || namespaces.length > 0,
    );

    let buckets = $derived.by(() => {
        const drawn = filterEvents(rows, filter, 'time').filter((e) => e.last > 0 && e.last >= since);
        if (drawn.length === 0) return [];
        const from = since || drawn.reduce((least, e) => Math.min(least, e.last), now);
        return bucketise(drawn.map((e) => ({ time: e.last, level: e.warning ? 'warn' : '' })), from, now);
    });

    $effect(() => {
        void [filter.query, warnings, normal, reason, about, minutes, span, order, descending];
        limit = PAGE;
    });

    /** Shows everything: every filter off, the namespaces' too. */
    const clear = () => apply({ query: '', warnings: true, normal: true, reason: '', about: '', minutes: 0, namespaces: [] });

    // Another part of the app has asked for something. Only what would hide it
    // is changed: a namespace filter the event is inside is the reader's own.
    $effect(() => {
        const asked = eventFocus.take(contextId);
        if (!asked) return;
        untrack(() => {
            const before = mine ?? filters;
            const keep = asked.event && namespaces.includes(asked.event.namespace) ? namespaces : [];
            clear();
            namespaces = keep;
            paused = null;
            opened = null;
            wanted = asked.event ? eventId(asked.event) : null;
            if (asked.warnings) {
                normal = false;
                minutes = 60;
            }
            const set = JSON.stringify(filters);
            aside = set === JSON.stringify(before) ? null : { before, set };
        });
    });

    $effect(() => {
        const id = wanted;
        const list = shown;
        if (!id) return;
        const at = list.findIndex((e) => e.id === id);
        if (at < 0) return;
        untrack(() => void show(id, at));
    });

    async function show(id: string, at: number): Promise<void> {
        wanted = null;
        opened = id;
        // After the effect that goes back to the first page of a new filter.
        await tick();
        limit = Math.max(limit, at + 1);
        await tick();
        const row = [...(listEl?.querySelectorAll<HTMLElement>('[data-event]') ?? [])].find((el) => el.dataset.event === id);
        row?.scrollIntoView({ block: 'nearest' });
        row?.querySelector('button')?.focus({ preventScroll: true });
    }

    function sortBy(next: EventOrder): void {
        descending = next === order ? !descending : startsDescending(next);
        order = next;
    }

    function openObject(e: ClusterEvent): void {
        if (e.ref?.kind) void detail.open({ contextId, kind: e.ref.kind, namespace: e.ref.namespace ?? '', name: e.ref.name });
    }

    function seen(e: ClusterEvent): string {
        const last = formatDateTime(e.last, { seconds: true });
        if (e.count === 1 && e.first === e.last) return last;
        return `${e.count.toLocaleString()} ${e.count === 1 ? 'time' : 'times'}, ${formatDateTime(e.first, { seconds: true })} – ${formatTime(e.last, { seconds: true })}`;
    }
</script>

<div class="events">
    <LogBar
        reader={{ minutes, namespaces, known: reader.known, readNamespaces: () => reader.readNamespaces() }}
        bind:query
        placeholder="Search reasons, objects and messages"
        anytime
        onnamespaces={(next) => (namespaces = next)}
        onwindow={(next) => {
            minutes = next;
            span = null;
        }}
    >
        {#snippet end()}
            <button
                class="act"
                aria-pressed={paused !== null}
                title={paused ? 'Show what has happened since' : 'Hold the list still while you read it'}
                disabled={!events}
                onclick={() => (paused = paused ? null : events)}
            >
                <i class={['dot', { live: !paused }]}></i>
                {paused ? 'Paused — resume' : 'Live — pause'}
            </button>
        {/snippet}
    </LogBar>

    {#if error && !events}
        <ErrorState message={error} {context} onRetry={() => (attempt += 1)} />
    {:else if !events}
        {#key attempt}
            <LoadingState what="events" cluster={context ? workspace.displayName(context) : contextId} {phase} onRetry={() => (attempt += 1)} />
        {/key}
    {:else}
        <div class="page">
            {#if error}<p class="note error">The list has stopped updating: {error}</p>{/if}
            {#if wanted}
                <p class="note asked" role="status">
                    The event you opened is not in the cluster any more. Kubernetes keeps events for an hour unless the cluster is set up otherwise.
                    <button class="act" onclick={() => (wanted = null)}>Dismiss</button>
                </p>
            {/if}

            <div class="filters">
                <label class="check"><input type="checkbox" bind:checked={warnings} /> <i class="warn"></i> Warning <b>{warned.toLocaleString()}</b></label>
                <label class="check"><input type="checkbox" bind:checked={normal} /> <i></i> Normal <b>{(typed.length - warned).toLocaleString()}</b></label>
                <select bind:value={reason} aria-label="Reason">
                    <option value="">Every reason</option>
                    {#each reasons as r (r.value)}<option value={r.value}>{r.value || '(no reason)'} ({r.count})</option>{/each}
                </select>
                <select bind:value={about} aria-label="Kind of object">
                    <option value="">Every kind of object</option>
                    {#each kinds as k (k.value)}<option value={k.value}>{k.value || '(none)'} ({k.count})</option>{/each}
                </select>
                {#if span}<button class="act" onclick={() => (span = null)}>Show the whole time</button>{/if}
                {#if mine}
                    {const before = $derived(mine)}
                    <button class="act" title="They were changed to show what you opened" onclick={() => apply(before)}>Back to my filters</button>
                {/if}
                {#if filtered}<button class="act" onclick={clear}>Clear filters</button>{/if}
                <span class="note total">{shown.length.toLocaleString()} {shown.length === 1 ? 'event' : 'events'}</span>
            </div>

            {#if buckets.length > 0}
                <LogChart events {buckets} {span} onpick={(next) => (span = next)} />
            {/if}

            <div class="list" bind:this={listEl}>
                <div class="head" role="group" aria-label="Sort by">
                    {#each COLUMNS as c (c.order)}
                        <button
                            class={[c.order, { on: order === c.order }]}
                            aria-pressed={order === c.order}
                            title="Sort by {c.label.toLowerCase()}"
                            onclick={() => sortBy(c.order)}
                        >
                            {c.label}{order === c.order ? (descending ? ' ↓' : ' ↑') : ''}
                        </button>
                    {/each}
                    <span>Message</span>
                </div>
                {#each shown.slice(0, limit) as e (e.id)}
                    <article class={{ warn: e.warning }} data-event={e.id}>
                        <button
                            class="row"
                            aria-expanded={opened === e.id}
                            onclick={() => {
                                opened = opened === e.id ? null : e.id;
                                wanted = null;
                            }}
                        >
                            <span title={formatDateTime(e.last, { seconds: true })}>{e.last ? liveAge(e.last) : '—'}</span>
                            <span class="type">{e.warning ? 'Warning' : 'Normal'}</span>
                            <b title={e.reason}>{e.reason}</b>
                            <span class="object" title={e.object}>{e.object}</span>
                            <span title={e.namespace}>{e.namespace}</span>
                            <span class="count">{e.count.toLocaleString()}×</span>
                            <span class="message">{e.message}</span>
                        </button>
                        {#if opened === e.id}
                            <div class="more">
                                <pre class="selectable">{e.message}</pre>
                                <p class="note">{seen(e)}</p>
                                <div class="acts">
                                    {#if e.ref?.kind}
                                        <button class="act" onclick={() => openObject(e)}><Icon name="link" size={12} /> Open {e.object}</button>
                                    {/if}
                                    {#if e.ref?.kind === 'pods'}
                                        {const pod = $derived(e.ref)}
                                        <button class="act" onclick={() => workspace.openLogs({ contextId, kind: 'pods', namespace: pod.namespace ?? '', name: pod.name })}>
                                            <Icon name="terminal" size={12} /> Its logs
                                        </button>
                                    {/if}
                                    <button
                                        class="act"
                                        onclick={() => {
                                            clear();
                                            query = `${e.namespace}/${e.object}`;
                                        }}
                                    >
                                        <Icon name="search" size={12} /> All its events
                                    </button>
                                    <button class="act" onclick={() => void detail.open({ contextId, kind: 'events', namespace: e.namespace, name: e.name })}>
                                        Event details
                                    </button>
                                </div>
                            </div>
                        {/if}
                    </article>
                {:else}
                    <p class="note pad">
                        {rows.length === 0 && namespaces.length === 0
                            ? 'The cluster has no events. Kubernetes keeps them for an hour unless it is set up otherwise.'
                            : 'No events match the filters.'}
                    </p>
                {/each}
            </div>
            {#if shown.length > limit}
                <button class="act next" onclick={() => (limit += PAGE)}>Show {Math.min(PAGE, shown.length - limit)} more</button>
            {/if}
        </div>
    {/if}
</div>

<style>
    .events {
        display: flex;
        flex-direction: column;
        height: 100%;
        min-height: 0;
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

    .page > :global(*) {
        flex: none;
    }

    .filters {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px 12px;
    }

    .check {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 12px;
        color: var(--text-dim);
    }

    .check b {
        color: var(--text);
    }

    .check i {
        width: 9px;
        height: 9px;
        border-radius: 2px;
        background: color-mix(in srgb, var(--text-faint) 50%, var(--bg-panel));
    }

    .check i.warn {
        background: var(--warn);
    }

    select {
        max-width: 230px;
        height: 24px;
        font: inherit;
        font-size: 11.5px;
        color: var(--text);
        background: var(--bg-panel);
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
    }

    .total {
        margin-left: auto;
        font-variant-numeric: tabular-nums;
    }

    .note {
        margin: 0;
        font-size: 12px;
        color: var(--text-dim);
    }

    .note.error {
        color: var(--error);
    }

    .asked {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px;
        padding: 8px 12px;
        color: var(--text);
        background: var(--bg-raised);
        border: 1px solid var(--border);
        border-radius: var(--radius);
    }

    .pad {
        padding: 14px;
    }

    .list {
        border: 1px solid var(--border);
        border-radius: var(--radius);
        background: var(--bg-panel);
        overflow-x: auto;
    }

    .head,
    .row {
        display: grid;
        grid-template-columns: 72px 58px 130px minmax(120px, 1.2fr) minmax(70px, 0.6fr) 52px minmax(160px, 3fr);
        gap: 12px;
        width: 100%;
        min-width: 780px;
        padding: 6px 12px;
        text-align: left;
        font-size: 11.5px;
        color: var(--text-dim);
    }

    .head {
        border-bottom: 1px solid var(--border);
        font-size: 11px;
    }

    .head button {
        text-align: left;
        color: inherit;
        font-size: inherit;
        white-space: nowrap;
    }

    .head button:hover,
    .head button.on {
        color: var(--text);
    }

    .head button.count {
        text-align: right;
    }

    article {
        min-width: 780px;
    }

    article + article {
        border-top: 1px solid var(--border-soft);
    }

    .row {
        box-shadow: inset 3px 0 0 transparent;
        font-variant-numeric: tabular-nums;
    }

    .row:hover {
        background: var(--bg-hover);
    }

    .row[aria-expanded='true'] {
        background: var(--bg-active);
    }

    .warn .row {
        box-shadow: inset 3px 0 0 var(--warn);
    }

    .row > * {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .row b,
    .object,
    .message {
        color: var(--text);
    }

    .row b {
        font-weight: 600;
    }

    .row .count {
        text-align: right;
    }

    .more {
        padding: 10px 14px 12px;
        background: var(--bg);
    }

    pre {
        margin: 0 0 8px;
        max-height: 300px;
        overflow: auto;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        font-family: var(--mono);
        font-size: 11.5px;
        line-height: 1.5;
    }

    .acts {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 8px;
    }

    .act {
        display: inline-flex;
        align-items: center;
        gap: 6px;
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

    .next {
        align-self: flex-start;
    }

    .dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: var(--text-faint);
    }

    .dot.live {
        background: var(--ok);
    }
</style>

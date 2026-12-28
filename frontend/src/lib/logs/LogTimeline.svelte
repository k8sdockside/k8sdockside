<!--
  What the containers said and what the cluster did, on one time axis.

  Logs say that something failed and events often say why: a node went away, an
  image could not be pulled, a probe gave up. Apart, the two have to be matched
  up by their times; here one is drawn above the other, and the list below puts
  them in the order they happened.

  It opens on errors and warnings only, since a list where every request is a
  row between two events is a list nobody finds the event in.
-->
<script lang="ts">
    import { untrack } from 'svelte';
    import type * as kube from '../../../bindings/github.com/k8sdockside/k8sdockside/internal/kube/models.js';
    import { LOG_TIMELINE } from '../catalogue';
    import { formatDateTime, formatTime } from '../datetime.svelte';
    import ErrorState from '../components/ErrorState.svelte';
    import { detail } from '../state/detail.svelte';
    import { fields } from '../state/fields';
    import { resourceTabId } from '../state/panes';
    import { workspace } from '../state/workspace.svelte';
    import EventLanes from './EventLanes.svelte';
    import LogBar from './LogBar.svelte';
    import LogChart from './LogChart.svelte';
    import LogLevels from './LogLevels.svelte';
    import {
        LEVELS,
        bucketise,
        countLevels,
        eventMatches,
        filterEntries,
        headline,
        matcher,
        mergeMoments,
        pretty,
        sourceOf,
        type Level,
        type Moment,
    } from './model';
    import { pageState } from './pagestate';
    import { readEvents, readerFor } from './reader.svelte';

    interface Props {
        contextId: string;
    }

    let { contextId }: Props = $props();

    /** How many rows are drawn at a time. */
    const PAGE = 200;
    /** Where the axis starts: room for the names of the event rows. */
    const LEFT = 170;

    const tab = untrack(() => resourceTabId(contextId, LOG_TIMELINE));
    const reader = untrack(() => readerFor(contextId, LOG_TIMELINE));
    const saved = untrack(() => pageState.of(contextId, LOG_TIMELINE));
    let query = $state(saved.recall('query', ''));
    let hidden = $state<Level[]>(saved.recall('hidden', ['info', 'debug', '']));
    let normal = $state(saved.recall('normal', true));
    let warnings = $state(saved.recall('warnings', true));
    let newest = $state(saved.recall('newest', true));
    let span = $state<{ from: number; to: number } | null>(fields.recall(tab, 'span', null));
    $effect(() => {
        fields.keep(tab, 'span', span);
        saved.keep({ minutes: reader.minutes, namespaces: reader.namespaces, query, hidden, normal, warnings, newest });
    });

    let events = $state.raw<kube.TimelineEvent[]>([]);
    let eventsCut = $state(false);
    let eventsError = $state('');
    let readingEvents = $state(false);
    let opened = $state<string | null>(null);
    let limit = $state(PAGE);
    let asked = $state(0);

    let context = $derived(workspace.contexts.find((c) => c.id === contextId) ?? null);
    let overview = $derived(reader.overview);
    let loading = $derived(reader.loading || readingEvents);

    $effect(() => {
        // Runs again once a reading has been forgotten; see LogOverview.
        void reader.overview;
        untrack(() => reader.ensure());
    });

    // Beside the logs rather than after them: events are one request and are
    // here long before the last container has answered.
    $effect(() => {
        const [minutes, namespaces] = [reader.minutes, [...reader.namespaces]];
        void [asked, reader.generation];
        let live = true;
        readingEvents = true;
        readEvents(contextId, namespaces, minutes)
            .then((found) => {
                if (!live) return;
                events = found.events;
                eventsCut = found.truncated;
                eventsError = '';
            })
            .catch((err: unknown) => {
                if (!live) return;
                events = [];
                eventsError = err instanceof Error ? err.message : String(err);
            })
            .finally(() => {
                if (live) readingEvents = false;
            });
        return () => {
            live = false;
        };
    });

    let match = $derived(matcher(query, false).match);
    let filter = $derived({ query, regex: false, hidden, source: null, span });
    let found = $derived(events.filter((e) => eventMatches(e, query)));
    let shownEvents = $derived(found.filter((e) => (e.type === 'Warning' ? warnings : normal)));
    let lines = $derived(overview ? filterEntries(overview.entries, filter, match, 'span') : []);
    let buckets = $derived(overview ? bucketise(lines, new Date(overview.from).getTime(), new Date(overview.to).getTime()) : []);
    let moments = $derived(mergeMoments(lines, shownEvents, span, newest));
    let levels = $derived(countLevels(overview ? filterEntries(overview.entries, { ...filter, span: null }, match, 'level') : []));

    $effect(() => {
        void [query, hidden, normal, warnings, newest, span];
        limit = PAGE;
    });

    function setWindow(minutes: number): void {
        reader.minutes = minutes;
        span = null;
        reader.ensure();
    }

    function setNamespaces(next: string[]): void {
        reader.namespaces = next;
        reader.ensure();
    }

    function openEvent(e: kube.TimelineEvent): void {
        workspace.openEvent(contextId, e);
    }

    const levelName = (m: Moment) => (m.event ? m.event.type : LEVELS.find((l) => l.level === m.entry?.level)?.one);
    const tone = (m: Moment) => (m.event ? (m.event.type === 'Warning' ? 'warn' : 'none') : m.entry?.level || 'none');
</script>

<div class="timeline">
    <LogBar
        {reader}
        bind:query
        placeholder="Search events, lines and pods"
        {loading}
        onrefresh={() => {
            asked += 1;
            void reader.read();
        }}
        onnamespaces={setNamespaces}
        onwindow={setWindow}
    >
        {#snippet end()}
            <select bind:value={newest} aria-label="Order the list by">
                <option value={true}>Newest first</option>
                <option value={false}>Oldest first</option>
            </select>
        {/snippet}
    </LogBar>

    {#if reader.error && !overview}
        <ErrorState message={reader.error} {context} onRetry={() => void reader.read()} />
    {:else if !overview}
        <p class="note pad">Reading the events, and the logs of every container…</p>
    {:else}
        <div class={['page', { stale: loading }]}>
            {#if reader.error}<p class="note error">Could not refresh the logs, so these are from the last reading: {reader.error}</p>{/if}
            {#if eventsError}<p class="note error">The events could not be read: {eventsError}</p>{/if}

            <div class="filters">
                <div role="group" aria-label="Log levels to show">
                    <span class="note">Logs</span>
                    <LogLevels counts={levels} {hidden} onchange={(next) => (hidden = next)} />
                </div>
                <div role="group" aria-label="Events to show">
                    <span class="note">Events</span>
                    <label><input type="checkbox" bind:checked={warnings} /> Warning <b>{found.filter((e) => e.type === 'Warning').length}</b></label>
                    <label><input type="checkbox" bind:checked={normal} /> Normal <b>{found.filter((e) => e.type !== 'Warning').length}</b></label>
                </div>
                {#if span}<button class="act" onclick={() => (span = null)}>Show the whole window</button>{/if}
            </div>

            <LogChart {buckets} {span} left={LEFT} onpick={(next) => (span = next)} />
            {#if shownEvents.length > 0}
                <EventLanes
                    events={shownEvents}
                    from={buckets[0].from}
                    to={buckets[buckets.length - 1].to}
                    left={LEFT}
                    {span}
                    onopen={openEvent}
                />
            {:else if !readingEvents && !eventsError}
                <p class="note">No events in this window. Kubernetes keeps them for an hour unless the cluster is set up otherwise.</p>
            {/if}
            {#if eventsCut}<p class="note">Only the newest events are here.</p>{/if}
            {#if overview.skipped || overview.partial || overview.truncated}
                <p class="note">Not every log line was read; Overview says what was left out.</p>
            {/if}

            <div class="list">
                {#each moments.slice(0, limit) as m (m.key)}
                    <article class={[tone(m), { event: m.event }]}>
                        <button class="row" aria-expanded={opened === m.key} onclick={() => (opened = opened === m.key ? null : m.key)}>
                            <span class="time" title={formatDateTime(m.time, { seconds: true })}>{formatTime(m.time, { seconds: true })}</span>
                            <span class="kind">{m.event ? 'Event' : 'Log'}</span>
                            <span class="sev">{levelName(m)}</span>
                            <span class="what">
                                {#if m.event}
                                    <b>{m.event.reason}</b>
                                    {m.event.object} — {m.event.message}
                                {:else if m.entry}
                                    <span class="pod">{m.entry.pod}</span>
                                    <code>{headline(m.entry.text)}</code>
                                {/if}
                            </span>
                        </button>
                        {#if opened === m.key}
                            <div class="more">
                                {#if m.event}
                                    {const e = $derived(m.event)}
                                    <div class="acts">
                                        <span class="note">
                                            {e.objectNamespace ? `${e.objectNamespace}/` : ''}{e.object}{e.count > 1 ? ` · ${e.count} times since ${formatDateTime(e.first, { seconds: true })}` : ''}
                                        </span>
                                        <button class="act" onclick={() => openEvent(e)}>Open in Events</button>
                                    </div>
                                    <pre class="selectable">{e.message}</pre>
                                {:else if m.entry}
                                    {const e = $derived(m.entry)}
                                    <div class="acts">
                                        <span class="note">{sourceOf(e)}</span>
                                        <button class="act" onclick={() => workspace.openLogs({ contextId, kind: 'pods', namespace: e.namespace, name: e.pod })}>Follow this pod</button>
                                        <button class="act" onclick={() => void detail.open({ contextId, kind: 'pods', namespace: e.namespace, name: e.pod })}>Pod details</button>
                                    </div>
                                    <pre class="selectable">{pretty(e.text)}</pre>
                                {/if}
                            </div>
                        {/if}
                    </article>
                {:else}
                    <p class="note pad">Nothing here matches the filters.</p>
                {/each}
            </div>
            {#if moments.length > limit}
                <button class="act next" onclick={() => (limit += PAGE)}>Show {Math.min(PAGE, moments.length - limit)} more</button>
            {/if}
        </div>
    {/if}
</div>

<style>
    .timeline {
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

    .page.stale {
        opacity: 0.7;
    }

    .filters {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px 22px;
    }

    .filters > div {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
    }

    label {
        display: flex;
        align-items: center;
        gap: 5px;
        margin-left: 6px;
        font-size: 12px;
        color: var(--text-dim);
    }

    label b {
        color: var(--text);
    }

    select {
        height: 24px;
        font: inherit;
        font-size: 11.5px;
        color: var(--text);
        background: var(--bg-panel);
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
    }

    .note {
        margin: 0;
        font-size: 12px;
        color: var(--text-dim);
    }

    .note.error {
        color: var(--error);
    }

    .pad {
        padding: 14px;
    }

    .list {
        border: 1px solid var(--border);
        border-radius: var(--radius);
        background: var(--bg-panel);
        overflow: hidden;
    }

    article + article {
        border-top: 1px solid var(--border-soft);
    }

    /* An event is one row among many lines, and the one being looked for. */
    article.event {
        background: var(--bg-raised);
    }

    .row {
        display: grid;
        grid-template-columns: 84px 40px 58px minmax(0, 1fr);
        gap: 10px;
        width: 100%;
        padding: 5px 12px;
        text-align: left;
        font-size: 11.5px;
        color: var(--text-dim);
        box-shadow: inset 3px 0 0 transparent;
    }

    .row:hover {
        background: var(--bg-hover);
    }

    .error .row {
        box-shadow: inset 3px 0 0 var(--error);
    }

    .warn .row {
        box-shadow: inset 3px 0 0 var(--warn);
    }

    .time {
        font-variant-numeric: tabular-nums;
    }

    .what {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        color: var(--text);
    }

    .pod {
        margin-right: 8px;
        color: var(--text-dim);
    }

    code {
        font-family: var(--mono);
    }

    .more {
        padding: 8px 14px 12px;
        background: var(--bg);
    }

    .acts {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
    }

    .acts .note {
        margin-right: auto;
    }

    .act {
        height: 24px;
        padding: 0 9px;
        font-size: 11.5px;
        color: var(--text);
        background: var(--bg-raised);
        border-radius: var(--radius-sm);
        box-shadow: inset 0 0 0 1px var(--border);
    }

    .act:hover {
        background: var(--bg-active);
    }

    .next {
        align-self: flex-start;
    }

    pre {
        margin: 8px 0 0;
        max-height: 300px;
        overflow: auto;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        font-family: var(--mono);
        font-size: 11.5px;
        line-height: 1.5;
    }
</style>

<!--
  The messages that keep coming back.

  A failing controller writes the same line every ten seconds with another
  number in it, and a list of lines buries the one other problem under four
  hundred copies of the first. Here each message is one row: how often it came,
  when it was first and last seen, and who wrote it.
-->
<script lang="ts">
    import { untrack } from 'svelte';
    import { LOG_MESSAGES } from '../catalogue';
    import { formatDateTime, formatTime } from '../datetime.svelte';
    import ErrorState from '../components/ErrorState.svelte';
    import Icon from '../components/Icon.svelte';
    import { workspace } from '../state/workspace.svelte';
    import LogBar from './LogBar.svelte';
    import LogLevels from './LogLevels.svelte';
    import { countLevels, gatherMessages, LEVELS, matcher, pretty, type Level, type MessageOrder } from './model';
    import { pageState } from './pagestate';
    import { readerFor } from './reader.svelte';

    interface Props {
        contextId: string;
    }

    let { contextId }: Props = $props();

    /** How many messages are drawn at a time. */
    const PAGE = 100;
    /** How many of a message's containers are offered by name. */
    const SOURCES = 8;

    const reader = untrack(() => readerFor(contextId, LOG_MESSAGES));
    const saved = untrack(() => pageState.of(contextId, LOG_MESSAGES));
    let query = $state(saved.recall('query', ''));
    let hidden = $state<Level[]>(saved.recall('hidden', []));
    let order = $state<MessageOrder>(saved.recall('order', 'severity'));
    $effect(() => {
        saved.keep({ minutes: reader.minutes, namespaces: reader.namespaces, query, hidden, order });
    });
    let opened = $state<string | null>(null);
    let limit = $state(PAGE);

    let context = $derived(workspace.contexts.find((c) => c.id === contextId) ?? null);
    let overview = $derived(reader.overview);

    $effect(() => {
        // Runs again once a reading has been forgotten; see LogOverview.
        void reader.overview;
        untrack(() => reader.ensure());
    });

    let found = $derived((overview?.entries ?? []).filter(matcher(query, false).match));
    let messages = $derived(
        overview
            ? gatherMessages(
                  found.filter((e) => !hidden.includes(e.level)),
                  new Date(overview.from).getTime(),
                  new Date(overview.to).getTime(),
                  order,
              )
            : [],
    );

    $effect(() => {
        void [query, hidden, order];
        limit = PAGE;
    });

    function setWindow(minutes: number): void {
        reader.minutes = minutes;
        reader.ensure();
    }

    function setNamespaces(next: string[]): void {
        reader.namespaces = next;
        reader.ensure();
    }

    const times = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'time' : 'times'}`;
</script>

<div class="messages">
    <LogBar
        {reader}
        bind:query
        placeholder="Search messages, pods and namespaces"
        loading={reader.loading}
        onrefresh={() => void reader.read()}
        onnamespaces={setNamespaces}
        onwindow={setWindow}
    />

    {#if reader.error && !overview}
        <ErrorState message={reader.error} {context} onRetry={() => void reader.read()} />
    {:else if !overview}
        <p class="note pad">Reading the logs of every container…</p>
    {:else}
        <div class={['page', { stale: reader.loading }]}>
            {#if reader.error}<p class="note error">Could not refresh, so this is the last reading: {reader.error}</p>{/if}
            <div class="levels" role="group" aria-label="Levels to show">
                <LogLevels counts={countLevels(found)} {hidden} onchange={(next) => (hidden = next)} />
                <select bind:value={order} aria-label="Order messages by">
                    <option value="severity">Most severe first</option>
                    <option value="count">Most frequent first</option>
                    <option value="newest">Newest problem first</option>
                </select>
            </div>
            <p class="note">
                {messages.length.toLocaleString()} different {messages.length === 1 ? 'message' : 'messages'}. Numbers, addresses and ids are left out when comparing.
                {#if overview.skipped || overview.partial || overview.truncated}Counts are of the lines that were read, which is not all of them; Overview says what was left out.{/if}
            </p>

            <div class="list">
                {#each messages.slice(0, limit) as m (m.key)}
                    {const most = $derived(Math.max(...m.trend))}
                    <article class={m.level || 'none'}>
                        <button class="row" aria-expanded={opened === m.key} onclick={() => (opened = opened === m.key ? null : m.key)}>
                            <span class="count">{m.count.toLocaleString()}×</span>
                            <span class="what">
                                <span class="shape">{m.shape || '(empty line)'}</span>
                                <span class="meta">
                                    {LEVELS.find((l) => l.level === m.level)?.level ? `${LEVELS.find((l) => l.level === m.level)?.one} · ` : ''}{m.sources[0].pod}{m.sources.length > 1 ? ` and ${m.sources.length - 1} more` : ''}
                                    · {m.count === 1 ? formatTime(m.last, { seconds: true }) : `${formatTime(m.first, { seconds: true })} – ${formatTime(m.last, { seconds: true })}`}
                                </span>
                            </span>
                            <!-- Its shape over the window; the numbers are beside it. -->
                            <svg class="trend" viewBox="0 0 {m.trend.length * 5} 24" preserveAspectRatio="none" aria-hidden="true">
                                {#each m.trend as n, i (i)}
                                    {#if n > 0}
                                        {const h = $derived(Math.max(2, (n / most) * 24))}
                                        <rect x={i * 5} y={24 - h} width="3" height={h} />
                                    {/if}
                                {/each}
                            </svg>
                        </button>
                        {#if opened === m.key}
                            <div class="more">
                                <p class="note">Latest, {formatDateTime(m.last, { seconds: true })}:</p>
                                <pre class="selectable">{pretty(m.latest.text)}</pre>
                                <p class="note">Written by — choose one to follow its log:</p>
                                <div class="sources">
                                    {#each m.sources.slice(0, SOURCES) as s (s.key)}
                                        <button
                                            title="{s.key}, {times(s.total)}"
                                            onclick={() => workspace.openLogs({ contextId, kind: 'pods', namespace: s.namespace, name: s.pod })}
                                        >
                                            <Icon name="terminal" size={12} />
                                            {s.namespace}/{s.pod}
                                            <b>{s.total.toLocaleString()}</b>
                                        </button>
                                    {/each}
                                    {#if m.sources.length > SOURCES}<span class="note">and {m.sources.length - SOURCES} more</span>{/if}
                                </div>
                            </div>
                        {/if}
                    </article>
                {:else}
                    <p class="note pad">{overview.entries.length === 0 ? 'Nothing was logged in this window.' : 'No messages match the filters.'}</p>
                {/each}
            </div>
            {#if messages.length > limit}
                <button class="next" onclick={() => (limit += PAGE)}>Show {Math.min(PAGE, messages.length - limit)} more</button>
            {/if}
        </div>
    {/if}
</div>

<style>
    .messages {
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

    .page.stale {
        opacity: 0.7;
    }

    .levels {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
    }

    select {
        height: 26px;
        margin-left: auto;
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
    }

    article + article {
        border-top: 1px solid var(--border-soft);
    }

    .row {
        display: grid;
        grid-template-columns: 64px minmax(0, 1fr) 120px;
        align-items: center;
        gap: 12px;
        width: 100%;
        padding: 8px 12px;
        text-align: left;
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

    .count {
        text-align: right;
        font-size: 13px;
        font-weight: 600;
        color: var(--text);
        font-variant-numeric: tabular-nums;
    }

    .what {
        display: flex;
        flex-direction: column;
        gap: 3px;
        min-width: 0;
    }

    .shape {
        display: -webkit-box;
        overflow: hidden;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
        line-clamp: 2;
        overflow-wrap: anywhere;
        font-family: var(--mono);
        font-size: 11.5px;
        color: var(--text);
    }

    .meta {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 11px;
        color: var(--text-faint);
    }

    .trend {
        width: 120px;
        height: 24px;
    }

    .trend rect {
        fill: var(--text-faint);
    }

    .error .trend rect {
        fill: var(--error);
    }

    .warn .trend rect {
        fill: var(--warn);
    }

    .more {
        padding: 4px 14px 14px 88px;
        background: var(--bg);
    }

    .more .note {
        margin-top: 8px;
    }

    pre {
        margin: 6px 0 0;
        max-height: 300px;
        overflow: auto;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        font-family: var(--mono);
        font-size: 11.5px;
        line-height: 1.5;
    }

    .sources {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        margin-top: 6px;
    }

    .sources button,
    .next {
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
    }

    .sources button:hover,
    .next:hover {
        background: var(--bg-active);
    }

    .next {
        align-self: flex-start;
        flex: none;
    }
</style>

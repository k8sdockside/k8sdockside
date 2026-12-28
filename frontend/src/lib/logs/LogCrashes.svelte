<!--
  Containers that went down, and what they said last.

  The log anyone opens after a crash is the new run's, which starts out clean;
  the reason is in the run before it. This lists who went down, says in words
  what the exit code usually means, and opens straight onto those last lines.
-->
<script lang="ts">
    import { untrack } from 'svelte';
    import { LogService } from '../../../bindings/github.com/k8sdockside/k8sdockside/internal/services';
    import type * as kube from '../../../bindings/github.com/k8sdockside/k8sdockside/internal/kube/models.js';
    import { LOG_CRASHES } from '../catalogue';
    import { formatAge, formatDateTime, formatTime } from '../datetime.svelte';
    import ErrorState from '../components/ErrorState.svelte';
    import Icon from '../components/Icon.svelte';
    import { detail } from '../state/detail.svelte';
    import { workspace } from '../state/workspace.svelte';
    import LogBar from './LogBar.svelte';
    import { explainExit, sourceOf } from './model';
    import { pageState } from './pagestate';
    import { readerFor } from './reader.svelte';

    interface Props {
        contextId: string;
    }

    let { contextId }: Props = $props();

    // For the namespaces: the list of them, and the ones chosen here.
    const reader = untrack(() => readerFor(contextId, LOG_CRASHES));
    const saved = untrack(() => pageState.of(contextId, LOG_CRASHES));
    let query = $state(saved.recall('query', ''));
    let order = $state<'newest' | 'restarts'>(saved.recall('order', 'newest'));
    $effect(() => {
        saved.keep({ namespaces: reader.namespaces, query, order });
    });

    let crashes = $state.raw<kube.Crash[] | null>(null);
    let error = $state('');
    let loading = $state(false);
    let opened = $state<string | null>(null);
    let lines = $state.raw<kube.LogEntry[] | null>(null);
    let linesError = $state('');

    let context = $derived(workspace.contexts.find((c) => c.id === contextId) ?? null);
    const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

    let turn = 0;
    async function read(): Promise<void> {
        const mine = ++turn;
        loading = true;
        try {
            const found = (await LogService.Crashes(contextId, [...reader.namespaces])) ?? [];
            if (mine !== turn) return;
            crashes = found;
            error = '';
            opened = null;
        } catch (err) {
            if (mine === turn) error = message(err) || 'The pods could not be read.';
        } finally {
            if (mine === turn) loading = false;
        }
    }
    $effect(() => untrack(() => void read()));

    let shown = $derived.by(() => {
        const wanted = query.trim().toLowerCase();
        const found = (crashes ?? []).filter((c) => `${sourceOf(c)} ${c.reason} ${c.state} ${c.exitCode}`.toLowerCase().includes(wanted));
        return order === 'restarts' ? found.toSorted((a, b) => b.restarts - a.restarts) : found;
    });

    async function toggle(c: kube.Crash): Promise<void> {
        const key = sourceOf(c);
        if (opened === key) {
            opened = null;
            return;
        }
        opened = key;
        lines = null;
        linesError = '';
        try {
            const read = (await LogService.CrashLog(contextId, c.namespace, c.pod, c.container, c.previous)) ?? [];
            if (opened === key) lines = read;
        } catch (err) {
            if (opened === key) linesError = message(err);
        }
    }

    const podOf = (c: kube.Crash) => ({ contextId, kind: 'pods', namespace: c.namespace, name: c.pod });
</script>

<div class="crashes">
    <LogBar
        {reader}
        bind:query
        placeholder="Search pods, namespaces and reasons"
        {loading}
        onrefresh={() => void read()}
        onnamespaces={(next) => {
            reader.namespaces = next;
            void read();
        }}
    >
        {#snippet end()}
            <select bind:value={order} aria-label="Order crashes by">
                <option value="newest">Newest first</option>
                <option value="restarts">Most restarts first</option>
            </select>
        {/snippet}
    </LogBar>

    {#if error && !crashes}
        <ErrorState message={error} {context} onRetry={() => void read()} />
    {:else if !crashes}
        <p class="note pad">Looking for containers that went down…</p>
    {:else}
        <div class={['page', { stale: loading }]}>
            {#if error}<p class="note error">Could not refresh, so this is the last reading: {error}</p>{/if}
            <p class="note">The last time each container went down, for pods that still exist.</p>
            <div class="list">
                {#each shown as c (sourceOf(c))}
                    {const key = $derived(sourceOf(c))}
                    <article>
                        <button class="row" aria-expanded={opened === key} onclick={() => void toggle(c)}>
                            <Icon name={opened === key ? 'chevron-down' : 'chevron-right'} size={12} />
                            <span class="who">
                                <span class="pod">{c.pod}</span>
                                <span class="meta">{c.namespace} · {c.container}</span>
                            </span>
                            <span class="why">
                                <span><b>{c.reason || 'Ended'}</b> · exit code {c.exitCode}</span>
                                <span class="meta">{explainExit(c.reason, c.exitCode)}</span>
                            </span>
                            <span class="now">
                                <span class={{ bad: c.state !== 'Running' }}>{c.state === 'Running' ? 'Running again' : c.state}</span>
                                <span class="meta" title={c.at ? formatDateTime(c.at, { seconds: true }) : undefined}>
                                    {c.at ? `${formatAge(c.at)} ago · ` : ''}{c.restarts.toLocaleString()} {c.restarts === 1 ? 'restart' : 'restarts'}
                                </span>
                            </span>
                        </button>
                        {#if opened === key}
                            <div class="more">
                                <div class="acts">
                                    <span class="note">Its last lines before it went down</span>
                                    <button onclick={() => workspace.openLogs(podOf(c))}><Icon name="terminal" size={12} /> Log now</button>
                                    <button onclick={() => void detail.open(podOf(c))}><Icon name="box" size={12} /> Pod details</button>
                                </div>
                                {#if c.message}<pre class="selectable">{c.message}</pre>{/if}
                                {#if linesError}
                                    <p class="note error">That log could not be read; the node may have dropped it already. {linesError}</p>
                                {:else if lines === null}
                                    <p class="note">Reading…</p>
                                {:else if lines.length === 0}
                                    <p class="note">It wrote nothing.</p>
                                {:else}
                                    <div class="log selectable" role="log" aria-label="Last lines of {c.container}">
                                        {#each lines as line, i (i)}
                                            <div class={line.level || 'none'}><span>{formatTime(line.at, { seconds: true })}</span>{line.text}</div>
                                        {/each}
                                    </div>
                                {/if}
                            </div>
                        {/if}
                    </article>
                {:else}
                    <p class="note pad">{crashes.length === 0 ? 'No container has gone down.' : 'No crashes match the search.'}</p>
                {/each}
            </div>
        </div>
    {/if}
</div>

<style>
    .crashes {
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
    }

    article + article {
        border-top: 1px solid var(--border-soft);
    }

    .row {
        display: grid;
        grid-template-columns: 12px minmax(0, 1fr) minmax(0, 1.6fr) minmax(110px, auto);
        align-items: center;
        gap: 12px;
        width: 100%;
        padding: 8px 12px;
        text-align: left;
        font-size: 12px;
        color: var(--text);
    }

    .row:hover {
        background: var(--bg-hover);
    }

    .who,
    .why,
    .now {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
    }

    .now {
        text-align: right;
    }

    .pod {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .meta {
        font-size: 11px;
        color: var(--text-dim);
    }

    .bad {
        color: var(--error);
    }

    .more {
        padding: 10px 14px 14px 36px;
        background: var(--bg);
    }

    .acts {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        margin-bottom: 8px;
    }

    .acts .note {
        margin-right: auto;
    }

    .acts button {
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
    }

    .acts button:hover {
        background: var(--bg-active);
    }

    pre,
    .log {
        margin: 0 0 8px;
        max-height: 360px;
        overflow: auto;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        font-family: var(--mono);
        font-size: 11.5px;
        line-height: 1.5;
    }

    .log div {
        padding-left: 8px;
        box-shadow: inset 2px 0 0 transparent;
    }

    .log .error {
        box-shadow: inset 2px 0 0 var(--error);
    }

    .log .warn {
        box-shadow: inset 2px 0 0 var(--warn);
    }

    .log span {
        margin-right: 10px;
        color: var(--text-faint);
        user-select: none;
    }
</style>

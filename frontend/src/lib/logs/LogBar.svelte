<!-- The row of controls at the top of every page in the Logs section. -->
<script lang="ts">
    import { untrack, type Snippet } from 'svelte';
    import Icon from '../components/Icon.svelte';
    import NamespacePicker from '../components/NamespacePicker.svelte';
    import type { LogReader } from './reader.svelte';

    interface Props {
        reader: Pick<LogReader, 'minutes' | 'namespaces' | 'known' | 'readNamespaces'>;
        query: string;
        placeholder: string;
        /** Why the search cannot be used as typed, if it cannot. */
        problem?: string;
        loading?: boolean;
        /** Left out by a page that is live. */
        onrefresh?: () => void;
        onnamespaces: (next: string[]) => void;
        /** Left out by a page that is not about a stretch of time. */
        onwindow?: (minutes: number) => void;
        /** Offers no limit too, as a window of 0 minutes. */
        anytime?: boolean;
        /** What the page adds beside the search, and beside Refresh. */
        beside?: Snippet;
        end?: Snippet;
    }

    let {
        reader,
        query = $bindable(),
        placeholder,
        problem = '',
        loading = false,
        onrefresh,
        onnamespaces,
        onwindow,
        anytime = false,
        beside,
        end,
    }: Props = $props();

    const WINDOWS = [
        { minutes: 5, label: '5m' },
        { minutes: 15, label: '15m' },
        { minutes: 60, label: '1h' },
        { minutes: 360, label: '6h' },
        { minutes: 1440, label: '24h' },
    ];

    // Once: a page may hand over a new object each time the answer arrives.
    $effect(() => untrack(() => void reader.readNamespaces()));
</script>

<div class="bar">
    {#if onwindow}
        <div class="windows" role="group" aria-label="How far back">
            {#each anytime ? [...WINDOWS, { minutes: 0, label: 'All' }] : WINDOWS as w (w.minutes)}
                <button class={{ on: reader.minutes === w.minutes }} aria-pressed={reader.minutes === w.minutes} onclick={() => onwindow(w.minutes)}>
                    {w.label}
                </button>
            {/each}
        </div>
    {/if}
    <NamespacePicker namespaces={reader.known} selected={reader.namespaces} onchange={onnamespaces} />
    <label class={['find', { bad: problem !== '' }]}>
        <Icon name="search" size={13} />
        <input {placeholder} aria-label="Search" bind:value={query} />
    </label>
    {@render beside?.()}
    <span class="room"></span>
    {@render end?.()}
    {#if onrefresh}
        <button class="refresh" onclick={onrefresh} disabled={loading}>
            <Icon name="refresh" size={13} />
            {loading ? 'Reading…' : 'Refresh'}
        </button>
    {/if}
</div>

<style>
    .bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px 10px;
        padding: 8px 14px;
        border-bottom: 1px solid var(--border);
    }

    .room {
        flex: 1 1 0;
    }

    .windows {
        display: flex;
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        overflow: hidden;
    }

    .windows button {
        padding: 4px 10px;
        font-size: 11.5px;
        color: var(--text-dim);
    }

    .windows button + button {
        border-left: 1px solid var(--border);
    }

    .windows button.on {
        background: var(--bg-active);
        color: var(--text);
    }

    .find {
        display: flex;
        align-items: center;
        gap: 6px;
        flex: 0 1 300px;
        height: 26px;
        padding: 0 8px;
        color: var(--text-faint);
        background: var(--bg);
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
    }

    .find:focus-within {
        border-color: var(--accent);
    }

    .find.bad {
        border-color: var(--error);
    }

    .find input {
        flex: 1;
        min-width: 0;
        border: none;
        background: none;
        color: var(--text);
        font: inherit;
        font-size: 12px;
        outline: none;
    }

    .refresh {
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

    .refresh:hover {
        background: var(--bg-active);
    }
</style>

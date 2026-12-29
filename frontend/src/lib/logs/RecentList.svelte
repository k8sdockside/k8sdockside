<!--
  What the dashboard's recent events and recent logs have in common: a heading
  that leads to the full page, one filter, and a list that is taken further back
  a few rows at a time. Where the rows come from is the caller's.
-->
<script lang="ts" module>
    /** How many rows are shown at first, and how many more each time. */
    export const STEP = 20;
</script>

<script lang="ts" generics="C extends string">
    import { tick, type Snippet } from 'svelte';
    import Icon from '../components/Icon.svelte';
    import SortableTable from '../components/SortableTable.svelte';
    import type { Row } from '../state/adopt';

    interface Props {
        title: string;
        /** What the heading's tooltip says it opens. */
        hint: string;
        onopen: () => void;
        choices: { value: C; label: string }[];
        chosen: C;
        onchoose: (choice: C) => void;
        columns: string[];
        rows: Row[];
        empty: string;
        onselect: (row: Row) => void;
        /** Whether there is anything further back. */
        more: boolean;
        /** Whether older rows are being read. */
        busy?: boolean;
        /** Shows more; settles once the rows are there. */
        onmore: () => void | Promise<void>;
        /** Whether the list is held still, being further back than its newest rows. */
        held: boolean;
        onlatest: () => void;
        /** Shown in place of the table until there is one. */
        waiting?: string;
        /** Under the list: what is missing from it. */
        notes?: string[];
        /** Gives the last column whatever room the others leave. */
        message?: boolean;
        children?: Snippet;
    }

    let {
        title,
        hint,
        onopen,
        choices,
        chosen,
        onchoose,
        columns,
        rows,
        empty,
        onselect,
        more,
        busy = false,
        onmore,
        held,
        onlatest,
        waiting = '',
        notes = [],
        message = false,
        children,
    }: Props = $props();

    let box = $state<HTMLElement | null>(null);
    let section = $state<HTMLElement | null>(null);
    /**
     * The least height the section keeps, in px. A filter that leaves two rows
     * of twenty would otherwise shorten the page, and somebody at the bottom of
     * it would be thrown up it, away from the button they just pressed.
     */
    let floor = $state(0);

    function holdHeight(): void {
        floor = section?.offsetHeight ?? 0;
    }

    function choose(choice: C): void {
        holdHeight();
        onchoose(choice);
    }

    /** Shows more and scrolls to the first row that was added. */
    async function further(): Promise<void> {
        const before = rows.length;
        await onmore();
        await tick();
        const row = box?.querySelectorAll<HTMLElement>('tr[data-row]')[before];
        if (box && row) box.scrollTop = row.offsetTop - (box.querySelector('thead')?.offsetHeight ?? 0);
    }

    function latest(): void {
        holdHeight();
        onlatest();
        if (box) box.scrollTop = 0;
    }
</script>

<section class="recent" bind:this={section} style:min-height={floor ? `${floor}px` : null}>
    <header>
        <h2><button onclick={onopen} title={hint}>{title}</button></h2>
        <div class="choices" role="group" aria-label="Show in {title.toLowerCase()}">
            {#each choices as c (c.value)}
                <button aria-pressed={chosen === c.value} onclick={() => choose(c.value)}>{c.label}</button>
            {/each}
        </div>
    </header>
    {@render children?.()}
    {#if waiting}
        <p class="note">{waiting}</p>
    {:else}
        <div class={['table', { held, message }]} bind:this={box}>
            <SortableTable {columns} {rows} {empty} {onselect} />
        </div>
        {#if more || held}
            <div class="foot">
                {#if more}
                    <button class="act" disabled={busy} onclick={() => void further()}>
                        <Icon name="chevron-down" size={12} />
                        {busy ? 'Reading…' : `Show ${STEP} more`}
                    </button>
                {/if}
                {#if held}
                    <button class="act" onclick={latest}><Icon name="chevron-up" size={12} /> Latest</button>
                    <span class="note">{rows.length} shown. The list holds still until you go back to the latest.</span>
                {/if}
            </div>
        {/if}
    {/if}
    {#each notes as note (note)}<p class="note">{note}</p>{/each}
</section>

<style>
    .recent {
        margin-top: 26px;
    }

    header {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 10px;
    }

    /* A link into the full page, kept looking like the heading it is until
       pointed at. */
    h2 {
        margin: 0;
        font-size: 11px;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--text-faint);
        font-weight: 600;
    }

    h2 button {
        font: inherit;
        letter-spacing: inherit;
        text-transform: inherit;
        color: inherit;
        padding: 0;
        cursor: pointer;
    }

    h2 button:hover {
        color: var(--accent);
    }

    .choices {
        display: inline-flex;
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
        overflow: hidden;
    }

    .choices button {
        height: 24px;
        padding: 0 9px;
        font-size: 11.5px;
        color: var(--text-dim);
        background: var(--bg-panel);
    }

    .choices button + button {
        border-left: 1px solid var(--border);
    }

    .choices button[aria-pressed='true'] {
        color: var(--text);
        background: var(--bg-active);
    }

    .note {
        margin: 6px 0;
        font-size: 12px;
        color: var(--text-dim);
        overflow-wrap: anywhere;
    }

    .foot {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 4px 8px;
        margin-top: 8px;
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
    }

    .act:hover:not(:disabled) {
        background: var(--bg-active);
    }

    .act:disabled {
        opacity: 0.6;
        cursor: default;
    }

    .table {
        position: relative;
        border: 1px solid var(--border);
        border-radius: var(--radius);
        overflow: auto;
        max-height: 340px;
    }

    /* Somebody reading back through it wants more of it on screen. */
    .table.held {
        max-height: min(70vh, 640px);
    }

    /* Cut at the edge of the list rather than at the width a cell usually
       stops at. */
    .table.message :global(tbody tr[data-row] td:last-child) {
        width: 100%;
        min-width: 240px;
        max-width: 0;
        font-family: var(--mono);
        font-size: 11.5px;
    }
</style>

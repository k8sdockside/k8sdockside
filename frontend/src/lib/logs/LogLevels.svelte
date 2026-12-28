<!-- A switch per severity, each with its count: the page's legend and filter in one. -->
<script lang="ts">
    import { LEVELS, type Level } from './model';

    interface Props {
        counts: Record<Level, number>;
        hidden: Level[];
        onchange: (hidden: Level[]) => void;
    }

    let { counts, hidden, onchange }: Props = $props();

    const without = (level: Level) => (hidden.includes(level) ? hidden.filter((l) => l !== level) : [...hidden, level]);

    /** Shows one level alone, or all of them again when it already is. */
    function only(level: Level): void {
        const others = LEVELS.map((l) => l.level).filter((l) => l !== level);
        const alone = !hidden.includes(level) && others.every((l) => hidden.includes(l));
        onchange(alone ? [] : others);
    }
</script>

{#each LEVELS as l (l.level)}
    <button
        class={['level', l.level || 'none', { off: hidden.includes(l.level) }]}
        aria-pressed={!hidden.includes(l.level)}
        title="Click to show or hide. Double-click to show only these."
        onclick={(event) => {
            // The second click of a double one is the double click's to answer.
            if (event.detail < 2) onchange(without(l.level));
        }}
        ondblclick={() => {
            // The first click has already switched it; put that back first.
            onchange(without(l.level));
            only(l.level);
        }}
    >
        <i></i>
        {l.label}
        <b>{counts[l.level].toLocaleString()}</b>
    </button>
{/each}

<style>
    .level {
        display: flex;
        align-items: center;
        gap: 7px;
        height: 28px;
        padding: 0 11px;
        font-size: 12px;
        color: var(--text-dim);
        background: var(--bg-raised);
        border-radius: var(--radius-sm);
        box-shadow: inset 0 0 0 1px var(--border);
    }

    .level b {
        color: var(--text);
    }

    .level i {
        width: 9px;
        height: 9px;
        border-radius: 2px;
        background: color-mix(in srgb, var(--text-faint) 50%, var(--bg-panel));
    }

    .level.error i {
        background: var(--error);
    }

    .level.warn i {
        background: var(--warn);
    }

    .level.off {
        opacity: 0.5;
        text-decoration: line-through;
    }
</style>

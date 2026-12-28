<!--
  How much was logged, against time: a bar per stretch, errors at the foot so
  that they share a baseline and can be compared, warnings on them, the rest on
  top. A bar is a button: it narrows the lines below to its stretch of time.
-->
<script lang="ts">
    import { formatTime } from '../datetime.svelte';
    import { CHART_RIGHT, niceTop, type Bucket } from './model';

    interface Props {
        buckets: Bucket[];
        span: { from: number; to: number } | null;
        onpick: (span: { from: number; to: number } | null) => void;
        /** Where the axis starts, for a page lining something up with it. */
        left?: number;
        /** Whether the bars count events, which are warnings or not and never errors. */
        events?: boolean;
    }

    let { buckets, span, onpick, left = 44, events = false }: Props = $props();

    const PLOT_H = 110;
    const TOP = 8;
    const AXIS_H = 20;
    const GAP = 2;

    let width = $state(800);
    let hovered = $state<number | null>(null);

    let slot = $derived(Math.max(1, width - left - CHART_RIGHT) / Math.max(1, buckets.length));
    let bar = $derived(Math.min(24, Math.max(1, slot - GAP)));
    let top = $derived(niceTop(Math.max(0, ...buckets.map((b) => b.total))));
    let seconds = $derived((buckets[0]?.to ?? 0) - (buckets[0]?.from ?? 0) < 60_000);

    const y = (n: number) => TOP + PLOT_H - (n / top) * PLOT_H;

    /** The segments that have something in them, from the baseline up. */
    function segments(b: Bucket): { part: string; y: number; height: number; last: boolean }[] {
        let below = 0;
        const out: { part: string; y: number; height: number; last: boolean }[] = [];
        for (const part of ['error', 'warn', 'other'] as const) {
            if (b[part] === 0) continue;
            const foot = y(below) - (below > 0 ? GAP : 0);
            below += b[part];
            // Never thinner than can be seen: one error among thousands of
            // lines is the thing being looked for.
            out.push({ part, y: Math.min(y(below), foot - 2), height: Math.max(2, foot - y(below)), last: false });
        }
        if (out.length > 0) out[out.length - 1].last = true;
        return out;
    }

    /** A bar whose data end is rounded and whose foot is square. */
    function shape(x: number, s: { y: number; height: number; last: boolean }): string {
        const r = s.last ? Math.min(4, bar / 2, s.height) : 0;
        const foot = s.y + s.height;
        return `M${x} ${foot}V${s.y + r}Q${x} ${s.y} ${x + r} ${s.y}H${x + bar - r}Q${x + bar} ${s.y} ${x + bar} ${s.y + r}V${foot}Z`;
    }

    let ticks = $derived.by(() => {
        const every = Math.max(1, Math.ceil(buckets.length / Math.max(2, Math.floor(width / 110))));
        return buckets.map((b, i) => ({ i, at: b.from })).filter(({ i }) => i % every === 0 && left + i * slot < width - 40);
    });

    const picked = (b: Bucket) => span !== null && b.from >= span.from && b.to <= span.to;

    function pick(b: Bucket): void {
        onpick(picked(b) ? null : { from: b.from, to: b.to });
    }

    function onKey(event: KeyboardEvent, b: Bucket): void {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        pick(b);
    }

    const stretch = (b: Bucket) => `${formatTime(b.from, { seconds })} – ${formatTime(b.to, { seconds })}`;
</script>

<div class="chart" bind:clientWidth={width}>
    <svg {width} height={TOP + PLOT_H + AXIS_H} role="group" aria-label={events ? 'Events over time, by when each was last seen' : 'Lines logged over time'}>
        {#each [0, top / 2, top] as n (n)}
            <line class="grid" x1={left} x2={width - CHART_RIGHT} y1={y(n)} y2={y(n)} />
            <text class="tick" x={left - 6} y={y(n) + 3} text-anchor="end">{n.toLocaleString()}</text>
        {/each}
        {#each ticks as tick (tick.i)}
            <text class="tick" x={left + tick.i * slot} y={TOP + PLOT_H + 14}>{formatTime(tick.at, { seconds })}</text>
        {/each}
        {#each buckets as b, i (b.from)}
            <g
                class={['bar', { dim: span !== null && !picked(b), hovered: hovered === i }]}
                role="button"
                tabindex={b.total > 0 ? 0 : -1}
                aria-pressed={picked(b)}
                aria-label="{stretch(b)}: {events ? '' : `${b.error} errors, `}{b.warn} warnings, {b.other} {events ? 'normal' : 'other'}"
                onpointerenter={() => (hovered = i)}
                onpointerleave={() => (hovered = null)}
                onfocus={() => (hovered = i)}
                onblur={() => (hovered = null)}
                onclick={() => pick(b)}
                onkeydown={(event) => onKey(event, b)}
            >
                <rect class="hit" x={left + i * slot} y={TOP} width={slot} height={PLOT_H} />
                {#each segments(b) as s (s.part)}
                    <path class={s.part} d={shape(left + i * slot + (slot - bar) / 2, s)} />
                {/each}
            </g>
        {/each}
    </svg>

    {#if hovered !== null && buckets[hovered]}
        {const b = $derived(buckets[hovered])}
        {const x = $derived(left + (hovered + 0.5) * slot)}
        <div class={["tip", { left: x > width / 2 }]} style:left="{x}px">
            <div class="when">{stretch(b)}</div>
            {#if !events}<div><i class="error"></i><b>{b.error.toLocaleString()}</b> errors</div>{/if}
            <div><i class="warn"></i><b>{b.warn.toLocaleString()}</b> warnings</div>
            <div><i class="other"></i><b>{b.other.toLocaleString()}</b> {events ? 'normal' : 'other lines'}</div>
        </div>
    {/if}
</div>

<style>
    .chart {
        position: relative;
        border: 1px solid var(--border);
        border-radius: var(--radius);
        background: var(--bg-panel);
    }

    svg {
        display: block;
    }

    .grid {
        stroke: var(--chart-grid);
    }

    .tick {
        font-size: 10px;
        fill: var(--text-faint);
        font-variant-numeric: tabular-nums;
    }

    .bar {
        cursor: pointer;
        outline: none;
    }

    .hit {
        fill: transparent;
    }

    .bar.hovered .hit {
        fill: var(--bg-hover);
    }

    .bar.dim path {
        opacity: 0.35;
    }

    path.error {
        fill: var(--error);
    }

    path.warn {
        fill: var(--warn);
    }

    /* Quieter than the other two: these are the lines nobody came for. */
    path.other {
        fill: color-mix(in srgb, var(--text-faint) 50%, var(--bg-panel));
    }

    .tip {
        position: absolute;
        top: 8px;
        margin-left: 14px;
        padding: 6px 9px;
        z-index: 2;
        pointer-events: none;
        white-space: nowrap;
        font-size: 11px;
        color: var(--text-dim);
        background: var(--bg-raised);
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
    }

    .tip.left {
        margin-left: -14px;
        transform: translateX(-100%);
    }

    .tip b {
        color: var(--text);
    }

    .when {
        margin-bottom: 3px;
    }

    .tip i {
        display: inline-block;
        width: 10px;
        height: 2px;
        margin-right: 6px;
        vertical-align: middle;
        background: color-mix(in srgb, var(--text-faint) 50%, var(--bg-panel));
    }

    .tip i.error {
        background: var(--error);
    }

    .tip i.warn {
        background: var(--warn);
    }
</style>

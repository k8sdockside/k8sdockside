<!--
  Events against time, a row per reason, on the axis of the chart above it: the
  two are read together, so a moment in one is straight above it in the other.
  A mark is a button and opens the event.
-->
<script lang="ts">
    import type * as kube from '../../../bindings/github.com/k8sdockside/k8sdockside/internal/kube/models.js';
    import { formatDateTime, formatTime } from '../datetime.svelte';
    import { lanesOf } from '../events';
    import { CHART_RIGHT } from './model';

    interface Props {
        events: kube.TimelineEvent[];
        from: number;
        to: number;
        /** Where the axis starts, which the names of the rows go before. */
        left: number;
        span: { from: number; to: number } | null;
        onopen: (e: kube.TimelineEvent) => void;
    }

    let { events, from, to, left, span, onopen }: Props = $props();

    const LANES = 8;
    const LANE_H = 24;

    let width = $state(800);
    let lanes = $derived(lanesOf(events, LANES));
    let height = $derived(lanes.length * LANE_H);

    function x(t: number): number {
        const along = (Math.min(Math.max(t, from), to) - from) / Math.max(1, to - from);
        return left + along * Math.max(1, width - left - CHART_RIGHT);
    }

    const ms = (at: string) => new Date(at).getTime();
    const outside = (e: kube.TimelineEvent) => span !== null && (ms(e.at) < span.from || ms(e.first) >= span.to);

    function describe(e: kube.TimelineEvent): string {
        const when =
            e.first === e.at
                ? formatDateTime(e.at, { seconds: true })
                : `${formatDateTime(e.first, { seconds: true })} – ${formatTime(e.at, { seconds: true })}, ${e.count} times`;
        return `${e.reason} — ${e.objectNamespace ? `${e.objectNamespace}/` : ''}${e.object}\n${when}\n${e.message}`;
    }

    function onKey(event: KeyboardEvent, e: kube.TimelineEvent): void {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onopen(e);
    }
</script>

<div class="lanes" bind:clientWidth={width}>
    <svg {width} {height} role="group" aria-label="Events over time, by reason">
        {#if span}<rect class="picked" x={x(span.from)} y="0" width={Math.max(1, x(span.to) - x(span.from))} {height} />{/if}
        {#each lanes as lane, i (lane.reason)}
            {const y = $derived(i * LANE_H + LANE_H / 2)}
            <line class="lane" x1={left} x2={width - CHART_RIGHT} y1={y} y2={y} />
            <text x={left - 10} y={y + 4} text-anchor="end">
                {lane.reason.length > 22 ? lane.reason.slice(0, 21) + '…' : lane.reason}
                <title>{lane.reason}: {lane.count}</title>
            </text>
            {#each lane.events as e (e.namespace + '/' + e.name)}
                {const x1 = $derived(x(ms(e.first)))}
                {const x2 = $derived(x(ms(e.at)))}
                <g
                    class={['mark', { warning: e.type === 'Warning', dim: outside(e) }]}
                    role="button"
                    tabindex="0"
                    aria-label="{e.reason}: {e.object}"
                    onclick={() => onopen(e)}
                    onkeydown={(event) => onKey(event, e)}
                >
                    <title>{describe(e)}</title>
                    <rect class="hit" x={x1 - 8} y={y - LANE_H / 2} width={x2 - x1 + 16} height={LANE_H} />
                    {#if x2 - x1 > 2}<line class="run" {x1} {x2} y1={y} y2={y} />{/if}
                    <circle cx={x2} cy={y} r="4.5" />
                </g>
            {/each}
        {/each}
    </svg>
</div>

<style>
    .lanes {
        border: 1px solid var(--border);
        border-radius: var(--radius);
        background: var(--bg-panel);
        padding: 4px 0;
        overflow: hidden;
    }

    svg {
        display: block;
    }

    .lane {
        stroke: var(--chart-grid);
    }

    .picked {
        fill: var(--bg-hover);
    }

    text {
        font-size: 11px;
        fill: var(--text-dim);
    }

    .mark {
        cursor: pointer;
        outline: none;
    }

    .mark.dim {
        opacity: 0.35;
    }

    .hit {
        fill: transparent;
    }

    circle {
        fill: var(--text-faint);
        stroke: var(--bg-panel);
        stroke-width: 2;
        paint-order: stroke;
    }

    .run {
        stroke: color-mix(in srgb, var(--text-faint) 45%, transparent);
        stroke-width: 4;
        stroke-linecap: round;
    }

    .warning circle {
        fill: var(--warn);
    }

    .warning .run {
        stroke: color-mix(in srgb, var(--warn) 45%, transparent);
    }

    .mark:hover circle,
    .mark:focus-visible circle {
        stroke: var(--text);
    }
</style>

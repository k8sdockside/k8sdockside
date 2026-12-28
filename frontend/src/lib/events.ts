// Events laid out in rows, for the views that draw them against time.

import type * as kube from '../../bindings/github.com/k8sdockside/k8sdockside/internal/kube/models.js';
import type { Table } from './state/adopt';

export interface Lane {
    reason: string;
    warning: boolean;
    count: number;
    events: kube.TimelineEvent[];
}

/** One row per reason, warnings first, busiest first; the tail folded into one. */
export function lanesOf(events: kube.TimelineEvent[], most: number): Lane[] {
    const by = new Map<string, Lane>();
    for (const e of events) {
        const reason = e.reason || '(no reason)';
        let lane = by.get(reason);
        if (!lane) {
            lane = { reason, warning: false, count: 0, events: [] };
            by.set(reason, lane);
        }
        lane.events.push(e);
        lane.count += e.count;
        if (e.type === 'Warning') lane.warning = true;
    }
    const sorted = [...by.values()].sort(
        (a, b) => Number(b.warning) - Number(a.warning) || b.count - a.count || a.reason.localeCompare(b.reason),
    );
    if (sorted.length <= most) return sorted;
    const kept = sorted.slice(0, most - 1);
    const rest = sorted.slice(most - 1);
    kept.push({
        reason: `${rest.length} other reasons`,
        warning: rest.some((l) => l.warning),
        count: rest.reduce((n, l) => n + l.count, 0),
        events: rest.flatMap((l) => l.events),
    });
    return kept;
}

/** One row of the Events page. */
export interface ClusterEvent {
    id: string;
    /** The event object's own namespace and name, for opening its report. */
    namespace: string;
    name: string;
    warning: boolean;
    reason: string;
    message: string;
    count: number;
    first: number;
    last: number;
    /** What it is about, as Kind/name, and the kind on its own. */
    object: string;
    about: string;
    /** The same object as the app opens it; its kind is empty when it cannot. */
    ref: kube.Ref | null;
}

export const eventId = (e: { namespace: string; name: string }) => `${e.namespace}/${e.name}`;

/** The live events table, read into what the page filters and sorts by. */
export function eventsOf(table: Table): ClusterEvent[] {
    const at = new Map(table.columns.map((name, i) => [name, i]));
    return table.rows.map((row) => {
        const cell = (name: string) => row.cells[at.get(name) ?? -1];
        const time = (name: string) => Date.parse(cell(name)?.at ?? '') || 0;
        const object = cell('Involved Object')?.text ?? '';
        const last = time('Last Seen');
        return {
            id: eventId(row),
            namespace: row.namespace,
            name: row.name,
            warning: cell('Type')?.text === 'Warning',
            reason: cell('Reason')?.text ?? '',
            message: cell('Message')?.text ?? '',
            count: Number(cell('Count')?.text) || 1,
            first: time('First Seen') || last,
            last,
            object,
            about: object.split('/')[0],
            ref: cell('Involved Object')?.ref ?? null,
        };
    });
}

export interface EventFilter {
    query: string;
    warnings: boolean;
    normal: boolean;
    /** One reason, and one kind of object; empty for all of them. */
    reason: string;
    about: string;
    /** The earliest and latest moment to show. */
    from: number;
    to: number;
}

type Part = 'type' | 'reason' | 'about' | 'time';

/**
 * The events that pass a filter. `except` leaves one part of it out, which is
 * how a control counts what choosing something else in it would show.
 */
export function filterEvents(events: ClusterEvent[], filter: EventFilter, except?: Part): ClusterEvent[] {
    // Every word, in any order: "web backoff" is a pod and what is wrong with it.
    const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
    return events.filter((e) => {
        if (except !== 'type' && !(e.warning ? filter.warnings : filter.normal)) return false;
        if (except !== 'reason' && filter.reason && e.reason !== filter.reason) return false;
        if (except !== 'about' && filter.about && e.about !== filter.about) return false;
        // By when it was last seen, which is where the chart counts it.
        if (except !== 'time' && (e.last < filter.from || e.last >= filter.to)) return false;
        if (words.length === 0) return true;
        const text = `${e.warning ? 'warning' : 'normal'} ${e.reason} ${e.namespace}/${e.object} ${e.message}`.toLowerCase();
        return words.every((w) => text.includes(w));
    });
}

export type EventOrder = 'last' | 'first' | 'count' | 'type' | 'reason' | 'object' | 'namespace';

/** Which way round a column is wanted first: the newest and the most, but A to Z. */
export const startsDescending = (order: EventOrder) => order === 'last' || order === 'first' || order === 'count';

export function sortEvents(events: ClusterEvent[], order: EventOrder, descending: boolean): ClusterEvent[] {
    const text = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
    const compare: Record<EventOrder, (a: ClusterEvent, b: ClusterEvent) => number> = {
        last: (a, b) => a.last - b.last,
        first: (a, b) => a.first - b.first,
        count: (a, b) => a.count - b.count,
        type: (a, b) => Number(b.warning) - Number(a.warning),
        reason: (a, b) => text(a.reason, b.reason),
        object: (a, b) => text(a.object, b.object),
        namespace: (a, b) => text(a.namespace, b.namespace),
    };
    const way = descending ? -1 : 1;
    // Equal ones newest first, whichever way the column goes.
    return [...events].sort((a, b) => way * compare[order](a, b) || b.last - a.last);
}

/** Each value there is with how many events have it, the most common first. */
export function tally(events: ClusterEvent[], of: (e: ClusterEvent) => string, chosen: string): { value: string; count: number }[] {
    const by = new Map<string, number>();
    for (const e of events) by.set(of(e), (by.get(of(e)) ?? 0) + 1);
    // Still offered when nothing has it any more, or the list would be
    // narrowed by something its control does not show.
    if (chosen && !by.has(chosen)) by.set(chosen, 0);
    return [...by].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

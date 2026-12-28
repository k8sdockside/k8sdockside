// One cluster's logs as the pages in the Logs section read them.
//
// Each page has a reader, since each keeps its own namespaces and time window,
// but a reading is shared: two pages looking at the same stretch are two looks
// at the same lines, and asking every container for them again to change page
// would be slow and would show two different moments. Readers also outlive the
// pages, since a pane rebuilds its view whenever a tab comes forward.

import { Events } from '@wailsio/runtime';
import { LogService, ResourceService } from '../../../bindings/github.com/k8sdockside/k8sdockside/internal/services';
import type * as kube from '../../../bindings/github.com/k8sdockside/k8sdockside/internal/kube/models.js';
import { adoptOverview, type Overview } from './model';
import { pageState } from './pagestate';

/** How old another page's reading may be and still be this one's too. */
const FRESH_MS = 60_000;
/** How many readings are held per cluster beside the ones on show. */
const HELD = 2;

interface Reading {
    at: number;
    result: Promise<Overview>;
}

/** The latest readings, by context and then by what was asked for. */
const readings = new Map<string, Map<string, Reading>>();

export class LogReader {
    minutes = $state(15);
    /** None chosen is all of them. */
    namespaces = $state<string[]>([]);
    /** Every namespace there is, for the picker. */
    known = $state<string[]>([]);
    overview = $state.raw<Overview | null>(null);
    error = $state('');
    loading = $state(false);
    /** Counts the times this was reset, for what a page reads on its own. */
    generation = $state(0);

    /** What the current reading, or the one under way, was asked for. */
    private scope = '';
    /** Which reading is the current one, so a slow one cannot land over it. */
    private turn = 0;
    private current: Reading | null = null;

    constructor(
        readonly contextId: string,
        page: string,
    ) {
        this.minutes = pageState.recall(contextId, page, 'minutes', 15);
        this.namespaces = pageState.recall<string[]>(contextId, page, 'namespaces', []);
    }

    /** Reads the logs unless what is here, or on another page, already answers. */
    ensure(): void {
        const held = readings.get(this.contextId)?.get(this.wanted());
        const usable = held && Date.now() - held.at < FRESH_MS ? held : null;
        const newer = usable !== null && usable.at > (this.current?.at ?? 0);
        if (this.scope !== this.wanted() || newer) void this.take(usable ?? this.ask());
    }

    read(): Promise<void> {
        return this.take(this.ask());
    }

    private ask(): Reading {
        const scope = this.wanted();
        const held = readings.get(this.contextId) ?? new Map<string, Reading>();
        readings.set(this.contextId, held);
        const reading = {
            at: Date.now(),
            result: LogService.Overview(this.contextId, [...this.namespaces], this.minutes).then(adoptOverview),
        };
        held.delete(scope);
        held.set(scope, reading);
        for (const old of [...held.keys()].slice(0, -HELD)) held.delete(old);
        // A failure is not an answer for the next page to be given.
        reading.result.catch(() => {
            if (held.get(scope) === reading) held.delete(scope);
        });
        return reading;
    }

    private async take(reading: Reading): Promise<void> {
        const mine = ++this.turn;
        this.current = reading;
        this.scope = this.wanted();
        this.loading = true;
        try {
            const result = await reading.result;
            if (mine !== this.turn) return;
            this.overview = result;
            this.error = '';
        } catch (err) {
            if (mine !== this.turn) return;
            this.error = (err instanceof Error ? err.message : String(err)) || 'The logs could not be read.';
            // Not an answer, so the next page to ask tries again.
            this.scope = '';
        } finally {
            if (mine === this.turn) this.loading = false;
        }
    }

    async readNamespaces(): Promise<void> {
        try {
            this.known = (await ResourceService.Namespaces(this.contextId)) ?? [];
        } catch {
            // The picker stays as it was; reading the logs says what is wrong.
        }
    }

    /** Forgets what was read: the context may be another cluster's now. */
    reset(): void {
        this.turn++;
        this.generation++;
        this.scope = '';
        this.current = null;
        this.overview = null;
        this.loading = false;
    }

    private wanted(): string {
        return `${this.minutes}|${this.namespaces.join(',')}`;
    }
}

/** Every reader there is, by context and then by page. */
const readers = new Map<string, Map<string, LogReader>>();

export function readerFor(contextId: string, page: string): LogReader {
    const pages = readers.get(contextId) ?? new Map<string, LogReader>();
    readers.set(contextId, pages);
    let reader = pages.get(page);
    if (!reader) {
        reader = new LogReader(contextId, page);
        pages.set(page, reader);
    }
    return reader;
}

Events.On('context:reconnect', (event: { data: string }) => {
    readings.delete(event.data);
    for (const reader of readers.get(event.data)?.values() ?? []) reader.reset();
});

/** Where Kubernetes files the events of things that are in no namespace. */
const CLUSTER_EVENTS = 'default';

/**
 * The events of some namespaces, or of the whole cluster when there are none.
 *
 * Nodes and other things outside every namespace come along whichever are
 * chosen: a node going down is the event most likely to explain a namespace's
 * errors, and it is filed under `default`, where nobody would think to look.
 */
export async function readEvents(
    contextId: string,
    namespaces: string[],
    minutes: number,
): Promise<{ events: kube.TimelineEvent[]; truncated: boolean }> {
    const read = async (namespace: string) => {
        const timeline = await ResourceService.EventTimeline(contextId, namespace, minutes);
        if (timeline.error) throw new Error(timeline.error);
        return { events: timeline.events ?? [], truncated: timeline.truncated };
    };
    const chosen = await Promise.all((namespaces.length > 0 ? namespaces : ['']).map(read));
    if (namespaces.length > 0 && !namespaces.includes(CLUSTER_EVENTS)) {
        try {
            const extra = await read(CLUSTER_EVENTS);
            chosen.push({ ...extra, events: extra.events.filter((e) => !e.objectNamespace) });
        } catch {
            // Not everybody may read that namespace; theirs are still here.
        }
    }
    return { events: chosen.flatMap((c) => c.events), truncated: chosen.some((c) => c.truncated) };
}

// What the Events page has been asked to show: one event, or the warnings. And
// what the log overview has: one line.
//
// Asked for from the dashboard, the fleet view, the search and the log pages,
// before the tab exists or while it is already showing, so it waits here for
// the page. Taken, not read, as plugins/focus.svelte.ts is and for the same
// reason: a request left lying would move the reader back every time the tab
// came forward again.

export interface EventRequest {
    /** The event to open and scroll to. */
    event?: { namespace: string; name: string };
    /** Shows the last hour's warnings alone. */
    warnings?: boolean;
}

/** A log line as the dashboard lists it, which is all there is to know it by. */
export interface LogLine {
    at: string;
    namespace: string;
    pod: string;
    container: string;
    text: string;
}

class Focus<T> {
    private pending = $state<Record<string, T>>({});

    request(contextId: string, wanted: T): void {
        this.pending[contextId] = wanted;
    }

    /** Hands over what is waiting for a cluster, and forgets it. Tracked in an effect. */
    take(contextId: string): T | null {
        const wanted = this.pending[contextId] ?? null;
        if (wanted) delete this.pending[contextId];
        return wanted;
    }
}

export const eventFocus = new Focus<EventRequest>();
export const logFocus = new Focus<LogLine>();

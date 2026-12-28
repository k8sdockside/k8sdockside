// The log overview, without the drawing: which lines are shown, how they are
// counted against time and by source, and in what order they are listed.

import type * as kube from '../../../bindings/github.com/k8sdockside/k8sdockside/internal/kube/models.js';

/** A line's severity; empty when the line does not say. */
export type Level = 'error' | 'warn' | 'info' | 'debug' | '';

export const LEVELS: { level: Level; label: string; one: string }[] = [
    { level: 'error', label: 'Errors', one: 'Error' },
    { level: 'warn', label: 'Warnings', one: 'Warning' },
    { level: 'info', label: 'Info', one: 'Info' },
    { level: 'debug', label: 'Debug', one: 'Debug' },
    { level: '', label: 'No level', one: '–' },
];

export interface Entry {
    /** Its place in the overview, which is its identity while it is shown. */
    id: number;
    at: string;
    /** `at` as a number, so sorting and counting do not parse it each time. */
    time: number;
    namespace: string;
    pod: string;
    container: string;
    level: Level;
    text: string;
}

export type Overview = Omit<kube.LogOverview, 'entries' | 'failed'> & { entries: Entry[]; failed: kube.LogFailure[] };

export function adoptOverview(raw: kube.LogOverview): Overview {
    return {
        ...raw,
        entries: (raw.entries ?? []).map((e, id) => ({ ...e, id, time: new Date(e.at).getTime(), level: e.level as Level })),
        failed: raw.failed ?? [],
    };
}

/** What a source is known by: one container of one pod. */
export function sourceOf(e: { namespace: string; pod: string; container: string }): string {
    return `${e.namespace}/${e.pod}/${e.container}`;
}

export interface Filter {
    query: string;
    regex: boolean;
    /** The levels hidden, rather than shown, so nothing is hidden to begin with. */
    hidden: Level[];
    source: string | null;
    /** A stretch of time picked from the chart, from inclusive and to exclusive. */
    span: { from: number; to: number } | null;
}

export type Matcher = (e: Entry) => boolean;

/**
 * Turns what was typed into a test for a line, or the reason it cannot be one.
 * Namespace, pod and container are searched as well as the text, so that typing
 * a name finds what it logged.
 */
export function matcher(query: string, regex: boolean): { match: Matcher; error: string } {
    const wanted = query.trim();
    if (!wanted) return { match: () => true, error: '' };
    if (regex) {
        try {
            const re = new RegExp(wanted, 'i');
            return { match: (e) => re.test(e.text) || re.test(sourceOf(e)), error: '' };
        } catch (err) {
            return { match: () => true, error: err instanceof Error ? err.message : String(err) };
        }
    }
    const needle = wanted.toLowerCase();
    return { match: (e) => e.text.toLowerCase().includes(needle) || sourceOf(e).toLowerCase().includes(needle), error: '' };
}

/** Which of the filters to leave out: a control counts what choosing it would show. */
type Part = 'level' | 'source' | 'span';

export function filterEntries(entries: Entry[], filter: Filter, match: Matcher, except?: Part): Entry[] {
    const { source, span, hidden } = filter;
    return entries.filter(
        (e) =>
            (except === 'level' || !hidden.includes(e.level)) &&
            (except === 'source' || source === null || sourceOf(e) === source) &&
            (except === 'span' || span === null || (e.time >= span.from && e.time < span.to)) &&
            match(e),
    );
}

export function countLevels(entries: Entry[]): Record<Level, number> {
    const counts: Record<Level, number> = { error: 0, warn: 0, info: 0, debug: 0, '': 0 };
    for (const e of entries) counts[e.level]++;
    return counts;
}

/** The room right of the chart's axis, which anything lined up with it leaves too. */
export const CHART_RIGHT = 12;

export interface Bucket {
    from: number;
    to: number;
    error: number;
    warn: number;
    other: number;
    total: number;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const STEPS = [5 * SECOND, 10 * SECOND, 15 * SECOND, 30 * SECOND, MINUTE, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE, 15 * MINUTE, 30 * MINUTE, 60 * MINUTE];

/** Counts lines against time, in at most `most` bars of a round length each. */
export function bucketise(entries: Pick<Entry, 'time' | 'level'>[], from: number, to: number, most = 60): Bucket[] {
    const step = STEPS.find((s) => (to - from) / s <= most) ?? STEPS[STEPS.length - 1];
    const start = Math.floor(from / step) * step;
    const out: Bucket[] = [];
    for (let t = start; t <= to; t += step) out.push({ from: t, to: t + step, error: 0, warn: 0, other: 0, total: 0 });
    for (const e of entries) {
        // The cluster's clock and this one's differ a little, and a line from
        // just past the edge still belongs in the picture.
        const bucket = out[Math.min(out.length - 1, Math.max(0, Math.floor((e.time - start) / step)))];
        if (!bucket) continue;
        bucket[e.level === 'error' || e.level === 'warn' ? e.level : 'other']++;
        bucket.total++;
    }
    return out;
}

export interface Source {
    key: string;
    namespace: string;
    pod: string;
    container: string;
    total: number;
    error: number;
    warn: number;
}

export type SourceOrder = 'errors' | 'lines' | 'name';

export function countSources(entries: Entry[], order: SourceOrder): Source[] {
    const by = new Map<string, Source>();
    for (const e of entries) {
        const key = sourceOf(e);
        let s = by.get(key);
        if (!s) {
            s = { key, namespace: e.namespace, pod: e.pod, container: e.container, total: 0, error: 0, warn: 0 };
            by.set(key, s);
        }
        s.total++;
        if (e.level === 'error') s.error++;
        if (e.level === 'warn') s.warn++;
    }
    return [...by.values()].sort(
        (a, b) =>
            (order === 'errors' ? b.error - a.error || b.warn - a.warn : 0) ||
            (order !== 'name' ? b.total - a.total : 0) ||
            a.key.localeCompare(b.key),
    );
}

export type SortBy = 'time' | 'level' | 'source';
export interface Sort {
    by: SortBy;
    descending: boolean;
}

const RANK: Record<Level, number> = { error: 4, warn: 3, info: 2, debug: 1, '': 0 };

/** Lines that tie are listed newest first, whichever way the column runs. */
export function sortEntries(entries: Entry[], sort: Sort): Entry[] {
    const way = sort.descending ? -1 : 1;
    const newest = (a: Entry, b: Entry) => b.time - a.time || b.id - a.id;
    return [...entries].sort((a, b) => {
        if (sort.by === 'level') return way * (RANK[a.level] - RANK[b.level]) || newest(a, b);
        if (sort.by === 'source') return way * sourceOf(a).localeCompare(sourceOf(b)) || newest(a, b);
        return way * (a.time - b.time || a.id - b.id);
    });
}

/** A round number at or above n, for the top of the chart's axis. */
export function niceTop(n: number): number {
    if (n <= 4) return 4;
    const power = 10 ** Math.floor(Math.log10(n));
    return [1, 2, 4, 5, 10].map((m) => m * power).find((v) => v >= n) ?? n;
}

/** What a line says, for a list: a JSON line's message rather than its braces. */
export function headline(text: string): string {
    if (!text.startsWith('{')) return text;
    try {
        const fields = JSON.parse(text) as Record<string, unknown>;
        const said = fields.msg ?? fields.message;
        if (typeof said !== 'string' || !said) return text;
        const cause = fields.error ?? fields.err;
        return typeof cause === 'string' && cause ? `${said}: ${cause}` : said;
    } catch {
        return text;
    }
}

/** The whole line, laid out over several when it is JSON. */
export function pretty(text: string): string {
    const at = text.indexOf('{');
    if (at < 0 || !text.trimEnd().endsWith('}')) return text;
    try {
        return text.slice(0, at) + JSON.stringify(JSON.parse(text.slice(at)), null, 2);
    } catch {
        return text;
    }
}

/**
 * A message with what varies taken out of it, so that the same message about
 * two orders, two addresses or two moments is one message.
 */
export function shapeOf(text: string): string {
    return headline(text)
        .slice(0, 400)
        .replace(/^[IWEF]\d{4} [\d:.]+\s+\d+ (\S+?):\d+\]/, '$1:')
        .replace(/\b\d{4}[-/]\d\d[-/]\d\d[T ]\d\d:\d\d:\d\d(?:[.,]\d+)?(?:Z|[+-]\d\d:?\d\d)?/g, '‹time›')
        .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '‹id›')
        .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '‹ip›')
        .replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{8,}\b/gi, '‹id›')
        .replace(/\d+(?:\.\d+)?/g, '‹n›')
        .trim();
}

export interface Message {
    key: string;
    shape: string;
    level: Level;
    count: number;
    first: number;
    last: number;
    /** The latest line of this shape, whole. */
    latest: Entry;
    /** The containers that wrote it, by how often. */
    sources: Source[];
    /** How many came in each stretch of the window, for the small chart. */
    trend: number[];
}

export type MessageOrder = 'severity' | 'count' | 'newest';

/** Gathers lines into the messages they are instances of. */
export function gatherMessages(entries: Entry[], from: number, to: number, order: MessageOrder, bars = 24): Message[] {
    const by = new Map<string, Entry[]>();
    for (const e of entries) {
        const key = `${e.level}|${shapeOf(e.text)}`;
        const seen = by.get(key);
        if (seen) seen.push(e);
        else by.set(key, [e]);
    }
    const out = [...by].map(([key, lines]): Message => {
        const trend = Array<number>(bars).fill(0);
        for (const e of lines) {
            const at = Math.floor(((e.time - from) / Math.max(1, to - from)) * bars);
            trend[Math.min(bars - 1, Math.max(0, at))]++;
        }
        const latest = lines.reduce((a, b) => (b.time >= a.time ? b : a));
        return {
            key,
            shape: key.slice(key.indexOf('|') + 1),
            level: latest.level,
            count: lines.length,
            first: lines.reduce((t, e) => Math.min(t, e.time), Infinity),
            last: latest.time,
            latest,
            sources: countSources(lines, 'lines'),
            trend,
        };
    });
    return out.sort(
        (a, b) =>
            (order === 'severity' ? RANK[b.level] - RANK[a.level] : 0) ||
            (order === 'newest' ? b.first - a.first : 0) ||
            b.count - a.count ||
            a.shape.localeCompare(b.shape),
    );
}

/** What a container's end usually means, in words, or nothing when it is not known. */
export function explainExit(reason: string, code: number): string {
    if (reason === 'OOMKilled') return 'It used more memory than its limit allows. Raise the limit, or find what is using it.';
    if (reason === 'ContainerCannotRun' || reason === 'StartError') return 'It could not be started at all: check its command, mounts and image.';
    switch (code) {
        case 0:
            return 'It finished without an error and was started again.';
        case 126:
            return 'Its command was found but could not be run: check its permissions.';
        case 127:
            return 'Its command was not found in the image.';
        case 134:
            return 'It aborted itself (SIGABRT).';
        case 137:
            return 'It was killed (SIGKILL): out of memory on the node, a failed liveness probe, or too slow to stop.';
        case 139:
            return 'It crashed on a memory fault (SIGSEGV).';
        case 143:
            return 'It was asked to stop (SIGTERM), often by a failed liveness probe or a node shutting down.';
    }
    return 'The program ended itself with an error; its last lines usually say why.';
}

/** Whether an event has what was searched for in anything it says. */
export function eventMatches(e: kube.TimelineEvent, query: string): boolean {
    const wanted = query.trim().toLowerCase();
    return `${e.reason} ${e.objectNamespace}/${e.object} ${e.message}`.toLowerCase().includes(wanted);
}

/** One thing that happened: a line that was logged, or an event. */
export interface Moment {
    key: string;
    time: number;
    entry?: Entry;
    event?: kube.TimelineEvent;
}

/**
 * Lines and events in the order they happened. An event that repeated stands
 * where it last happened, and belongs to a stretch of time it was going on in.
 */
export function mergeMoments(
    entries: Entry[],
    events: kube.TimelineEvent[],
    span: { from: number; to: number } | null,
    newest: boolean,
): Moment[] {
    const out: Moment[] = [];
    for (const entry of entries) {
        if (span && (entry.time < span.from || entry.time >= span.to)) continue;
        out.push({ key: `log ${entry.id}`, time: entry.time, entry });
    }
    for (const event of events) {
        const time = new Date(event.at).getTime();
        if (span && (time < span.from || new Date(event.first).getTime() >= span.to)) continue;
        out.push({ key: `event ${event.namespace}/${event.name}`, time, event });
    }
    // At the same moment the event is the earlier: it is stamped to the second.
    const way = newest ? -1 : 1;
    return out.sort((a, b) => way * (a.time - b.time || Number(!!b.event) - Number(!!a.event) || (a.entry?.id ?? 0) - (b.entry?.id ?? 0)));
}

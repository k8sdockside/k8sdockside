import { describe, expect, test } from 'vitest';
import {
    bucketise,
    countSources,
    explainExit,
    filterEntries,
    gatherMessages,
    headline,
    matcher,
    mergeMoments,
    niceTop,
    pretty,
    shapeOf,
    sortEntries,
    sourceOf,
    type Entry,
    type Filter,
    type Level,
} from './model';

const START = Date.UTC(2026, 0, 1, 10, 0, 0);

function entry(id: number, level: Level, text: string, pod = 'web', seconds = id): Entry {
    const time = START + seconds * 1000;
    return { id, time, at: new Date(time).toISOString(), namespace: 'shop', pod, container: 'app', level, text };
}

const ENTRIES = [
    entry(0, 'info', 'started'),
    entry(1, 'error', 'payment declined', 'pay'),
    entry(2, 'warn', 'slow query'),
    entry(3, 'info', 'GET /cart'),
];
const NONE: Filter = { query: '', regex: false, hidden: [], source: null, span: null };
const ids = (entries: Entry[]) => entries.map((e) => e.id);

describe('searching', () => {
    const find = (query: string, regex = false) => ids(ENTRIES.filter(matcher(query, regex).match));

    test('looks in the text and in where it came from, whatever the case', () => {
        expect(find('SLOW')).toEqual([2]);
        expect(find('shop/pay')).toEqual([1]);
        expect(find('  ')).toEqual([0, 1, 2, 3]);
    });

    test('takes a regular expression when asked, and says when it is not one', () => {
        expect(find('^(started|slow)', true)).toEqual([0, 2]);
        expect(find('^(started|slow)')).toEqual([]);
        expect(matcher('(', true).error).not.toBe('');
    });
});

test('filters combine, and a control can be left out of its own count', () => {
    const filter: Filter = { ...NONE, hidden: ['info'], source: sourceOf(ENTRIES[1]) };
    const every = () => true;
    expect(ids(filterEntries(ENTRIES, filter, every))).toEqual([1]);
    expect(ids(filterEntries(ENTRIES, filter, every, 'source'))).toEqual([1, 2]);
    expect(ids(filterEntries(ENTRIES, { ...NONE, span: { from: START + 1000, to: START + 3000 } }, every))).toEqual([1, 2]);
});

test('every line lands in one bar, even one from just past the edge', () => {
    const buckets = bucketise([...ENTRIES, entry(4, 'error', 'late', 'web', 400)], START, START + 5 * 60_000);
    expect(buckets.length).toBeLessThanOrEqual(62);
    expect(buckets.reduce((n, b) => n + b.total, 0)).toBe(5);
    expect(buckets[0]).toMatchObject({ error: 1, warn: 1, other: 2, total: 4 });
    expect(buckets[buckets.length - 1].error).toBe(1);
});

test('sources are ordered by what complains, or by what talks', () => {
    expect(countSources(ENTRIES, 'errors').map((s) => s.pod)).toEqual(['pay', 'web']);
    expect(countSources(ENTRIES, 'lines').map((s) => s.pod)).toEqual(['web', 'pay']);
});

test('lines sort by time, level and source', () => {
    expect(ids(sortEntries(ENTRIES, { by: 'time', descending: true }))).toEqual([3, 2, 1, 0]);
    expect(ids(sortEntries(ENTRIES, { by: 'level', descending: true }))).toEqual([1, 2, 3, 0]);
    expect(ids(sortEntries(ENTRIES, { by: 'source', descending: false }))).toEqual([1, 3, 2, 0]);
});

test('JSON is laid out, and anything else left as it was', () => {
    expect(pretty('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(pretty('func() { return }')).toBe('func() { return }');
});

test('a JSON line is listed by its message', () => {
    expect(headline('{"level":"error","msg":"sync failed","error":"timed out"}')).toBe('sync failed: timed out');
    expect(headline('{"a":1}')).toBe('{"a":1}');
    expect(headline('{broken')).toBe('{broken');
    expect(headline('plain')).toBe('plain');
});

test('the axis ends on a round number', () => {
    expect([0, 3, 7, 12, 101, 950].map(niceTop)).toEqual([4, 4, 10, 20, 200, 1000]);
});

describe('recurring messages', () => {
    test('what varies is left out of a message', () => {
        for (const [a, b] of [
            ['order 17 took 3.5s', 'order 204 took 12s'],
            ['dial 10.0.0.1:443 refused', 'dial 10.2.3.4:8443 refused'],
            ['2026-01-01T10:00:00Z tick', '2026-02-03 11:12:13,456 tick'],
            ['E0102 15:04:05.678901       1 a.go:12] no', 'E0203 16:04:05.000001       7 a.go:12] no'],
            ['trace 4bf92f3577b34da6a3ce929d0e0e4736 lost', 'trace 00f067aa0ba902b7 lost'],
        ]) {
            expect(shapeOf(a)).toBe(shapeOf(b));
        }
        expect(shapeOf('connection refused')).not.toBe(shapeOf('connection reset'));
        // Words made of the letters a to f are words.
        expect(shapeOf('effaced facade')).toBe('effaced facade');
    });

    test('are gathered with how often, since when and by whom', () => {
        const lines = [
            entry(0, 'info', 'tick 1'),
            entry(1, 'error', 'order 7 failed', 'pay'),
            entry(2, 'info', 'tick 2'),
            entry(3, 'error', 'order 9 failed', 'web'),
            entry(4, 'info', 'tick 3'),
        ];
        const [worst, tick] = gatherMessages(lines, START, START + 10_000, 'severity', 10);
        expect(worst).toMatchObject({ shape: 'order ‹n› failed', level: 'error', count: 2, first: START + 1000, last: START + 3000 });
        expect(worst.sources.map((s) => s.pod)).toEqual(['pay', 'web']);
        expect(worst.latest.text).toBe('order 9 failed');
        expect(tick.trend).toEqual([1, 0, 1, 0, 1, 0, 0, 0, 0, 0]);
        expect(gatherMessages(lines, START, START + 10_000, 'count')[0].shape).toBe('tick ‹n›');
    });
});

test('an exit is put in words', () => {
    expect(explainExit('OOMKilled', 137)).toContain('memory');
    expect(explainExit('Error', 143)).toContain('SIGTERM');
    expect(explainExit('Error', 1)).toContain('last lines');
});

test('an event that was going on during a stretch belongs to it', () => {
    const at = (s: number) => new Date(START + s * 1000).toISOString();
    const event = { at: at(100), first: at(0), type: 'Warning', reason: 'BackOff', object: 'Pod/web', objectNamespace: 'shop', message: '', count: 9, namespace: 'shop', name: 'x' };
    const during = { from: START + 50_000, to: START + 60_000 };
    expect(mergeMoments(ENTRIES, [event], during, true).map((m) => m.key)).toEqual(['event shop/x']);
    expect(mergeMoments(ENTRIES, [event], { from: START + 200_000, to: START + 300_000 }, true)).toEqual([]);
});

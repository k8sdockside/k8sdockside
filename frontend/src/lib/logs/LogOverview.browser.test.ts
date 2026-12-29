import { beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { LOG_OVERVIEW } from '../catalogue';
import { fields } from '../state/fields';

const Overview = vi.hoisted(() => vi.fn());
vi.mock('../../../bindings/github.com/k8sdockside/k8sdockside/internal/services', async (importOriginal) => {
    const actual = await importOriginal<Record<string, object>>();
    return {
        ...actual,
        LogService: { ...actual.LogService, Overview },
        ResourceService: { ...actual.ResourceService, Namespaces: vi.fn().mockResolvedValue(['shop', 'kube-system']) },
    };
});

const { pageState } = await import('./pagestate');
const { default: LogOverview } = await import('./LogOverview.svelte');
const { logFocus } = await import('../state/eventfocus.svelte');
const { detail } = await import('../state/detail.svelte');

const NOW = Date.UTC(2026, 0, 1, 10, 15, 0);
const line = (secondsAgo: number, pod: string, level: string, text: string, namespace = 'shop') => ({
    at: new Date(NOW - secondsAgo * 1000).toISOString(),
    namespace,
    pod,
    container: 'app',
    level,
    text,
});
const reading = (entries: unknown[], over = {}) => ({
    from: new Date(NOW - 15 * 60_000).toISOString(),
    to: new Date(NOW).toISOString(),
    entries,
    containers: 3,
    skipped: 0,
    partial: 0,
    truncated: false,
    failed: [],
    ...over,
});

const LINES = [
    line(800, 'web-1', 'info', 'GET /cart 200'),
    line(400, 'pay-1', 'error', '{"level":"error","msg":"card declined"}'),
    line(100, 'web-1', 'warn', 'slow query'),
    line(50, 'web-1', 'info', 'GET /home 200'),
];

/** How the JSON line is listed. */
const DECLINED = 'card declined';

/** A context of its own per test, since the last reading is kept for each. */
let n = 0;
const open = () => render(LogOverview, { contextId: `/cfg::ctx-${n++}` });
const messages = () => [...document.querySelectorAll('.entry .text')].map((el) => el.textContent?.trim());

beforeEach(() => {
    fields.forgetAll();
    pageState.forgetAll();
    Overview.mockReset().mockResolvedValue(reading(LINES));
});

test('shows the newest lines first, counted by level', async () => {
    open();
    await expect.poll(messages).toEqual(['GET /home 200', 'slow query', DECLINED, 'GET /cart 200']);
    await expect.element(page.getByRole('button', { name: 'Errors 1' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Info 2' })).toBeVisible();
});

test('levels, search and containers each narrow the lines', async () => {
    open();
    await page.getByRole('button', { name: 'Info 2' }).click();
    await expect.poll(messages).toEqual(['slow query', DECLINED]);

    await page.getByRole('button', { name: 'Clear filters' }).click();
    await page.getByRole('textbox', { name: 'Search' }).fill('get /');
    await expect.poll(messages).toEqual(['GET /home 200', 'GET /cart 200']);

    await page.getByRole('button', { name: 'Clear filters' }).click();
    await page.getByRole('button', { name: /^pay-1/ }).click();
    await expect.poll(messages).toEqual([DECLINED]);
});

test('double-clicking a level shows it alone', async () => {
    open();
    await page.getByRole('button', { name: 'Errors 1' }).dblClick();
    await expect.poll(messages).toEqual([DECLINED]);
});

test('a bar in the chart narrows the lines to its stretch of time', async () => {
    open();
    await page.getByRole('button', { name: /1 errors, 0 warnings, 0 other/ }).click();
    await expect.poll(messages).toEqual([DECLINED]);
});

test('a heading sorts, and again turns it round', async () => {
    open();
    await page.getByRole('button', { name: 'Time', exact: true }).click();
    await expect.poll(() => messages()[0]).toBe('GET /cart 200');
    await page.getByRole('button', { name: 'Level', exact: true }).click();
    await expect.poll(() => messages()[0]).toBe(DECLINED);
});

test('a line opens to its whole text, with JSON laid out', async () => {
    open();
    await page.getByRole('button', { name: /card declined/ }).click();
    await expect.poll(() => document.querySelector('.more pre')?.textContent).toContain('\n  "msg": "card declined"');
    await expect.element(page.getByRole('button', { name: 'Follow this pod' })).toBeVisible();
});

test('says what the reading left out', async () => {
    Overview.mockResolvedValue(
        reading(LINES, {
            skipped: 40,
            partial: 1,
            failed: [{ namespace: 'shop', pod: 'shut', container: 'app', error: 'forbidden' }],
        }),
    );
    open();
    await expect.element(page.getByText('40 more containers were not read')).toBeVisible();
    await expect.element(page.getByText('1 container logged more than is read')).toBeVisible();
    await expect.element(page.getByText('1 container could not be read')).toBeVisible();
});

test('another window reads again', async () => {
    open();
    await expect.poll(messages).toHaveLength(4);
    await page.getByRole('button', { name: '1h' }).click();
    await expect.poll(() => Overview.mock.lastCall?.[2]).toBe(60);
});

test('a cluster that cannot be read says so', async () => {
    Overview.mockRejectedValue(new Error('connection refused'));
    open();
    await expect.element(page.getByText('connection refused')).toBeVisible();
});

const opened = () => document.querySelector('.entry.open .text')?.textContent?.trim();

test('a line opened from elsewhere is shown whatever was hiding it, and the filters are a click away', async () => {
    const contextId = `/cfg::ctx-${n++}`;
    pageState.keep(contextId, LOG_OVERVIEW, { query: 'nothing like it', hidden: ['error'], namespaces: ['kube-system'], minutes: 5 });
    logFocus.request(contextId, LINES[1]!);
    render(LogOverview, { contextId });

    await expect.poll(opened).toBe(DECLINED);
    expect(Overview).toHaveBeenCalledTimes(1);
    expect(Overview.mock.lastCall?.[1]).toEqual([]);
    expect(pageState.recall(contextId, LOG_OVERVIEW, 'query', '')).toBe('nothing like it');

    await page.getByRole('button', { name: 'Pod details' }).click();
    expect(detail.target).toEqual({ contextId, kind: 'pods', namespace: 'shop', name: 'pay-1' });

    await page.getByRole('button', { name: 'Back to my filters' }).click();
    await expect.poll(() => Overview.mock.lastCall?.slice(1)).toEqual([['kube-system'], 5]);
    await expect.element(page.getByRole('textbox', { name: 'Search' })).toHaveValue('nothing like it');
});

test('a line already read opens without reading again, while the page is up', async () => {
    const contextId = `/cfg::ctx-${n++}`;
    render(LogOverview, { contextId });
    await expect.poll(messages).toHaveLength(4);
    logFocus.request(contextId, LINES[2]!);
    await expect.poll(opened).toBe('slow query');
    expect(Overview).toHaveBeenCalledTimes(1);
});

test('a line that is no longer read is shown all the same', async () => {
    const contextId = `/cfg::ctx-${n++}`;
    logFocus.request(contextId, line(10, 'busy-1', 'info', 'long gone'));
    render(LogOverview, { contextId });
    await expect.element(page.getByText('is not among the ones read here')).toBeVisible();
    await expect.element(page.getByText('long gone')).toBeVisible();
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await expect.poll(() => page.getByText('long gone').elements()).toHaveLength(0);
});

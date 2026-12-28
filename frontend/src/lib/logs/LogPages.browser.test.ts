import { beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { LOG_MESSAGES, LOG_TIMELINE } from '../catalogue';
import { fields } from '../state/fields';

const calls = vi.hoisted(() => ({ Overview: vi.fn(), Crashes: vi.fn(), CrashLog: vi.fn(), EventTimeline: vi.fn() }));
vi.mock('../../../bindings/github.com/k8sdockside/k8sdockside/internal/services', async (importOriginal) => {
    const actual = await importOriginal<Record<string, object>>();
    return {
        ...actual,
        LogService: { ...actual.LogService, ...calls },
        ResourceService: { ...actual.ResourceService, Namespaces: vi.fn().mockResolvedValue(['shop']), EventTimeline: calls.EventTimeline },
    };
});

const { default: LogMessages } = await import('./LogMessages.svelte');
const { default: LogCrashes } = await import('./LogCrashes.svelte');
const { default: LogTimeline } = await import('./LogTimeline.svelte');
const { default: LogOverview } = await import('./LogOverview.svelte');

const { pageState } = await import('./pagestate');
const { readerFor } = await import('./reader.svelte');

const NOW = Date.UTC(2026, 0, 1, 10, 15, 0);
const line = (secondsAgo: number, pod: string, level: string, text: string) => ({
    at: new Date(NOW - secondsAgo * 1000).toISOString(),
    namespace: 'shop',
    pod,
    container: 'app',
    level,
    text,
});
const crash = (pod: string, over = {}) => ({
    namespace: 'shop',
    pod,
    container: 'app',
    restarts: 1,
    reason: 'Error',
    exitCode: 1,
    message: '',
    at: new Date(NOW).toISOString(),
    state: 'Running',
    previous: true,
    ...over,
});

const event = (secondsAgo: number, reason: string, object: string, over = {}) => ({
    at: new Date(NOW - secondsAgo * 1000).toISOString(),
    first: new Date(NOW - secondsAgo * 1000).toISOString(),
    type: 'Warning',
    reason,
    object,
    objectNamespace: 'shop',
    message: `${reason} happened`,
    count: 1,
    namespace: 'shop',
    name: `${object}.${reason}`,
    ...over,
});
const KILLED = event(15, 'Killing', 'Pod/pay', { type: 'Normal' });
const NODE = event(25, 'NodeNotReady', 'Node/worker-1', { objectNamespace: '', namespace: 'default' });
const ELSEWHERE = event(5, 'Pulled', 'Pod/other', { objectNamespace: 'default', namespace: 'default' });
const timeline = (events: unknown[]) => ({ from: '', to: '', events, truncated: false, error: '' });

let n = 0;
const context = () => `/cfg::pages-${n++}`;

beforeEach(() => {
    fields.forgetAll();
    pageState.forgetAll();
    calls.Overview.mockReset().mockResolvedValue({
        from: new Date(NOW - 900_000).toISOString(),
        to: new Date(NOW).toISOString(),
        entries: [line(30, 'web', 'info', 'tick 1'), line(20, 'pay', 'error', 'order 7 failed'), line(10, 'pay', 'error', 'order 9 failed')],
        containers: 2,
        skipped: 0,
        partial: 0,
        truncated: false,
        failed: [],
    });
    calls.Crashes.mockReset().mockResolvedValue([
        crash('web', { restarts: 2 }),
        crash('pay', { restarts: 9, reason: 'OOMKilled', exitCode: 137, state: 'CrashLoopBackOff' }),
    ]);
    calls.EventTimeline.mockReset().mockImplementation(async (_c: string, namespace: string) => timeline(namespace === 'shop' ? [KILLED] : [KILLED, NODE, ELSEWHERE]));
    calls.CrashLog.mockReset().mockResolvedValue([line(5, 'pay', 'error', 'last words')]);
});

const shapes = () => [...document.querySelectorAll('.shape')].map((el) => el.textContent);
const pods = () => [...document.querySelectorAll('.row .pod')].map((el) => el.textContent);

test('the same message with other numbers is one row, the worst first', async () => {
    render(LogMessages, { contextId: context() });
    await expect.poll(shapes).toEqual(['order ‹n› failed', 'tick ‹n›']);
    await expect.element(page.getByText('2×')).toBeVisible();

    await page.getByRole('button', { name: /order .* failed/ }).click();
    await expect.poll(() => document.querySelector('.more pre')?.textContent).toBe('order 9 failed');
});

test('the overview and the messages are of one reading', async () => {
    const contextId = context();
    const first = await render(LogOverview, { contextId });
    await expect.poll(() => document.querySelectorAll('.entry').length).toBe(3);
    await first.unmount();

    render(LogMessages, { contextId });
    await expect.poll(shapes).toHaveLength(2);
    expect(calls.Overview).toHaveBeenCalledOnce();
});

test('a crash opens onto the lines it ended with', async () => {
    const contextId = context();
    render(LogCrashes, { contextId });
    await expect.element(page.getByText('It used more memory than its limit allows')).toBeVisible();

    await page.getByRole('button', { name: /OOMKilled/ }).click();
    await expect.element(page.getByText('last words')).toBeVisible();
    expect(calls.CrashLog).toHaveBeenCalledWith(contextId, 'shop', 'pay', 'app', true);
});

test('crashes are searched and sorted', async () => {
    render(LogCrashes, { contextId: context() });
    await expect.poll(pods).toEqual(['web', 'pay']);
    await page.getByLabelText('Order crashes by').selectOptions('restarts');
    await expect.poll(pods).toEqual(['pay', 'web']);
    await page.getByRole('textbox', { name: 'Search' }).fill('oom');
    await expect.poll(pods).toEqual(['pay']);
});

test('says when nothing has crashed, and when a log is gone', async () => {
    calls.CrashLog.mockRejectedValue(new Error('previous terminated container not found'));
    const view = await render(LogCrashes, { contextId: context() });
    await page.getByRole('button', { name: /OOMKilled/ }).click();
    await expect.element(page.getByText('the node may have dropped it already')).toBeVisible();
    await view.unmount();

    calls.Crashes.mockResolvedValue([]);
    render(LogCrashes, { contextId: context() });
    await expect.element(page.getByText('No container has gone down')).toBeVisible();
});

/** The timeline's list, as the time each row says and whether it is an event. */
const moments = () => [...document.querySelectorAll('.timeline .list .row')].map((el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '');

test('events and problem lines are listed in the order they happened', async () => {
    render(LogTimeline, { contextId: context() });
    // The info line is left out until asked for.
    await expect.poll(() => moments().length).toBe(5);
    expect(moments().map((m) => /Pulled|failed|Killing|NodeNotReady/.exec(m)?.[0])).toEqual(['Pulled', 'failed', 'Killing', 'failed', 'NodeNotReady']);

    await page.getByLabelText('Order the list by').selectOptions('Oldest first');
    await expect.poll(() => moments()[0]).toContain('NodeNotReady');
    await page.getByRole('textbox', { name: 'Search' }).fill('worker-1');
    await expect.poll(moments).toHaveLength(1);
});

test('choosing a namespace keeps the nodes, and nothing else of default', async () => {
    const contextId = context();
    readerFor(contextId, LOG_TIMELINE).namespaces = ['shop'];
    render(LogTimeline, { contextId });
    await expect.poll(() => moments().length).toBe(4);
    expect(moments().some((m) => m.includes('NodeNotReady'))).toBe(true);
    expect(moments().some((m) => m.includes('Pulled'))).toBe(false);
});

test('the logs are still shown when the events may not be read', async () => {
    calls.EventTimeline.mockRejectedValue(new Error('events is forbidden'));
    render(LogTimeline, { contextId: context() });
    await expect.element(page.getByText('The events could not be read: events is forbidden')).toBeVisible();
    await expect.poll(moments).toHaveLength(2);
});

test('each page has its own time window and namespaces, saved for the cluster', async () => {
    const contextId = context();
    const first = await render(LogMessages, { contextId });
    await expect.poll(shapes).toHaveLength(2);
    await page.getByRole('button', { name: '1h', exact: true }).click();
    await expect.poll(() => calls.Overview.mock.calls.at(-1)).toEqual([contextId, [], 60]);
    expect(pageState.recall(contextId, LOG_MESSAGES, 'minutes', 0)).toBe(60);
    await first.unmount();

    render(LogOverview, { contextId });
    await expect.element(page.getByRole('button', { name: '15m' })).toHaveAttribute('aria-pressed', 'true');
});

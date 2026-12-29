import { beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { fields } from '../state/fields';

const Latest = vi.hoisted(() => vi.fn());
vi.mock('../../../bindings/github.com/k8sdockside/k8sdockside/internal/services', async (importOriginal) => {
    const actual = await importOriginal<Record<string, object>>();
    return {
        ...actual,
        LogService: { ...actual.LogService, Latest },
        SettingsService: { ...actual.SettingsService, SetPanes: vi.fn().mockResolvedValue({}) },
    };
});

const { default: RecentLogs } = await import('./RecentLogs.svelte');
const { workspace } = await import('../state/workspace.svelte');
const { logFocus } = await import('../state/eventfocus.svelte');
const { LOG_OVERVIEW } = await import('../catalogue');

const PROD = '/cfg::prod';
const line = (second: number, pod: string, level: string, text: string) => ({
    at: new Date(Date.UTC(2026, 0, 1, 10, 0, second)).toISOString(),
    namespace: 'shop',
    pod,
    container: 'app',
    level,
    text,
});
const reading = (entries: unknown[], over = {}) => ({
    from: '', to: '', entries, containers: 2, skipped: 0, partial: 0, truncated: false, failed: [], ...over,
});
const messages = () => [...document.querySelectorAll('tr[data-row] td:last-child')].map((el) => el.textContent?.trim());

beforeEach(() => {
    fields.forgetAll();
    workspace.closeAllTabs();
    Latest.mockReset().mockResolvedValue(
        reading([line(1, 'web-1', 'info', 'GET / 200'), line(2, 'pay-1', 'error', '{"level":"error","msg":"card declined"}')]),
    );
});

test('lists the newest line first, and JSON by its message', async () => {
    render(RecentLogs, { contextId: PROD });
    await expect.poll(messages).toEqual(['card declined', 'GET / 200']);
    expect(document.querySelector('tr[data-row] td.error')?.textContent?.trim()).toBe('Error');
});

test('a row opens its line in the log overview, and the heading the overview itself', async () => {
    render(RecentLogs, { contextId: PROD });
    await page.getByText('card declined').click();
    expect(workspace.tabs.map((t) => t.kind)).toEqual([LOG_OVERVIEW]);
    expect(logFocus.take(PROD)).toMatchObject({ namespace: 'shop', pod: 'pay-1', container: 'app' });

    workspace.closeAllTabs();
    await page.getByRole('button', { name: 'Recent logs' }).click();
    expect(workspace.tabs.map((t) => t.kind)).toContain(LOG_OVERVIEW);
});

test('says what could not be read', async () => {
    Latest.mockResolvedValue(
        reading([], { skipped: 3, failed: [{ namespace: 'shop', pod: 'web-1', container: 'app', error: 'pods/log is forbidden' }] }),
    );
    render(RecentLogs, { contextId: PROD });
    await expect.element(page.getByText('3 more containers were not read')).toBeVisible();
    await expect.element(page.getByText('pods/log is forbidden')).toBeVisible();
});

test('a refresh reads again, and a failed one keeps the lines', async () => {
    const view = await render(RecentLogs, { contextId: PROD, refreshKey: 0 });
    await expect.poll(messages).toHaveLength(2);
    Latest.mockRejectedValue(new Error('i/o timeout'));
    await view.rerender({ contextId: PROD, refreshKey: 1 });
    await expect.element(page.getByText('i/o timeout')).toBeVisible();
    expect(messages()).toHaveLength(2);
});

/** Lines numbered by the second they were written in. */
const run = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => line(from + i, 'web-1', 'info', `line ${from + i}`));

test('shows 20 more at a time, holding still, and goes back to the latest', async () => {
    Latest.mockImplementation((_c: string, _l: string, deep: boolean) =>
        // Two more were written by the time the older ones are asked for.
        Promise.resolve(deep ? reading(run(1, 52)) : reading(run(31, 50))),
    );
    const view = await render(RecentLogs, { contextId: PROD, refreshKey: 0 });
    await expect.poll(messages).toHaveLength(20);

    await page.getByRole('button', { name: 'Show 20 more' }).click();
    await expect.poll(messages).toHaveLength(40);
    expect(messages()[0]).toBe('line 50');
    expect(messages()[39]).toBe('line 11');

    // A refresh of the dashboard does not move what is being read, and the
    // rest is here already.
    await view.rerender({ contextId: PROD, refreshKey: 1 });
    await page.getByRole('button', { name: 'Show 20 more' }).click();
    await expect.poll(messages).toHaveLength(50);
    expect(Latest).toHaveBeenCalledTimes(2);
    expect(page.getByRole('button', { name: 'Show 20 more' }).elements()).toHaveLength(0);

    await page.getByRole('button', { name: 'Latest', exact: true }).click();
    await expect.poll(messages).toHaveLength(20);
    expect(Latest).toHaveBeenLastCalledWith(PROD, '', false);
});

test('one level alone is asked of the cluster, and remembered for the tab', async () => {
    const view = await render(RecentLogs, { contextId: PROD });
    await expect.poll(messages).toHaveLength(2);
    Latest.mockResolvedValue(reading([line(2, 'pay-1', 'error', 'broke')]));
    await page.getByRole('button', { name: 'Errors' }).click();
    await expect.poll(messages).toEqual(['broke']);
    expect(Latest).toHaveBeenLastCalledWith(PROD, 'error', false);

    await view.unmount();
    render(RecentLogs, { contextId: PROD });
    await expect.element(page.getByRole('button', { name: 'Errors' })).toHaveAttribute('aria-pressed', 'true');
});

test('older lines that cannot be read leave the list as it was', async () => {
    Latest.mockResolvedValueOnce(reading(run(1, 20))).mockRejectedValue(new Error('i/o timeout'));
    render(RecentLogs, { contextId: PROD });
    await page.getByRole('button', { name: 'Show 20 more' }).click();
    await expect.element(page.getByText('i/o timeout')).toBeVisible();
    expect(messages()).toHaveLength(20);
    await expect.element(page.getByRole('button', { name: 'Show 20 more' })).toBeEnabled();
});

test('choosing a level does not move the page, before or after the lines arrive', async () => {
    const lines = run(1, 19).concat([line(20, 'pay-1', 'error', 'broke')]);
    Latest.mockResolvedValue(reading(lines));
    // The section is the last thing on a page that scrolls, as on the dashboard.
    const scroller = document.createElement('div');
    scroller.style.cssText = 'height:300px;overflow:auto';
    const above = document.createElement('div');
    above.style.height = '600px';
    const target = document.createElement('div');
    scroller.append(above, target);
    document.body.append(scroller);
    render(RecentLogs, { target, props: { contextId: PROD } });
    await expect.poll(messages).toHaveLength(20);

    // Down to where the filter is still in view.
    scroller.scrollTop = 600;
    const before = scroller.scrollTop;
    expect(before).toBeGreaterThan(300);

    let arrive = (_: unknown) => {};
    Latest.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
    await page.getByRole('button', { name: 'Errors' }).click();
    // The error already here shows at once.
    await expect.poll(messages).toEqual(['broke']);
    expect(scroller.scrollTop).toBe(before);

    arrive(reading([line(5, 'pay-1', 'error', 'older'), line(20, 'pay-1', 'error', 'broke')]));
    await expect.poll(messages).toEqual(['broke', 'older']);
    expect(scroller.scrollTop).toBe(before);

    // None here yet is not none at all.
    Latest.mockReturnValue(new Promise(() => {}));
    await page.getByRole('button', { name: 'Debug' }).click();
    await expect.element(page.getByText('Reading…')).toBeVisible();
    expect(scroller.scrollTop).toBe(before);
    scroller.remove();
});

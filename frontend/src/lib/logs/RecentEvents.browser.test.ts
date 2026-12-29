import { beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { fields } from '../state/fields';

vi.mock('../../../bindings/github.com/k8sdockside/k8sdockside/internal/services', async (importOriginal) => ({
    ...(await importOriginal<Record<string, object>>()),
}));

const { default: RecentEvents } = await import('./RecentEvents.svelte');

const PROD = '/cfg::prod';
const cell = (text: string) => ({ text, tone: '', sort: '', pills: [] });
/** Newest first, as the backend sends them; every third one a warning. */
const table = (count: number, prefix = 'event') => ({
    kind: 'events',
    columns: ['Type', 'Message'],
    rows: Array.from({ length: count }, (_, i) => ({
        id: `${prefix}-${i}`,
        name: `${prefix}-${i}`,
        namespace: 'shop',
        cells: [cell(i % 3 === 0 ? 'Warning' : 'Normal'), cell(`${prefix} ${i}`)],
    })),
    namespaced: true,
    error: '',
});
const messages = () => [...document.querySelectorAll('tr[data-row] td:last-child')].map((el) => el.textContent?.trim());

beforeEach(() => fields.forgetAll());

test('shows 20 more at a time, holding still until the latest are asked for', async () => {
    const view = await render(RecentEvents, { contextId: PROD, table: table(50) });
    await expect.poll(messages).toHaveLength(20);
    await page.getByRole('button', { name: 'Show 20 more' }).click();
    await expect.poll(messages).toHaveLength(40);

    await view.rerender({ contextId: PROD, table: table(50, 'newer') });
    expect(messages()[0]).toBe('event 0');
    await page.getByRole('button', { name: 'Show 20 more' }).click();
    await expect.poll(messages).toHaveLength(50);

    await page.getByRole('button', { name: 'Latest', exact: true }).click();
    await expect.poll(messages).toHaveLength(20);
    expect(messages()[0]).toBe('newer 0');
});

test('warnings alone are picked from all of them, not from the ones shown', async () => {
    render(RecentEvents, { contextId: PROD, table: table(50) });
    await page.getByRole('button', { name: 'Warnings' }).click();
    await expect.poll(messages).toHaveLength(17);
    expect(messages()[16]).toBe('event 48');
    expect(page.getByRole('button', { name: 'Show 20 more' }).elements()).toHaveLength(0);
});

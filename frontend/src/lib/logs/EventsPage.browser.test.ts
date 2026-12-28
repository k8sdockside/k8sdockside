import { beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { detail } from '../state/detail.svelte';
import { eventFocus } from '../state/eventfocus.svelte';
import { fields } from '../state/fields';
import { views } from '../state/views';

const SetPageState = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const pushed = vi.hoisted(() => ({ send: (_table: unknown) => {}, setNamespaces: vi.fn() }));
vi.mock('../state/subscriptions', () => ({
    subscribe: vi.fn((_c: string, _k: string, _n: string[], onTable: (t: unknown) => void) => {
        pushed.send = onTable;
        return { setNamespaces: pushed.setNamespaces, close: vi.fn() };
    }),
}));
vi.mock('../../../bindings/github.com/k8sdockside/k8sdockside/internal/services', async (importOriginal) => {
    const actual = await importOriginal<Record<string, object>>();
    return {
        ...actual,
        ResourceService: { ...actual.ResourceService, Namespaces: vi.fn().mockResolvedValue(['shop']), Describe: vi.fn().mockResolvedValue('') },
        SettingsService: { ...actual.SettingsService, SetPanes: vi.fn().mockResolvedValue({}), SetPageState },
    };
});

const { default: EventsPage } = await import('./EventsPage.svelte');
const { workspace } = await import('../state/workspace.svelte');
const { pageState } = await import('./pagestate');
const { resourceTabId } = await import('../state/panes');

const PROD = '/cfg::prod';
const COLUMNS = ['Type', 'Namespace', 'Message', 'Reason', 'Involved Object', 'Count', 'First Seen', 'Last Seen'];
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function row(name: string, reason: string, object: string, minutes: number, over: { type?: string; count?: number; kind?: string; namespace?: string } = {}) {
    const namespace = over.namespace ?? 'shop';
    const cell = (text: string, extra = {}) => ({ text, tone: '', sort: '', pills: null, ...extra });
    return {
        id: `events/${namespace}/${name}`,
        name,
        namespace,
        cells: [
            cell(over.type ?? 'Warning'),
            cell(namespace),
            cell(`${reason} happened`),
            cell(reason),
            cell(object, { ref: { kind: over.kind ?? 'pods', namespace, name: object.split('/')[1] } }),
            cell(String(over.count ?? 1)),
            cell('', { at: ago(minutes + 5) }),
            cell('', { at: ago(minutes) }),
        ],
    };
}
const table = (rows: unknown[]) => ({ kind: 'events', columns: COLUMNS, rows, namespaced: true, error: '' });
const ROWS = [
    row('web.1', 'BackOff', 'Pod/web', 2, { count: 9 }),
    row('web.2', 'Pulled', 'Pod/web', 10, { type: 'Normal' }),
    row('api.1', 'ScalingReplicaSet', 'Deployment/api', 90, { type: 'Normal', count: 30, kind: 'deployments' }),
    row('api.2', 'BackOff', 'Pod/api', 120, { count: 2 }),
];

const shown = () => [...document.querySelectorAll<HTMLElement>('[data-event]')].map((el) => el.dataset.event!.split('/')[1]);
const open = () => [...document.querySelectorAll('[aria-expanded="true"]')].map((el) => el.closest<HTMLElement>('[data-event]')!.dataset.event);

beforeEach(() => {
    fields.forgetAll();
    pageState.forgetAll();
    SetPageState.mockClear();
    views.forgetAll();
    eventFocus.take(PROD);
    detail.target = null;
    workspace.closeAllTabs();
    pushed.setNamespaces.mockClear();
});

async function start(rows: unknown[] = ROWS) {
    const view = await render(EventsPage, { contextId: PROD });
    pushed.send(table(rows));
    return view;
}

test('events come newest first, and by any other column', async () => {
    await start();
    await expect.poll(shown).toEqual(['web.1', 'web.2', 'api.1', 'api.2']);
    await page.getByRole('button', { name: 'Count' }).click();
    await expect.poll(shown).toEqual(['api.1', 'web.1', 'api.2', 'web.2']);
    await page.getByRole('button', { name: 'Object' }).click();
    await expect.poll(shown).toEqual(['api.1', 'api.2', 'web.1', 'web.2']);
    await page.getByRole('button', { name: 'Object' }).click();
    await expect.poll(shown).toEqual(['web.1', 'web.2', 'api.2', 'api.1']);
});

test('filters by type, reason, kind of object, time and search, and clears them', async () => {
    await start();
    await page.getByRole('checkbox', { name: 'Normal' }).click();
    await expect.poll(shown).toEqual(['web.1', 'api.2']);
    await page.getByRole('button', { name: '1h', exact: true }).click();
    await expect.poll(shown).toEqual(['web.1']);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect.poll(shown).toHaveLength(4);

    await page.getByRole('combobox', { name: 'Reason' }).selectOptions('BackOff');
    await expect.poll(shown).toEqual(['web.1', 'api.2']);
    await page.getByRole('combobox', { name: 'Reason' }).selectOptions('');
    await page.getByRole('combobox', { name: 'Kind of object' }).selectOptions('Deployment');
    await expect.poll(shown).toEqual(['api.1']);
    await page.getByRole('button', { name: 'Clear filters' }).click();

    await page.getByRole('textbox', { name: 'Search' }).fill('api backoff');
    await expect.poll(shown).toEqual(['api.2']);
});

test('new events arrive on their own, unless the list is paused', async () => {
    await start(ROWS.slice(1));
    await expect.poll(shown).toHaveLength(3);
    await page.getByRole('button', { name: 'Live — pause' }).click();
    pushed.send(table(ROWS));
    await expect.element(page.getByRole('button', { name: 'Paused — resume' })).toBeVisible();
    expect(shown()).toHaveLength(3);
    await page.getByRole('button', { name: 'Paused — resume' }).click();
    await expect.poll(shown).toHaveLength(4);
});

test('a row opens onto the object it is about', async () => {
    await start();
    await page.getByRole('button', { name: /ScalingReplicaSet/ }).click();
    await page.getByRole('button', { name: 'Open Deployment/api' }).click();
    expect(detail.target).toEqual({ contextId: PROD, kind: 'deployments', namespace: 'shop', name: 'api' });
});

test('an event opened from elsewhere is shown whatever was hiding it', async () => {
    pageState.keep(PROD, 'events', { query: 'nothing like it', warnings: false, namespaces: ['elsewhere'] });
    const many = Array.from({ length: 300 }, (_, i) => row(`noise.${i}`, 'Pulled', `Pod/noise-${i}`, 1, { type: 'Normal' }));

    workspace.openEvent(PROD, { namespace: 'shop', name: 'api.2' });
    expect(workspace.tabs.map((t) => t.kind)).toEqual(['events']);
    await start([...many, ...ROWS]);

    await expect.poll(open).toEqual(['shop/api.2']);
    const at = document.querySelector('[data-event="shop/api.2"]')!.getBoundingClientRect();
    expect(at.height).toBeGreaterThan(0);
    expect(pushed.setNamespaces).toHaveBeenLastCalledWith([]);

    // And again while the page is already up.
    workspace.openEvent(PROD, { namespace: 'shop', name: 'web.1' });
    await expect.poll(open).toEqual(['shop/web.1']);
});

test('a namespace filter the event is inside is left alone', async () => {
    views.remember(resourceTabId(PROD, 'events'), { sortColumn: null, sortDescending: false, namespaces: ['shop'], query: '', node: '' });
    workspace.openEvent(PROD, { namespace: 'shop', name: 'web.1' });
    await start();
    await expect.poll(open).toEqual(['shop/web.1']);
    expect(pushed.setNamespaces).toHaveBeenLastCalledWith(['shop']);
});

test('says so when the event asked for has expired', async () => {
    workspace.openEvent(PROD, { namespace: 'shop', name: 'gone.1' });
    await start();
    await expect.element(page.getByText('is not in the cluster any more')).toBeVisible();
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await expect.poll(() => page.getByText('is not in the cluster any more').elements()).toHaveLength(0);
});

test('the fleet view’s warnings are the last hour’s', async () => {
    workspace.showWarnings(PROD);
    await start();
    await expect.poll(shown).toEqual(['web.1']);
});

test('the filters are saved for this cluster, and are there again', async () => {
    const first = await start();
    await page.getByRole('checkbox', { name: 'Normal' }).click();
    await page.getByRole('button', { name: 'Count' }).click();
    await expect.poll(() => SetPageState.mock.calls.length).toBe(1);
    const [contextId, kind, text] = SetPageState.mock.calls[0];
    expect([contextId, kind]).toEqual([PROD, 'events']);
    await first.unmount();

    // As after a restart, with only the settings file to go by.
    pageState.forgetAll();
    pageState.load({ contexts: { [PROD]: { pages: { events: text } } } } as never);
    const second = await start();
    await expect.poll(shown).toEqual(['web.1', 'api.2']);
    await second.unmount();

    // Another cluster has its own.
    await render(EventsPage, { contextId: '/cfg::dev' });
    pushed.send(table(ROWS));
    await expect.poll(shown).toHaveLength(4);
});

test('opening an event from elsewhere does not cost the reader their filters', async () => {
    pageState.keep(PROD, 'events', { reason: 'Pulled' });
    workspace.openEvent(PROD, { namespace: 'shop', name: 'web.1' });
    await start();
    await expect.poll(open).toEqual(['shop/web.1']);
    expect(pageState.recall(PROD, 'events', 'reason', '')).toBe('Pulled');

    await page.getByRole('button', { name: 'Back to my filters' }).click();
    await expect.poll(shown).toEqual(['web.2']);
});

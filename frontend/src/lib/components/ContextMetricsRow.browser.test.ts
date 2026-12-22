import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ContextSettings from './ContextSettings.svelte';
import { workspace } from '../state/workspace.svelte';

// The Metrics row points a cluster at a Prometheus, and the only thing that
// ever reads that endpoint is a plugin's charts. With every charting plugin
// switched off it configures nothing, so it should not be on screen -- and
// reading it costs a Services listing hunting for a Prometheus nobody asked
// about, which is worse than the words.

const CTX = { id: 'x', name: 'admin@prod', cluster: 'prod', user: 'admin',
    namespace: '', server: '', file: '/c', current: false };

const settle = () => new Promise((r) => setTimeout(r, 60));
const metricsRow = () =>
    [...document.querySelectorAll('.field')].find((el) => el.querySelector('span')?.textContent?.trim() === 'Metrics');

afterEach(() => vi.restoreAllMocks());

beforeEach(() => {
    document.body.innerHTML = '';
    workspace.settings.contexts = {};
    workspace.metricsSources = {};
});

test('the Metrics row is there while something still charts', async () => {
    workspace.metricsAttachments = ['dashboard'];

    render(ContextSettings, { props: { context: CTX } });
    await settle();

    expect(metricsRow()).toBeDefined();
});

test('switching off every charting plugin takes the Metrics row with it', async () => {
    workspace.metricsAttachments = [];

    render(ContextSettings, { props: { context: CTX } });
    await settle();

    expect(metricsRow()).toBeUndefined();
    expect(document.body.textContent).not.toContain('Prometheus');
});

const PROMETHEUS = { describe: 'monitoring/prometheus:web', product: 'Prometheus' };
const VICTORIA = { describe: 'vm/vmsingle-main:http', product: 'VictoriaMetrics' };
const sourceOf = (used: { describe: string; product: string }, found = [PROMETHEUS, VICTORIA], configured = '') => ({
    endpoint: { namespace: '', service: '', port: '', path: '', url: '', source: '' },
    configured, available: true, error: '', describe: used.describe, product: used.product, found,
});

test('one source is named, with nothing to choose', async () => {
    workspace.metricsAttachments = ['dashboard'];
    workspace.metricsSources = { x: sourceOf(VICTORIA, [VICTORIA]) };

    render(ContextSettings, { props: { context: CTX } });
    await settle();

    expect(metricsRow()?.querySelector('select')).toBeNull();
    expect(metricsRow()?.textContent).toContain('VictoriaMetrics, found');
});

test('a Prometheus and a VictoriaMetrics are offered side by side', async () => {
    const set = vi.spyOn(workspace, 'setMetricsEndpoint').mockResolvedValue('');
    workspace.metricsAttachments = ['dashboard'];
    workspace.metricsSources = { x: sourceOf(PROMETHEUS) };

    render(ContextSettings, { props: { context: CTX } });
    await settle();

    const select = metricsRow()!.querySelector('select')!;
    expect(select.value).toBe(PROMETHEUS.describe);
    expect([...select.options].map((o) => o.text.trim())).toEqual([
        'Prometheus — monitoring/prometheus:web (default)',
        'VictoriaMetrics — vm/vmsingle-main:http',
    ]);

    select.value = VICTORIA.describe;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(set).toHaveBeenLastCalledWith('x', VICTORIA.describe);

    // The default is saved as no override, so discovery stays in charge.
    select.value = PROMETHEUS.describe;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(set).toHaveBeenLastCalledWith('x', '');
});

test('an address somebody typed stays on the list while it is in use', async () => {
    const typed = { describe: 'https://thanos.example.com', product: '' };
    workspace.metricsAttachments = ['dashboard'];
    workspace.settings.contexts = { x: { alias: '', color: '', metrics: typed.describe } } as unknown as typeof workspace.settings.contexts;
    workspace.metricsSources = { x: sourceOf(typed, [PROMETHEUS, VICTORIA], typed.describe) };

    render(ContextSettings, { props: { context: CTX } });
    await settle();

    const select = metricsRow()!.querySelector('select')!;
    expect(select.options).toHaveLength(3);
    expect(select.value).toBe(typed.describe);
});

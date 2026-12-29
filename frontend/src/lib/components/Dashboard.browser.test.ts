import { beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { detail } from '../state/detail.svelte';
import { eventFocus } from '../state/eventfocus.svelte';

// What is worth testing in a real browser here is the state the whole feature
// exists for: the plugin is installed on this machine and the solution is not
// in this cluster. The sidebar has to say so without hiding the plugin, and the
// overview has to explain it rather than showing four empty tables.

const ARGO = {
    id: 'argocd',
    name: 'Argo CD',
    tagline: 'GitOps continuous delivery',
    icon: 'rocket',
    author: '',
    docs: 'https://argo-cd.readthedocs.io',
    description: 'Argo CD keeps a cluster matching what is in Git.',
    requires: [
        { kind: 'crd:applications.argoproj.io', label: 'Applications', optional: false },
        { kind: 'crd:applicationsets.argoproj.io', label: 'Application Sets', optional: true },
    ],
    views: [
        {
            id: 'applications',
            label: 'Applications',
            icon: 'rocket',
            type: 'table',
            kind: 'crd:applications.argoproj.io',
            namespace: '',
            selector: '',
        },
    ],
    origin: 'builtin',
    pack: '',
    disabled: false,
};

// Hoisted, because vi.mock's factory is lifted above everything else in the
// file: a plain const up here does not exist yet when the factory runs. It got
// away with it while nothing imported a store at the top of this file, which
// made the factory resolve late enough not to notice.
const Summary = vi.hoisted(() => vi.fn());

vi.mock('../../../bindings/github.com/k8sdockside/k8sdockside/internal/services', () => ({
    HelmService: {
        Releases: vi.fn().mockResolvedValue({ kind: 'helmreleases', columns: [], rows: [], namespaced: true, error: '' }),
        Detail: vi.fn().mockResolvedValue({
            name: '', namespace: '', revision: 1, status: 'deployed',
            chart: '', chartName: '', chartVersion: '', appVersion: '',
            description: '', firstDeployed: '', updated: '', notes: '',
            values: '', userValues: '', resources: [], revisions: [],
        }),
        Tool: vi.fn().mockResolvedValue({ found: true, path: '/usr/bin/helm', version: 'v3.16.2', configured: false, reason: '' }),
        Upgrade: vi.fn().mockResolvedValue(''),
        Rollback: vi.fn().mockResolvedValue(''),
        Uninstall: vi.fn().mockResolvedValue(''),
        ChartVersions: vi.fn().mockResolvedValue([]),
    },
    KubeconfigService: { Sync: vi.fn().mockResolvedValue([]), Files: vi.fn().mockResolvedValue([]) },
    ActionService: {
        DeleteMany: vi.fn().mockResolvedValue({ done: 0, failures: [] }),
        Delete: vi.fn().mockResolvedValue(undefined),
    },
    ResourceService: {
        Overview: vi.fn(),
        Credentials: vi.fn().mockResolvedValue({ contextId: '', items: [], error: '' }),
        EventTimeline: vi.fn().mockResolvedValue({ from: '', to: '', events: [], truncated: false, error: '' }),
        EvictedPods: vi.fn().mockResolvedValue([]),
        Budget: vi.fn().mockResolvedValue({ scope: { kind: 'cluster', name: '' }, amounts: [], usage: { source: '', error: '' } }),
        Describe: vi.fn().mockResolvedValue(''),
        Ping: vi.fn().mockResolvedValue(undefined),
        CustomResourceKinds: vi.fn().mockResolvedValue([]),
    },
    LogService: {
        Containers: vi.fn().mockResolvedValue([]),
        Open: vi.fn(),
        Close: vi.fn(),
        Latest: vi.fn().mockResolvedValue({ from: '', to: '', entries: [], containers: 0, skipped: 0, partial: 0, truncated: false, failed: [] }),
    },
    ThemeService: {
        List: vi.fn().mockResolvedValue({ themes: [], dir: '', folders: [], problems: [] }),
        Tokens: vi.fn().mockResolvedValue([]),
    },
    MetricsService: {
        Source: vi.fn().mockResolvedValue({ endpoint: {}, configured: '', available: false, error: '' }),
        SetEndpoint: vi.fn().mockResolvedValue({ endpoint: {}, configured: '', available: false, error: '' }),
        Rediscover: vi.fn().mockResolvedValue({ endpoint: {}, configured: '', available: false, error: '' }),
        Charts: vi.fn().mockResolvedValue({ source: { endpoint: {}, available: false, error: '', configured: '' }, charts: [], range: 60 }),
        Attachments: vi.fn().mockResolvedValue([]),
    },
    PluginService: {
        List: vi.fn().mockResolvedValue({ plugins: [], dir: '', folders: [], problems: [] }),
        Reload: vi.fn().mockResolvedValue({ plugins: [], dir: '', folders: [], problems: [] }),
        Summary,
    },
    TerminalService: {
        Containers: vi.fn().mockResolvedValue([]),
        Open: vi.fn().mockResolvedValue({ id: 'term-1', namespace: 'default', pod: 'web', container: 'app', node: '' }),
        OpenNode: vi.fn().mockResolvedValue({ id: 'term-1', namespace: 'default', pod: '', container: '', node: 'wrkr01' }),
        Send: vi.fn(),
        Resize: vi.fn(),
        Close: vi.fn(),
        Externals: vi.fn().mockResolvedValue({ terminals: [], kubectl: '', reason: '' }),
        Launch: vi.fn().mockResolvedValue(undefined),
        LaunchNode: vi.fn().mockResolvedValue(undefined),
    },
    PortForwardService: {
        List: vi.fn().mockResolvedValue([]),
        Ports: vi.fn().mockResolvedValue([]),
        Start: vi.fn().mockResolvedValue({ id: 'pf-1', localPort: 51234, state: 'active' }),
        Reconnect: vi.fn().mockResolvedValue({ id: 'pf-1', localPort: 51234, state: 'active' }),
        Stop: vi.fn(),
        Forget: vi.fn().mockResolvedValue(undefined),
        Open: vi.fn().mockResolvedValue(undefined),
        URL: vi.fn().mockResolvedValue(''),
    },
    SettingsService: {
        Get: vi.fn().mockResolvedValue({}),
        ConfigPath: vi.fn().mockResolvedValue(''),
        SetPanes: vi.fn().mockResolvedValue({}),
        SetLayout: vi.fn().mockResolvedValue({}),
        SetPreferences: vi.fn().mockResolvedValue({}),
        SetContextPrefs: vi.fn().mockResolvedValue({}),
    },
}));


// The cluster dashboard's counters and events are the way into the rest of
// the cluster: a tile opens the list it counts, and an event opens itself.
const { workspace } = await import('../state/workspace.svelte');
const { ResourceService, ActionService, SettingsService } = await import('../../../bindings/github.com/k8sdockside/k8sdockside/internal/services');
const Dashboard = (await import('./Dashboard.svelte')).default;

const PROD = '/home/u/.kube/config::admin@prod';

const TOKENS = `:root{--bg:#10151c;--bg-sidebar:#151b24;--bg-panel:#19202a;--bg-raised:#212b38;
--border:#46536a;--border-soft:rgba(255,255,255,.05);--bg-hover:rgba(255,255,255,.08);
--bg-active:rgba(255,255,255,.13);--text:#e8eef7;--text-dim:#a9b6c6;--text-faint:#8593a3;
--accent:#4a86ff;--accent-text:#fff;--ok:#5fd39b;--warn:#efb567;--error:#f4787f;
--radius:6px;--radius-sm:4px;--row-h:30px;--mono:monospace;--font:sans-serif;
font-family:var(--font);font-size:13px}
body{color:var(--text);margin:0;width:900px}
button{font:inherit;color:inherit;background:none;border:none;padding:0;cursor:pointer}`;

function cell(text: string) {
    return { text, sort: '', tone: '', pills: [] };
}

const OVERVIEW = {
    context: 'admin@prod',
    cluster: 'prod',
    server: 'https://10.0.0.1:6443',
    version: 'v1.36.3',
    distribution: 'Talos',
    namespaces: ['default'],
    stats: [
        { label: 'Nodes', kind: 'nodes', ready: 3, total: 3, tone: 'ok', note: '' },
        { label: 'Pods', kind: 'pods', ready: 87, total: 88, tone: 'warn', note: '' },
        { label: 'Deployments', kind: 'deployments', ready: 33, total: 33, tone: 'ok', note: '' },
        { label: 'Namespaces', kind: 'namespaces', ready: 17, total: 17, tone: 'ok', note: '' },
        { label: 'Stateful Sets', kind: 'statefulsets', ready: 4, total: 4, tone: 'ok', note: '' },
        { label: 'Daemon Sets', kind: 'daemonsets', ready: 6, total: 6, tone: 'ok', note: '' },
        { label: 'Jobs', kind: 'jobs', ready: 1, total: 9, tone: 'ok', note: '8 completed' },
        { label: 'Volume Claims', kind: 'persistentvolumeclaims', ready: 5, total: 6, tone: 'error', note: '1 lost' },
    ],
    events: {
        kind: 'events',
        columns: ['Namespace', 'Name', 'Type', 'Reason'],
        rows: [
            { id: 'default/web.1', name: 'web.1', namespace: 'default', cells: [cell('default'), cell('web.1'), cell('Warning'), cell('BackOff')] },
        ],
        namespaced: true,
        error: '',
    },
};

beforeEach(() => {
    document.body.innerHTML = '';
    const style = document.createElement('style');
    style.textContent = TOKENS;
    document.head.appendChild(style);
    workspace.closeAllTabs();
    detail.target = null;
    vi.mocked(ResourceService.Overview).mockReset().mockResolvedValue(OVERVIEW as never);
});

test('a counter opens the list of what it counts', async () => {
    render(Dashboard, { contextId: PROD });
    await expect.element(page.getByText('Talos')).toBeVisible();

    await page.getByRole('button', { name: /Pods/ }).click();

    expect(workspace.tabs.map((t) => [t.contextId, t.kind])).toContainEqual([PROD, 'pods']);
});

test('the key numbers are two rows of four, coloured as the backend says', async () => {
    render(Dashboard, { contextId: PROD });
    const jobs = page.getByRole('button', { name: /Jobs/ });
    await expect.element(jobs).toMatchTextContent('1/9');
    await expect.element(jobs).toMatchTextContent('8 completed');
    // Most have finished, and that is not a warning.
    await expect.element(jobs).toHaveClass('ok');

    const tops = [...document.querySelectorAll('.stat')].map((el) => Math.round(el.getBoundingClientRect().top));
    expect(tops).toHaveLength(8);
    expect(new Set(tops.slice(0, 4)).size).toBe(1);
    expect(new Set(tops.slice(4)).size).toBe(1);
    expect(tops[4]).toBeGreaterThan(tops[0]!);

    await jobs.click();
    expect(workspace.tabs.map((t) => t.kind)).toContain('jobs');
});

test('an event opens on the Events page', async () => {
    render(Dashboard, { contextId: PROD });
    await expect.element(page.getByText('BackOff')).toBeVisible();

    await page.getByText('BackOff').click();

    expect(workspace.tabs.map((t) => [t.contextId, t.kind])).toContainEqual([PROD, 'events']);
    expect(eventFocus.take(PROD)).toEqual({ event: { namespace: 'default', name: 'web.1' } });
});

// The dashboard used to read the cluster once, when the tab opened, and never
// again: deleting a finished job left its pod in the count until the tab was
// closed and opened. It reads again on a timer now, and on the button.
test('the counters keep up with the cluster instead of freezing at what they were', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
        render(Dashboard, { contextId: PROD });
        await expect.element(page.getByRole('button', { name: /Pods/ })).toMatchTextContent('87/88');

        // A job's pod is deleted out there.
        const fewer = {
            ...OVERVIEW,
            stats: OVERVIEW.stats.map((s) => (s.kind === 'pods' ? { ...s, ready: 86, total: 87 } : s)),
        };
        vi.mocked(ResourceService.Overview).mockResolvedValue(fewer as never);

        await vi.advanceTimersByTimeAsync(30_000);

        expect(vi.mocked(ResourceService.Overview).mock.calls.length).toBeGreaterThanOrEqual(2);
        await expect.element(page.getByRole('button', { name: /Pods/ })).toMatchTextContent('86/87');
    } finally {
        vi.useRealTimers();
    }
});

test('the refresh button reads the cluster again without waiting for the timer', async () => {
    render(Dashboard, { contextId: PROD });
    await expect.element(page.getByRole('button', { name: /Pods/ })).toMatchTextContent('87/88');
    expect(vi.mocked(ResourceService.Overview)).toHaveBeenCalledTimes(1);

    const fewer = {
        ...OVERVIEW,
        stats: OVERVIEW.stats.map((s) => (s.kind === 'pods' ? { ...s, ready: 2, total: 2 } : s)),
    };
    vi.mocked(ResourceService.Overview).mockResolvedValue(fewer as never);

    await page.getByRole('button', { name: 'Refresh' }).click();

    await expect.element(page.getByRole('button', { name: /Pods/ })).toMatchTextContent('2/2');
});

// A cluster that blinks must not take the page with it: numbers half a minute
// old are worth far more than an empty page and a button to press.
test('a refresh that fails keeps the numbers and says they are old', async () => {
    render(Dashboard, { contextId: PROD });
    await expect.element(page.getByRole('button', { name: /Pods/ })).toMatchTextContent('87/88');

    vi.mocked(ResourceService.Overview).mockRejectedValue(new Error('dial tcp 10.0.0.1:6443: i/o timeout'));
    await page.getByRole('button', { name: 'Refresh' }).click();

    await expect.element(page.getByText('did not answer the last refresh', { exact: false })).toBeVisible();
    await expect.element(page.getByRole('button', { name: /Pods/ })).toMatchTextContent('87/88');
});

// Nothing on screen yet is the other case: then the failure is the page, with
// the retry that has always been there.
test('a first read that fails is the page, not a note', async () => {
    vi.mocked(ResourceService.Overview).mockRejectedValue(new Error('dial tcp 10.0.0.1:6443: i/o timeout'));
    render(Dashboard, { contextId: PROD });

    await expect.element(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(page.getByRole('button', { name: 'Refresh' }).elements()).toHaveLength(0);
});

// Evicted pods linger as Failed until something deletes them, and the Pods
// tile only says how many are not running -- so the dashboard says why, and
// the count is the way to the pods themselves.
test('evicted pods are called out and lead to the pods tab searched for them', async () => {
    vi.mocked(ResourceService.Overview).mockResolvedValue({
        ...OVERVIEW,
        pods: {
            evicted: 42,
            failed: 0,
            crashLooping: 0,
            restarting: 3,
            restarts: 11,
            worst: [{ namespace: 'monitoring', name: 'loki-0', reason: 'Evicted', restarts: 0 }],
        },
    } as never);
    render(Dashboard, { contextId: PROD });

    await expect.element(page.getByText('Pods need attention')).toBeVisible();
    await expect.element(page.getByRole('heading', { name: 'Not running' })).toBeVisible();

    await page.getByRole('button', { name: /^42 evicted/ }).click();
    expect(workspace.tabs.map((t) => [t.contextId, t.kind])).toContainEqual([PROD, 'pods']);

    await page.getByRole('button', { name: /loki-0/ }).click();
    expect(detail.target).toEqual({ contextId: PROD, kind: 'pods', namespace: 'monitoring', name: 'loki-0' });
});

test('a cluster with nothing wrong with its pods shows no attention panel', async () => {
    vi.mocked(ResourceService.Overview).mockResolvedValue({
        ...OVERVIEW,
        pods: { evicted: 0, failed: 0, crashLooping: 0, restarting: 0, restarts: 0, worst: [] },
    } as never);
    render(Dashboard, { contextId: PROD });

    await expect.element(page.getByText('Talos')).toBeVisible();
    expect(page.getByText('Pods need attention').elements()).toHaveLength(0);
});

// Deleting the evicted pods the panel lists should make it say so, rather than
// leave the old count up until the next poll half a minute later.
test('a delete in this cluster reads the dashboard again, and one in another does not', async () => {
    const { changes } = await import('../state/changes.svelte');
    render(Dashboard, { contextId: PROD });
    await expect.element(page.getByText('Talos')).toBeVisible();
    const before = vi.mocked(ResourceService.Overview).mock.calls.length;

    changes.touched('/home/u/.kube/config::admin@staging');
    await new Promise((r) => setTimeout(r, 50));
    expect(vi.mocked(ResourceService.Overview).mock.calls.length).toBe(before);

    changes.touched(PROD);
    await expect.poll(() => vi.mocked(ResourceService.Overview).mock.calls.length).toBe(before + 1);
});

const TROUBLED = {
    ...OVERVIEW,
    pods: {
        evicted: 2,
        failed: 0,
        crashLooping: 0,
        restarting: 1,
        restarts: 4,
        restartedRecently: 1,
        worst: [
            {
                namespace: 'apps', name: 'api-7d9', trouble: 'restarting', reason: 'Restarting', restarts: 4,
                message: '', lastTermination: 'OOMKilled (exit 137)', lastRestart: '12m',
            },
            {
                namespace: 'monitoring', name: 'loki-0', trouble: 'evicted', reason: 'Evicted', restarts: 0,
                message: 'The node was low on resource: memory.', lastTermination: '', lastRestart: '',
            },
        ],
    },
};

// A restart count says how often; the last termination says what to fix.
test('a restarting pod says why it last stopped, and an evicted one why it was evicted', async () => {
    vi.mocked(ResourceService.Overview).mockResolvedValue(TROUBLED as never);
    render(Dashboard, { contextId: PROD });

    await expect.element(page.getByText('OOMKilled (exit 137)')).toBeVisible();
    await expect.element(page.getByText('12m ago')).toBeVisible();
    await expect.element(page.getByText('The node was low on resource: memory.')).toBeVisible();
    await expect.element(page.getByText('restarted in the last hour')).toBeVisible();
});

// Evicted pods are records of pods already gone; one button clears them, after
// a question, through the same bulk delete the pods list uses.
test('the evicted pods can be deleted in one go, after a question', async () => {
    vi.mocked(ResourceService.Overview).mockResolvedValue(TROUBLED as never);
    const refs = [
        { namespace: 'monitoring', name: 'loki-0' },
        { namespace: 'monitoring', name: 'loki-1' },
    ];
    vi.mocked(ResourceService.EvictedPods).mockResolvedValue(refs as never);
    vi.mocked(ActionService.DeleteMany).mockResolvedValue({ done: 2, failures: [] } as never);
    render(Dashboard, { contextId: PROD });

    await page.getByRole('button', { name: 'Delete 2 evicted pods' }).click();
    // Nothing is deleted until the question is answered.
    expect(ActionService.DeleteMany).not.toHaveBeenCalled();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();

    await expect.poll(() => vi.mocked(ActionService.DeleteMany).mock.calls.length).toBe(1);
    expect(ActionService.DeleteMany).toHaveBeenCalledWith(PROD, 'pods', refs);
});

// An admin certificate that expires takes every tab on the cluster with it,
// and nothing else says so beforehand.
test('a client certificate close to expiry is called out in the header', async () => {
    vi.mocked(ResourceService.Credentials).mockResolvedValue({
        contextId: PROD,
        items: [
            { kind: 'Client certificate', subject: 'admin', notAfter: '2026-10-01T00:00:00Z', daysLeft: 6, note: '', error: '' },
        ],
        error: '',
    } as never);
    render(Dashboard, { contextId: PROD });

    await expect.element(page.getByText('Client certificate')).toBeVisible();
    await expect.element(page.getByText(/expires\s+in 6 days/)).toBeVisible();
});

test('the event timeline draws each event and opens it on the Events page', async () => {
    vi.mocked(ResourceService.EventTimeline).mockResolvedValue({
        from: new Date(Date.now() - 3600_000).toISOString(),
        to: new Date().toISOString(),
        events: [
            {
                at: new Date(Date.now() - 60_000).toISOString(), first: new Date(Date.now() - 600_000).toISOString(),
                type: 'Warning', reason: 'BackOff', object: 'Pod/web-1', objectNamespace: 'default',
                message: 'Back-off restarting', count: 9, namespace: 'default', name: 'web-1.abc',
            },
        ],
        truncated: false,
        error: '',
    } as never);
    render(Dashboard, { contextId: PROD });

    const mark = page.getByRole('button', { name: 'BackOff: Pod/web-1' });
    await expect.element(mark).toBeInTheDocument();
    await mark.click();

    expect(workspace.tabs.map((t) => [t.contextId, t.kind])).toContainEqual([PROD, 'events']);
    expect(eventFocus.take(PROD)).toEqual({ event: { namespace: 'default', name: 'web-1.abc' } });
});

// A restart count lives as long as the pod: a node reboot two weeks ago leaves
// the control plane "restarted" on a cluster that is fine. That is history,
// said without alarm, and the user can put it away.
const RECENTLY = new Date(Date.now() - 5 * 3_600_000).toISOString();
const TWO_WEEKS_AGO = new Date(Date.now() - 13 * 86_400_000).toISOString();
const OLD_RESTARTS = {
    ...OVERVIEW,
    pods: {
        evicted: 0,
        failed: 0,
        crashLooping: 0,
        restarting: 9,
        restarts: 15,
        restartedRecently: 0,
        lastRestartAt: RECENTLY,
        restarted: [
            { namespace: 'kube-system', name: 'coredns-abc', restarts: 1, lastTermination: 'Error (exit 1)', lastRestartAt: RECENTLY },
            { namespace: 'kube-system', name: 'kube-scheduler-ht1', restarts: 2, lastTermination: 'Error (exit 1)', lastRestartAt: TWO_WEEKS_AGO },
        ],
        worst: [
            {
                namespace: 'kube-system', name: 'kube-scheduler-ht1', trouble: 'restarted', reason: 'Restarted', restarts: 2,
                message: '', lastTermination: 'Error (exit 1)', lastRestart: '13d', lastRestartAt: '2026-10-02T08:00:00Z',
            },
        ],
    },
};

test('old restarts are history, not trouble, and can be hidden and shown again', async () => {
    delete workspace.settings.contexts[PROD];
    vi.mocked(ResourceService.Overview).mockResolvedValue(OLD_RESTARTS as never);
    render(Dashboard, { contextId: PROD });

    await expect.element(page.getByRole('heading', { name: 'Restart history' })).toBeVisible();
    expect(page.getByText('Pods need attention').elements()).toHaveLength(0);

    await page.getByRole('button', { name: 'Mark restarts as seen' }).click();

    await expect.element(page.getByText(/Restarts marked as seen/)).toBeVisible();
    expect(page.getByRole('heading', { name: 'Restart history' }).elements()).toHaveLength(0);
    expect(page.getByText('kube-scheduler-ht1').elements()).toHaveLength(0);

    await page.getByRole('button', { name: 'Show' }).click();
    await expect.element(page.getByRole('heading', { name: 'Restart history' })).toBeVisible();
    await expect.element(page.getByText('kube-scheduler-ht1')).toBeVisible();
});

test('the restart history narrows to a period', async () => {
    delete workspace.settings.contexts[PROD];
    vi.mocked(ResourceService.Overview).mockResolvedValue(OLD_RESTARTS as never);
    render(Dashboard, { contextId: PROD });

    await expect.element(page.getByText('2 pods restarted at some point')).toBeVisible();

    await page.getByRole('button', { name: '7d' }).click();
    await expect.element(page.getByText('1 pod restarted in the last 7 days')).toBeVisible();
    await expect.element(page.getByText('coredns-abc')).toBeVisible();
    expect(page.getByText('kube-scheduler-ht1').elements()).toHaveLength(0);

    // Kept in the settings, so a dashboard opened again starts where it was.
    expect(workspace.restartsPeriodOf(PROD)).toBe(7);
    await vi.waitFor(() =>
        expect(SettingsService.SetContextPrefs).toHaveBeenCalledWith(PROD, expect.objectContaining({ restartsPeriod: 7 })),
    );

    await page.getByRole('group', { name: 'Restart history period' }).getByRole('button', { name: 'All' }).click();
    await expect.element(page.getByText('kube-scheduler-ht1')).toBeVisible();
    expect(workspace.restartsPeriodOf(PROD)).toBe(0);
});

test('a restart after the history was hidden brings it back', async () => {
    workspace.settings.contexts[PROD] = {
        alias: '', color: '', metrics: '', collapsedGroups: null, columns: {}, restartsSeen: '2026-10-10T00:00:00Z', restartsPeriod: 0,
    };
    vi.mocked(ResourceService.Overview).mockResolvedValue({
        ...OLD_RESTARTS,
        pods: { ...OLD_RESTARTS.pods, restartedRecently: 1, lastRestartAt: '2026-10-15T11:50:00Z' },
    } as never);
    render(Dashboard, { contextId: PROD });

    await expect.element(page.getByText('Pods need attention')).toBeVisible();
    await expect.element(page.getByText('restarted in the last hour')).toBeVisible();
    delete workspace.settings.contexts[PROD];
});

// Pods that restart together were taken down by something under them. All of
// the last hour's restarts are listed -- not only the few the capped attention
// list carries -- and the panel says they happened at once.
test('restarts in the last hour are listed in full, and a burst of them is called out', async () => {
    delete workspace.settings.contexts[PROD];
    const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    const restarted = Array.from({ length: 11 }, (_, i) => ({
        namespace: 'kube-system', name: `pod-${i}`, restarts: 1, lastTermination: 'Error (exit 1)', lastRestartAt: at(9 + (i % 2)),
    }));
    restarted.push({ namespace: 'longhorn-system', name: 'old-pod', restarts: 1, lastTermination: 'Error (exit 1)', lastRestartAt: at(25 * 60) });
    vi.mocked(ResourceService.Overview).mockResolvedValue({
        ...OVERVIEW,
        pods: {
            evicted: 0, failed: 0, crashLooping: 0, restarting: 12, restarts: 12, restartedRecently: 11,
            lastRestartAt: at(9), restarted, worst: [],
        },
    } as never);
    render(Dashboard, { contextId: PROD });

    await expect.element(page.getByRole('heading', { name: /Recent restarts/ })).toBeVisible();
    await expect.element(page.getByText('pod-10')).toBeVisible();
    await expect.element(page.getByText(/All 11 restarted within/)).toBeVisible();

    // The day-old restart is folded away under the recent ones until asked for.
    expect(page.getByText('old-pod').elements()).toHaveLength(0);
    await page.getByRole('button', { name: /Earlier restarts/ }).click();
    await expect.element(page.getByText('old-pod')).toBeVisible();
});

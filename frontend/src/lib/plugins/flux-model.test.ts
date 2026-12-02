import { beforeAll, describe, expect, test } from 'vitest';

// The built-in Flux plugin's model, run as the plugin's pages run it: the
// script loaded into a window of its own. It decides what state each Flux
// object is said to be in, what reads and waits on what, and what the
// overview puts under "Needs you", which is what these check.

type Api = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let F: Api;

beforeAll(async () => {
    // Read from disk: the script lives outside the frontend, where Vite does
    // not serve from, and the frontend has no Node types.
    const fs = (await import('node:' + 'fs')) as { readFileSync(path: string, encoding: string): string };
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const source = fs.readFileSync(`${cwd}/../internal/plugins/builtin/ui/flux/model.js`, 'utf8');
    const scope: Record<string, unknown> = {};
    new Function('window', source)(scope);
    F = scope.Flux as Api;
});

const NOW = Date.parse('2026-12-02T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const ready = (status: string, reason = '', message = '', at = 60_000, extra: object[] = []) => [{ type: 'Ready', status, reason, message, lastTransitionTime: ago(at) }, ...extra];

function ks(name: string, spec: object, status: object) {
    return { metadata: { namespace: 'flux-system', name, generation: 1 }, spec: { path: './' + name, interval: '10m', sourceRef: { kind: 'GitRepository', name: 'fleet' }, ...spec }, status: { observedGeneration: 1, ...status } };
}

function lists() {
    return {
        GitRepository: [
            {
                metadata: { namespace: 'flux-system', name: 'fleet' },
                spec: { url: 'ssh://git@github.com/acme/fleet', ref: { branch: 'main' }, interval: '1m' },
                status: { artifact: { revision: 'main@sha1:3f2a1b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a', lastUpdateTime: ago(30 * 60_000) }, conditions: ready('True', 'Succeeded') },
            },
        ],
        HelmRepository: [
            { metadata: { namespace: 'flux-system', name: 'bitnami' }, spec: { url: 'https://charts.bitnami.com/bitnami' }, status: { conditions: ready('False', 'FetchFailed', 'no such host') } },
            { metadata: { namespace: 'flux-system', name: 'oci' }, spec: { url: 'oci://ghcr.io/x', type: 'oci' }, status: {} },
        ],
        Kustomization: [
            ks('root', {}, {
                lastAppliedRevision: 'main@sha1:3f2a1b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a',
                conditions: ready('True', 'ReconciliationSucceeded'),
                inventory: {
                    entries: [
                        { id: 'flux-system_infra_kustomize.toolkit.fluxcd.io_Kustomization', v: 'v1' },
                        { id: 'flux-system_apps_kustomize.toolkit.fluxcd.io_Kustomization', v: 'v1' },
                        { id: 'shop_db_helm.toolkit.fluxcd.io_HelmRelease', v: 'v2' },
                        { id: 'shop_web_apps_Deployment', v: 'v1' },
                        { id: '_shop__Namespace', v: 'v1' },
                    ],
                },
            }),
            ks('infra', {}, { conditions: ready('True', 'ReconciliationSucceeded') }),
            ks('apps', { dependsOn: [{ name: 'infra' }] }, { conditions: ready('False', 'ReconciliationFailed', 'dry-run failed') }),
            ks('tenants', { dependsOn: [{ name: 'apps' }] }, { conditions: ready('False', 'DependencyNotReady', "dependency 'flux-system/apps' is not ready") }),
            ks('old', { suspend: true }, { conditions: ready('True', 'ReconciliationSucceeded') }),
        ],
        HelmRelease: [
            {
                metadata: { namespace: 'shop', name: 'db', generation: 1 },
                spec: { chart: { spec: { chart: 'postgresql', sourceRef: { kind: 'HelmRepository', name: 'bitnami', namespace: 'flux-system' } } } },
                status: {
                    helmChart: 'flux-system/shop-db',
                    history: [
                        { chartName: 'postgresql', chartVersion: '15.5.20', status: 'failed', lastDeployed: ago(2 * 3600_000) },
                        { chartName: 'postgresql', chartVersion: '15.5.11', status: 'deployed', lastDeployed: ago(5 * 86400_000) },
                    ],
                    conditions: ready('False', 'UpgradeFailed', 'context deadline exceeded', 60_000, [
                        { type: 'Stalled', status: 'True', reason: 'RetriesExceeded', message: 'Failed to upgrade after 3 attempt(s)' },
                    ]),
                },
            },
        ],
        HelmChart: [{ metadata: { namespace: 'flux-system', name: 'shop-db' }, spec: { chart: 'postgresql', sourceRef: { kind: 'HelmRepository', name: 'bitnami' } }, status: { conditions: ready('True') } }],
    };
}

describe('reading Flux', () => {
    test('revisions are written short, whatever shape Flux gave them', () => {
        expect(F.shortRev('main@sha1:3f2a1b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a')).toBe('main@3f2a1b9');
        expect(F.shortRev('refs/heads/dev@sha1:3f2a1b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a')).toBe('dev@3f2a1b9');
        expect(F.shortRev('sha256:9b1e2c3d4e5f60718293a4b5c6d7e8f9')).toBe('9b1e2c3d4e5f');
        expect(F.shortRev('6.5.2')).toBe('6.5.2');
        expect(F.shortRev('2.4.0+3f2a1b9c0d1e')).toBe('2.4.0+3f2a1b9');
        expect(F.shortRev('')).toBe('');
    });

    test('durations and inventory ids', () => {
        expect(F.duration('1h30m')).toBe(90 * 60_000);
        expect(F.duration('10m0s')).toBe(10 * 60_000);
        expect(F.duration('')).toBe(0);
        expect(F.inventoryEntry('shop_web_apps_Deployment')).toEqual({ namespace: 'shop', name: 'web', group: 'apps', kind: 'Deployment' });
        expect(F.inventoryEntry('_shop__Namespace')).toEqual({ namespace: '', name: 'shop', group: '', kind: 'Namespace' });
        expect(F.urlLabel('ssh://git@github.com/acme/fleet')).toBe('acme/fleet');
        expect(F.urlLabel('oci://ghcr.io/acme/manifests')).toBe('ghcr.io/acme/manifests');
    });
});

describe('the model', () => {
    test('each object gets the state a person would call it', () => {
        const m = F.model(lists(), NOW);
        const state = (key: string) => m.index[key]?.state;
        expect(state('Kustomization/flux-system/root')).toBe('ready');
        expect(state('Kustomization/flux-system/apps')).toBe('failed');
        expect(state('Kustomization/flux-system/tenants')).toBe('waiting');
        expect(state('Kustomization/flux-system/old')).toBe('suspended');
        expect(state('HelmRelease/shop/db')).toBe('stalled');
        expect(state('HelmRepository/flux-system/bitnami')).toBe('failed');
        // An OCI HelmRepository has nothing to reconcile and no status: that is
        // not a problem.
        expect(state('HelmRepository/flux-system/oci')).toBe('static');
    });

    test('a stalled release says both that Flux gave up and why', () => {
        const db = F.model(lists(), NOW).index['HelmRelease/shop/db'];
        expect(db.message).toContain('Failed to upgrade after 3 attempt(s)');
        expect(db.message).toContain('context deadline exceeded');
    });

    test('a reconcile that has run for too long is a failure', () => {
        const l = lists();
        (l.Kustomization[1].status as Record<string, unknown>).conditions = [
            { type: 'Ready', status: 'Unknown', reason: 'Progressing', message: 'Reconciliation in progress', lastTransitionTime: ago(45 * 60_000) },
        ];
        const infra = F.model(l, NOW).index['Kustomization/flux-system/infra'];
        expect(infra.state).toBe('failed');
        expect(infra.slow).toBe(true);
    });

    test('joins sources, dependencies and the Kustomization that applied each one', () => {
        const m = F.model(lists(), NOW);
        const fleet = m.index['GitRepository/flux-system/fleet'];
        expect(fleet.consumers).toContain('Kustomization/flux-system/apps');
        expect(m.index['Kustomization/flux-system/apps'].requiredBy).toEqual(['Kustomization/flux-system/tenants']);
        expect(m.index['Kustomization/flux-system/apps'].managedBy).toBe('Kustomization/flux-system/root');
        expect(m.index['HelmRelease/shop/db'].managedBy).toBe('Kustomization/flux-system/root');
        expect(m.index['HelmRelease/shop/db'].sourceKey).toBe('HelmRepository/flux-system/bitnami');
    });

    test('ranks put everything after what comes before it', () => {
        const m = F.model(lists(), NOW);
        const rank = (key: string) => m.index[key].rank;
        expect(rank('GitRepository/flux-system/fleet')).toBe(0);
        expect(rank('Kustomization/flux-system/root')).toBe(1);
        expect(rank('Kustomization/flux-system/infra')).toBe(2);
        expect(rank('Kustomization/flux-system/apps')).toBe(3);
        expect(rank('Kustomization/flux-system/tenants')).toBe(4);
    });

    test('a dependency cycle is cut rather than followed for ever', () => {
        const l = lists();
        (l.Kustomization[1].spec as Record<string, unknown>).dependsOn = [{ name: 'tenants' }];
        const m = F.model(l, NOW);
        expect(Number.isFinite(m.index['Kustomization/flux-system/tenants'].rank)).toBe(true);
    });

    test('the HelmChart helm-controller made for a release is not drawn as a source of its own', () => {
        const m = F.model(lists(), NOW);
        expect(m.nodes.map((n: { key: string }) => n.key)).not.toContain('HelmChart/flux-system/shop-db');
    });

    test('needs you: failures first, then waiting, then suspended', () => {
        const m = F.model(lists(), NOW);
        expect(m.attention.map((n: { name: string }) => n.name)).toEqual(['bitnami', 'apps', 'db', 'tenants', 'old']);
    });

    test('counts and what the Kustomizations applied', () => {
        const m = F.model(lists(), NOW);
        expect(m.counts.Kustomization).toMatchObject({ total: 5, ready: 2, failed: 1, waiting: 1, suspended: 1 });
        expect(m.managed).toMatchObject({ Kustomization: 2, HelmRelease: 1, Deployment: 1, Namespace: 1 });
        expect(m.managedTotal).toBe(5);
    });

    test('the timeline remembers releases and sources, newest first', () => {
        const moments = F.moments(F.model(lists(), NOW));
        expect(moments[0].at).toBeGreaterThanOrEqual(moments[moments.length - 1].at);
        const db = moments.filter((x: { node: { name: string } }) => x.node.name === 'db');
        expect(db.map((x: { what: string; tone: string }) => [x.what, x.tone])).toEqual([
            ['failed postgresql 15.5.20', 'error'],
            ['installed postgresql 15.5.11', 'ok'],
        ]);
        expect(moments.some((x: { lane: string; node: { name: string } }) => x.lane === 'source' && x.node.name === 'fleet')).toBe(true);
    });

    test('only events about Flux objects are kept', () => {
        const ev = F.fluxEvents([
            { involvedObject: { apiVersion: 'kustomize.toolkit.fluxcd.io/v1', kind: 'Kustomization', namespace: 'flux-system', name: 'apps' }, type: 'Warning', reason: 'ReconciliationFailed', lastTimestamp: ago(60_000) },
            { involvedObject: { apiVersion: 'v1', kind: 'Pod', namespace: 'x', name: 'y' }, type: 'Normal', reason: 'Pulled', lastTimestamp: ago(1000) },
        ]);
        expect(ev).toHaveLength(1);
        expect(ev[0]).toMatchObject({ key: 'Kustomization/flux-system/apps', warning: true });
    });

    test('an empty cluster is a model, not an error', () => {
        const m = F.model({}, NOW);
        expect(m.installed).toBe(false);
        expect(m.nodes).toEqual([]);
        expect(m.attention).toEqual([]);
    });
});

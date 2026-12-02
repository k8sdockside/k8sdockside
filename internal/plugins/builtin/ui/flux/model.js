// The Flux model every page of the built-in plugin draws from. Every Flux
// object is read once per poll and turned into one shape -- a node with a
// state, a revision, the source it reads and what it waits on -- so the pages
// only have to draw.
//
// The joins are the point. A Kustomization names its source and the
// Kustomizations it depends on; the Kustomization that applied it lists it in
// its inventory. Put together, they are the delivery graph: what Git commit
// reached which part of the cluster, and what is stuck behind what.
(function () {
    'use strict';

    var KINDS = {
        Kustomization: 'crd:kustomizations.kustomize.toolkit.fluxcd.io',
        HelmRelease: 'crd:helmreleases.helm.toolkit.fluxcd.io',
        GitRepository: 'crd:gitrepositories.source.toolkit.fluxcd.io',
        OCIRepository: 'crd:ocirepositories.source.toolkit.fluxcd.io',
        HelmRepository: 'crd:helmrepositories.source.toolkit.fluxcd.io',
        HelmChart: 'crd:helmcharts.source.toolkit.fluxcd.io',
        Bucket: 'crd:buckets.source.toolkit.fluxcd.io',
        ImageRepository: 'crd:imagerepositories.image.toolkit.fluxcd.io',
        ImagePolicy: 'crd:imagepolicies.image.toolkit.fluxcd.io',
        ImageUpdateAutomation: 'crd:imageupdateautomations.image.toolkit.fluxcd.io',
        Alert: 'crd:alerts.notification.toolkit.fluxcd.io',
        Provider: 'crd:providers.notification.toolkit.fluxcd.io',
        Receiver: 'crd:receivers.notification.toolkit.fluxcd.io',
    };

    // What each kind is for, and so where it is drawn.
    var GROUP = {
        GitRepository: 'source',
        OCIRepository: 'source',
        HelmRepository: 'source',
        HelmChart: 'source',
        Bucket: 'source',
        Kustomization: 'apply',
        HelmRelease: 'apply',
        ImageRepository: 'image',
        ImagePolicy: 'image',
        ImageUpdateAutomation: 'image',
        Alert: 'notify',
        Provider: 'notify',
        Receiver: 'notify',
    };

    // The manifest's action ids, by kind.
    var ACTION_KEY = {
        Kustomization: 'ks',
        HelmRelease: 'hr',
        GitRepository: 'git',
        OCIRepository: 'oci',
        HelmRepository: 'helmrepo',
        Bucket: 'bucket',
        ImageRepository: 'imgrepo',
        ImageUpdateAutomation: 'iua',
    };

    var SHORT = {
        Kustomization: 'ks',
        HelmRelease: 'hr',
        GitRepository: 'git',
        OCIRepository: 'oci',
        HelmRepository: 'helm repo',
        HelmChart: 'chart',
        Bucket: 'bucket',
    };

    // The kinds an inventory entry can name that this plugin can open.
    var OPENABLE = {
        Deployment: 'deployments',
        StatefulSet: 'statefulsets',
        DaemonSet: 'daemonsets',
        Service: 'services',
        ConfigMap: 'configmaps',
        Pod: 'pods',
        Namespace: 'namespaces',
    };

    // Worst first, everywhere: one failing Kustomization among forty ready
    // ones is the reason anybody opened the page.
    var STATE_RANK = { failed: 0, stalled: 0, waiting: 1, progressing: 2, pending: 3, suspended: 4, static: 6, ready: 6 };
    var STATE_TONE = {
        failed: 'error',
        stalled: 'error',
        waiting: 'warn',
        progressing: 'info',
        pending: 'muted',
        suspended: 'paused',
        static: 'ok',
        ready: 'ok',
    };
    var STATE_LABEL = {
        failed: 'Failing',
        stalled: 'Stalled',
        waiting: 'Waiting',
        progressing: 'Reconciling',
        pending: 'Not reconciled yet',
        suspended: 'Suspended',
        static: 'Ready',
        ready: 'Ready',
    };

    // A reconcile that has been going this long is not "in progress" any more
    // in any sense a person cares about.
    var SLOW_MS = 10 * 60 * 1000;

    function dig(obj, path) {
        var at = obj;
        var keys = path.split('.');
        for (var i = 0; i < keys.length; i++) {
            if (at === null || at === undefined) return undefined;
            at = at[keys[i]];
        }
        return at;
    }

    function time(ts) {
        var t = ts ? new Date(ts).getTime() : 0;
        return isFinite(t) ? t : 0;
    }

    function condition(obj, type) {
        var list = dig(obj, 'status.conditions') || [];
        for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].type === type) return list[i];
        }
        return null;
    }

    // "10m", "1h30m", "30s" -> milliseconds. Flux writes intervals as Go
    // durations.
    function duration(text) {
        var s = String(text || '');
        var re = /(\d+(?:\.\d+)?)(ms|h|m|s)/g;
        var total = 0;
        var m;
        var any = false;
        while ((m = re.exec(s))) {
            any = true;
            var n = parseFloat(m[1]);
            total += m[2] === 'h' ? n * 3600000 : m[2] === 'm' ? n * 60000 : m[2] === 's' ? n * 1000 : n;
        }
        return any ? total : 0;
    }

    function durationText(ms) {
        if (!ms) return '';
        if (ms < 60000) return Math.round(ms / 1000) + 's';
        if (ms < 3600000) return Math.round(ms / 60000) + 'm';
        var h = Math.floor(ms / 3600000);
        var m = Math.round((ms % 3600000) / 60000);
        return h + 'h' + (m ? m + 'm' : '');
    }

    // A revision written for a person. Flux writes them as
    //   main@sha1:3f2a1b9c...      a Git branch and commit
    //   v1.2.0@sha1:3f2a1b9c...    a tag
    //   sha256:9b1e...             an OCI digest or a bucket's checksum
    //   latest@sha256:9b1e...      an OCI tag and its digest
    //   6.5.2                      a chart version
    //   6.5.2+3f2a1b9c             a chart from Git, with the commit
    function shortRev(rev) {
        rev = String(rev || '');
        if (!rev) return '';
        var at = rev.lastIndexOf('@');
        var name = at > 0 ? rev.slice(0, at) : '';
        var hash = at > 0 ? rev.slice(at + 1) : rev;
        var m = /^(sha1|sha256|sha384|sha512):([0-9a-f]+)$/.exec(hash);
        if (m) hash = m[2].slice(0, m[1] === 'sha1' ? 7 : 12);
        else if (/^[0-9a-f]{40}$/.test(hash)) hash = hash.slice(0, 7);
        else if (/^[0-9a-f]{64}$/.test(hash)) hash = hash.slice(0, 12);
        var plus = /^(.*)\+([0-9a-f]{12,40})$/.exec(hash);
        if (plus) hash = plus[1] + '+' + plus[2].slice(0, 7);
        if (name.indexOf('refs/heads/') === 0) name = name.slice(11);
        return name ? name + '@' + hash : hash;
    }

    // "https://github.com/acme/fleet.git" -> "acme/fleet";
    // "oci://ghcr.io/acme/manifests/app" -> "ghcr.io/acme/manifests/app".
    function urlLabel(url) {
        url = String(url || '');
        var m = /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(url);
        if (m) return m[2];
        m = /^git@[^:]+:(.+?)(?:\.git)?$/.exec(url);
        if (m) return m[1];
        return url.replace(/^(https?|oci|ssh|s3|gs):\/\//, '').replace(/\.git$/, '').replace(/\/$/, '');
    }

    function keyOf(kind, namespace, name) {
        return kind + '/' + (namespace || '') + '/' + name;
    }

    // What a Kustomization or HelmRelease is told to read from, as a key.
    function refKey(ref, defaultNamespace) {
        if (!ref || !ref.kind || !ref.name) return '';
        return keyOf(ref.kind, ref.namespace || defaultNamespace, ref.name);
    }

    // What a source is told to fetch, written for a person.
    function sourceRef(kind, spec) {
        var ref = spec.ref || {};
        if (kind === 'GitRepository') {
            if (ref.commit) return 'commit ' + String(ref.commit).slice(0, 7);
            if (ref.semver) return 'semver ' + ref.semver;
            if (ref.tag) return 'tag ' + ref.tag;
            if (ref.name) return ref.name.replace(/^refs\/(heads|tags)\//, '');
            return 'branch ' + (ref.branch || 'master');
        }
        if (kind === 'OCIRepository') {
            if (ref.digest) return 'digest ' + shortRev(ref.digest);
            if (ref.semver) return 'semver ' + ref.semver;
            return 'tag ' + (ref.tag || 'latest');
        }
        if (kind === 'HelmRepository') return spec.type === 'oci' ? 'OCI registry' : 'chart index';
        if (kind === 'Bucket') return (spec.provider || 'generic') + ' · ' + (spec.bucketName || '');
        if (kind === 'HelmChart') return (spec.chart || '') + (spec.version ? ' ' + spec.version : '');
        return '';
    }

    // The state of one object, the way kstatus and `flux get` read it.
    function stateOf(kind, obj, now) {
        var spec = obj.spec || {};
        var ready = condition(obj, 'Ready');
        var stalled = condition(obj, 'Stalled');
        var reconciling = condition(obj, 'Reconciling');
        var generation = dig(obj, 'metadata.generation');
        var observed = dig(obj, 'status.observedGeneration');

        if (spec.suspend === true) return { state: 'suspended', reason: 'Suspended', message: 'Flux will not reconcile it until it is resumed.' };
        if (!ready) {
            // A HelmRepository of type oci and the notification kinds from
            // v1beta3 on have nothing to reconcile, and so no status at all.
            if ((kind === 'HelmRepository' && spec.type === 'oci') || kind === 'Alert' || kind === 'Provider') {
                return { state: 'static', reason: '', message: '' };
            }
            return { state: 'pending', reason: '', message: 'No controller has reported on it yet.' };
        }
        var since = time(ready.lastTransitionTime);
        if (stalled && stalled.status === 'True') {
            // "Retries exceeded" says Flux gave up; Ready still says on what.
            var why = [stalled.message, ready.message].filter(function (s, i, all) {
                return s && all.indexOf(s) === i;
            });
            return { state: 'stalled', reason: stalled.reason || ready.reason || '', message: why.join('\n'), since: since };
        }
        if (ready.status === 'True') {
            if (generation && observed !== undefined && observed < generation) {
                return { state: 'progressing', reason: 'NewGeneration', message: 'A change to its spec has not been reconciled yet.', since: since };
            }
            return { state: 'ready', reason: ready.reason || '', message: ready.message || '', since: since };
        }
        if (ready.reason === 'DependencyNotReady') return { state: 'waiting', reason: ready.reason, message: ready.message || '', since: since };
        if (ready.status === 'Unknown' || (reconciling && reconciling.status === 'True' && ready.reason !== 'ReconciliationFailed')) {
            var slow = since && now - since > SLOW_MS;
            return { state: slow ? 'failed' : 'progressing', reason: ready.reason || '', message: ready.message || (reconciling && reconciling.message) || '', since: since, slow: slow };
        }
        return { state: 'failed', reason: ready.reason || '', message: ready.message || '', since: since };
    }

    // "apps_podinfo_apps_Deployment" -> { namespace, name, group, kind }.
    // Names and namespaces cannot hold an underscore, so the split is exact;
    // a core-group kind has an empty group.
    function inventoryEntry(id) {
        var parts = String(id || '').split('_');
        if (parts.length < 4) return null;
        var kind = parts[parts.length - 1];
        var group = parts[parts.length - 2];
        return { namespace: parts[0], name: parts.slice(1, parts.length - 2).join('_'), group: group, kind: kind };
    }

    function build(kind, obj, now) {
        var meta = obj.metadata || {};
        var spec = obj.spec || {};
        var status = obj.status || {};
        var ns = meta.namespace || '';
        var st = stateOf(kind, obj, now);
        var node = {
            key: keyOf(kind, ns, meta.name),
            kind: kind,
            appKind: KINDS[kind],
            group: GROUP[kind],
            name: meta.name,
            namespace: ns,
            obj: obj,
            state: st.state,
            tone: STATE_TONE[st.state],
            label: STATE_LABEL[st.state],
            reason: st.reason,
            message: st.message,
            since: st.since || 0,
            slow: !!st.slow,
            suspended: spec.suspend === true,
            interval: duration(spec.interval),
            created: time(meta.creationTimestamp),
            lastHandled: time(status.lastHandledReconcileAt),
            revision: '',
            attempted: '',
            changedAt: 0,
            url: '',
            ref: '',
            path: '',
            sourceKey: '',
            dependsOn: [],
            inventory: [],
            history: [],
            chart: '',
            chartVersion: '',
            targetNamespace: spec.targetNamespace || '',
            // Filled in once every node is known.
            consumers: [],
            requiredBy: [],
            managedBy: '',
            manages: [],
            rank: 0,
        };

        if (GROUP[kind] === 'source') {
            var artifact = status.artifact || {};
            node.revision = artifact.revision || '';
            node.changedAt = time(artifact.lastUpdateTime);
            node.size = artifact.size || 0;
            node.url = spec.url || spec.endpoint || '';
            node.ref = sourceRef(kind, spec);
            if (kind === 'HelmChart') node.sourceKey = refKey(spec.sourceRef, ns);
        }

        if (kind === 'Kustomization') {
            node.revision = status.lastAppliedRevision || '';
            node.attempted = status.lastAttemptedRevision || '';
            node.path = spec.path || './';
            node.prune = spec.prune === true;
            node.sourceKey = refKey(spec.sourceRef, ns);
            node.dependsOn = (spec.dependsOn || []).map(function (d) {
                return keyOf('Kustomization', d.namespace || ns, d.name);
            });
            node.inventory = (dig(status, 'inventory.entries') || [])
                .map(function (e) {
                    return inventoryEntry(e.id);
                })
                .filter(Boolean);
        }

        if (kind === 'HelmRelease') {
            var chartSpec = dig(spec, 'chart.spec') || {};
            node.chart = chartSpec.chart || '';
            node.chartVersion = chartSpec.version || '';
            node.sourceKey = spec.chartRef ? refKey(spec.chartRef, ns) : refKey(chartSpec.sourceRef, ns);
            node.dependsOn = (spec.dependsOn || []).map(function (d) {
                return keyOf('HelmRelease', d.namespace || ns, d.name);
            });
            node.releaseName = spec.releaseName || (node.targetNamespace ? node.targetNamespace + '-' : '') + meta.name;
            node.history = (status.history || [])
                .map(function (h) {
                    return {
                        chart: h.chartName || node.chart,
                        version: h.chartVersion || '',
                        appVersion: h.appVersion || '',
                        status: h.status || '',
                        release: h.version || 0,
                        at: time(h.lastDeployed || h.firstDeployed),
                        digest: h.digest || '',
                    };
                })
                .sort(function (a, b) {
                    return b.at - a.at;
                });
            var latest = node.history[0];
            if (latest) {
                node.chart = latest.chart || node.chart;
                node.revision = latest.version;
                node.appVersion = latest.appVersion;
                node.changedAt = latest.at;
            }
            node.attempted = status.lastAttemptedRevision || '';
            node.failures = (status.installFailures || 0) + (status.upgradeFailures || 0);
        }

        if (kind === 'ImagePolicy') {
            var latestRef = status.latestRef;
            node.revision = latestRef ? latestRef.name + ':' + latestRef.tag : status.latestImage || '';
            node.sourceKey = refKey({ kind: 'ImageRepository', name: dig(spec, 'imageRepositoryRef.name'), namespace: dig(spec, 'imageRepositoryRef.namespace') }, ns);
        }
        if (kind === 'ImageRepository') {
            node.url = spec.image || '';
            node.tags = dig(status, 'lastScanResult.tagCount') || 0;
            node.changedAt = time(dig(status, 'lastScanResult.scanTime'));
        }
        if (kind === 'ImageUpdateAutomation') {
            node.sourceKey = refKey(spec.sourceRef, ns);
            node.revision = status.lastPushCommit ? String(status.lastPushCommit).slice(0, 7) : '';
            node.changedAt = time(status.lastPushTime);
        }
        return node;
    }

    // Everything that needs a person, worst first. Suspended objects are in
    // it, last: suspending is deliberate, but a suspension forgotten for a
    // month is how a cluster drifts from Git without anyone noticing.
    function attention(nodes) {
        var out = [];
        nodes.forEach(function (n) {
            if (n.group === 'notify') return;
            if (n.state === 'failed' || n.state === 'stalled' || n.state === 'waiting' || n.state === 'suspended') out.push(n);
            else if (n.state === 'progressing' && n.slow) out.push(n);
        });
        return out.sort(byState);
    }

    function byState(a, b) {
        return STATE_RANK[a.state] - STATE_RANK[b.state] || (a.group === b.group ? 0 : a.group === 'source' ? -1 : 1) || a.name.localeCompare(b.name);
    }

    // The column each node is drawn in on the delivery map: sources first,
    // then everything after whatever comes before it -- the Kustomization that
    // applied it, and the ones it depends on. Cycles (a mistake, but one Flux
    // reports rather than refuses) are cut where they are found.
    function rank(index) {
        var memo = {};
        var visiting = {};
        function r(key) {
            if (memo[key] !== undefined) return memo[key];
            var n = index[key];
            if (!n) return 0;
            if (n.group === 'source') return (memo[key] = 0);
            if (visiting[key]) return 1;
            visiting[key] = true;
            var best = 1;
            var before = n.dependsOn.slice();
            if (n.managedBy) before.push(n.managedBy);
            before.forEach(function (k) {
                if (index[k] && index[k].group === 'apply') best = Math.max(best, r(k) + 1);
            });
            visiting[key] = false;
            return (memo[key] = best);
        }
        Object.keys(index).forEach(function (k) {
            index[k].rank = r(k);
        });
    }

    var APPLIED_KIND = { Kustomization: 'kustomize.toolkit.fluxcd.io', HelmRelease: 'helm.toolkit.fluxcd.io' };

    // Turns the lists into the model. Pure: `now` is passed in so the same
    // lists always make the same model.
    function model(lists, now) {
        now = now || Date.now();
        var nodes = [];
        var present = {};
        Object.keys(KINDS).forEach(function (kind) {
            var items = lists[kind];
            if (!items) return;
            present[kind] = true;
            items.forEach(function (obj) {
                if (obj && obj.metadata && obj.metadata.name) nodes.push(build(kind, obj, now));
            });
        });

        var index = {};
        nodes.forEach(function (n) {
            index[n.key] = n;
        });

        // The HelmCharts helm-controller makes for each HelmRelease are an
        // implementation detail: a release is drawn reading from the
        // repository its chart comes from. One named by a chartRef stays.
        var generated = {};
        nodes.forEach(function (n) {
            if (n.kind !== 'HelmRelease') return;
            var hc = dig(n.obj, 'status.helmChart');
            if (hc && n.sourceKey.indexOf('HelmChart/') !== 0) {
                var parts = String(hc).split('/');
                generated[keyOf('HelmChart', parts[0], parts[1])] = n.key;
            }
        });

        nodes.forEach(function (n) {
            if (n.sourceKey && index[n.sourceKey]) index[n.sourceKey].consumers.push(n.key);
            n.dependsOn.forEach(function (k) {
                if (index[k]) index[k].requiredBy.push(n.key);
            });
            n.inventory.forEach(function (e) {
                var flux = APPLIED_KIND[e.kind] === e.group || (e.group === 'source.toolkit.fluxcd.io' && GROUP[e.kind] === 'source');
                if (!flux) return;
                var child = index[keyOf(e.kind, e.namespace, e.name)];
                if (child && child !== n) {
                    child.managedBy = n.key;
                    n.manages.push(child.key);
                }
            });
        });
        rank(index);

        var shown = nodes.filter(function (n) {
            return !generated[n.key];
        });
        var byKind = {};
        shown.forEach(function (n) {
            (byKind[n.kind] = byKind[n.kind] || []).push(n);
        });
        Object.keys(byKind).forEach(function (k) {
            byKind[k].sort(byState);
        });

        var counts = {};
        function count(group) {
            var c = { total: 0, ready: 0, failed: 0, waiting: 0, progressing: 0, suspended: 0, pending: 0 };
            shown.forEach(function (n) {
                if (group && n.group !== group) return;
                c.total++;
                if (n.state === 'ready' || n.state === 'static') c.ready++;
                else if (n.state === 'failed' || n.state === 'stalled') c.failed++;
                else c[n.state]++;
            });
            return c;
        }
        ['source', 'apply', 'image', 'notify'].forEach(function (g) {
            counts[g] = count(g);
        });
        counts.Kustomization = countOf(byKind.Kustomization);
        counts.HelmRelease = countOf(byKind.HelmRelease);

        // What the Kustomizations applied, by kind: the size of what Flux is
        // keeping in place.
        var managed = {};
        var managedTotal = 0;
        (byKind.Kustomization || []).forEach(function (n) {
            n.inventory.forEach(function (e) {
                managed[e.kind] = (managed[e.kind] || 0) + 1;
                managedTotal++;
            });
        });

        var namespaces = {};
        shown.forEach(function (n) {
            if (n.namespace) namespaces[n.namespace] = true;
        });

        var sig = JSON.stringify(
            shown.map(function (n) {
                return [n.key, n.state, n.revision, n.attempted, n.message, n.since, n.changedAt, n.inventory.length, n.history.length, n.suspended];
            }),
        );

        return {
            nodes: shown,
            all: nodes,
            index: index,
            byKind: byKind,
            present: present,
            installed: !!(present.Kustomization || present.GitRepository),
            counts: counts,
            attention: attention(shown),
            managed: managed,
            managedTotal: managedTotal,
            namespaces: Object.keys(namespaces).sort(),
            sig: sig,
            now: now,
        };
    }

    function countOf(list) {
        var c = { total: 0, ready: 0, failed: 0, waiting: 0, progressing: 0, suspended: 0, pending: 0 };
        (list || []).forEach(function (n) {
            c.total++;
            if (n.state === 'ready' || n.state === 'static') c.ready++;
            else if (n.state === 'failed' || n.state === 'stalled') c.failed++;
            else c[n.state]++;
        });
        return c;
    }

    // ----- what happened -----------------------------------------------------

    // Every dated thing the objects remember, as one list of moments, newest
    // first: a source taking a new revision, a release deployed or failing,
    // a Kustomization changing state. Kubernetes keeps its Events for an hour;
    // these stay as long as the objects do, which is what lets the timeline go
    // back a week.
    function moments(m, since) {
        var out = [];
        m.nodes.forEach(function (n) {
            if (n.group === 'source' && n.changedAt) {
                out.push({ at: n.changedAt, node: n, tone: 'ok', lane: 'source', what: 'fetched ' + shortRev(n.revision) });
            }
            if (n.kind === 'HelmRelease') {
                n.history.forEach(function (h, i) {
                    if (!h.at) return;
                    var failed = h.status === 'failed';
                    var prev = n.history[i + 1];
                    var verb = !prev ? 'installed' : prev.version === h.version ? 'redeployed' : 'upgraded to';
                    out.push({
                        at: h.at,
                        node: n,
                        tone: failed ? 'error' : 'ok',
                        lane: 'apply',
                        what: (failed ? 'failed ' : verb + ' ') + h.chart + ' ' + h.version,
                    });
                });
            }
            if (n.kind === 'Kustomization' && n.since) {
                var ok = n.state === 'ready';
                out.push({
                    at: n.since,
                    node: n,
                    tone: n.tone === 'ok' ? 'ok' : n.tone === 'muted' ? 'muted' : n.tone,
                    lane: 'apply',
                    what: ok ? 'applied ' + shortRev(n.revision) : n.label.toLowerCase() + (n.reason ? ' · ' + n.reason : ''),
                });
            }
            if (n.kind === 'ImageUpdateAutomation' && n.changedAt) {
                out.push({ at: n.changedAt, node: n, tone: 'ok', lane: 'image', what: 'pushed ' + n.revision });
            }
        });
        return out
            .filter(function (x) {
                return !since || x.at >= since;
            })
            .sort(function (a, b) {
                return b.at - a.at;
            });
    }

    // Flux's own Events, newest first. Only the ones about Flux objects; the
    // controllers write one on every change of state and on every failure.
    function fluxEvents(events) {
        return (events || [])
            .filter(function (e) {
                var api = dig(e, 'involvedObject.apiVersion') || '';
                return /fluxcd\.io\//.test(api);
            })
            .map(function (e) {
                var io = e.involvedObject || {};
                return {
                    key: keyOf(io.kind, io.namespace || '', io.name),
                    kind: io.kind,
                    name: io.name,
                    namespace: io.namespace || '',
                    warning: e.type === 'Warning',
                    reason: e.reason || '',
                    message: e.message || e.note || '',
                    count: e.count || (e.series && e.series.count) || 1,
                    at: time(e.lastTimestamp || e.eventTime || (e.series && e.series.lastObservedTime) || e.firstTimestamp || dig(e, 'metadata.creationTimestamp')),
                };
            })
            .sort(function (a, b) {
                return b.at - a.at;
            });
    }

    // Flux's own controllers, from their Deployments.
    function controllers(deployments) {
        return (deployments || [])
            .map(function (d) {
                var meta = d.metadata || {};
                var labels = meta.labels || {};
                var containers = dig(d, 'spec.template.spec.containers') || [];
                var image = (containers[0] && containers[0].image) || '';
                var tag = /:([^:@/]+)(@|$)/.exec(image);
                var want = dig(d, 'spec.replicas');
                if (want === undefined) want = 1;
                var ready = dig(d, 'status.readyReplicas') || 0;
                return {
                    name: meta.name,
                    namespace: meta.namespace || '',
                    version: labels['app.kubernetes.io/version'] || (tag ? tag[1] : ''),
                    ready: ready,
                    want: want,
                    tone: want === 0 ? 'muted' : ready >= want ? 'ok' : ready > 0 ? 'warn' : 'error',
                    obj: d,
                };
            })
            .sort(function (a, b) {
                return a.name.localeCompare(b.name);
            });
    }

    // The Flux release, from the distribution label the bootstrap puts on its
    // namespace's controllers.
    function fluxVersion(deployments) {
        for (var i = 0; i < (deployments || []).length; i++) {
            var labels = dig(deployments[i], 'metadata.labels') || {};
            if (labels['app.kubernetes.io/version'] && labels['app.kubernetes.io/part-of'] === 'flux') return labels['app.kubernetes.io/version'];
        }
        return '';
    }

    // ----- reading it ----------------------------------------------------------

    // A kind the cluster does not serve is an empty list, not a failure: most
    // clusters have no image automation, some have no Helm.
    function soft(promise) {
        return promise.then(
            function (items) {
                return items || [];
            },
            function () {
                return null;
            },
        );
    }

    function load(sdk, opts) {
        opts = opts || {};
        var kinds = Object.keys(KINDS);
        var reads = kinds.map(function (k) {
            return soft(sdk.list({ kind: KINDS[k], namespace: '' }));
        });
        reads.push(soft(sdk.list({ kind: 'deployments', namespace: '', selector: 'app.kubernetes.io/part-of=flux' })));
        reads.push(opts.events ? soft(sdk.list({ kind: 'events', namespace: '' })) : Promise.resolve(null));
        return Promise.all(reads).then(function (results) {
            var lists = {};
            kinds.forEach(function (k, i) {
                if (results[i]) lists[k] = results[i];
            });
            var m = model(lists, Date.now());
            var deployments = results[kinds.length] || [];
            m.controllers = controllers(deployments);
            m.version = fluxVersion(deployments);
            m.fluxNamespace = m.controllers[0] ? m.controllers[0].namespace : '';
            m.events = results[kinds.length + 1] ? fluxEvents(results[kinds.length + 1]) : null;
            m.sig +=
                JSON.stringify(
                    m.controllers.map(function (c) {
                        return [c.name, c.ready, c.want, c.version];
                    }),
                ) + (m.events ? m.events.length + ':' + (m.events[0] ? m.events[0].at : 0) : '');
            return m;
        });
    }

    // ----- what to do about it --------------------------------------------------

    function ref(node) {
        return { kind: node.appKind, namespace: node.namespace, name: node.name };
    }

    // Which manifest action does what, for a node. Null when the kind has none.
    function actionId(node, what) {
        var k = ACTION_KEY[node.kind];
        return k ? what + '-' + k : null;
    }

    // One line saying what a node is, for a list.
    function describe(node, index) {
        if (node.kind === 'Kustomization') {
            var src = index[node.sourceKey];
            return (src ? src.name : node.sourceKey.split('/').pop() || '?') + ' · ' + node.path;
        }
        if (node.kind === 'HelmRelease') return (node.chart || 'chart') + (node.revision ? ' ' + node.revision : node.chartVersion ? ' ' + node.chartVersion : '');
        if (node.group === 'source') return urlLabel(node.url) + (node.ref ? ' · ' + node.ref : '');
        return node.revision || '';
    }

    window.Flux = {
        KINDS: KINDS,
        GROUP: GROUP,
        SHORT: SHORT,
        OPENABLE: OPENABLE,
        STATE_RANK: STATE_RANK,
        STATE_TONE: STATE_TONE,
        STATE_LABEL: STATE_LABEL,
        dig: dig,
        time: time,
        condition: condition,
        duration: duration,
        durationText: durationText,
        shortRev: shortRev,
        urlLabel: urlLabel,
        keyOf: keyOf,
        stateOf: stateOf,
        inventoryEntry: inventoryEntry,
        model: model,
        moments: moments,
        fluxEvents: fluxEvents,
        controllers: controllers,
        load: load,
        ref: ref,
        actionId: actionId,
        describe: describe,
        byState: byState,
    };
})();

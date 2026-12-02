// Flux's own controllers: one card each, saying whether it is up, how much of
// Flux depends on it and how that part is doing, its pods with their restarts
// and logs, what it runs and with which settings, and -- with a Prometheus --
// what it costs in CPU and memory.
(function () {
    'use strict';

    var sdk = window.k8sdockside;
    var F = window.Flux;
    var K = window.FluxKit;
    var el = K.el;
    var add = K.add;

    var POLL = 5000;
    var CHARTS_EVERY = 60000;
    var FALLBACK = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'];

    // Which kinds each controller reconciles.
    var OWNS = {
        'source-controller': ['GitRepository', 'OCIRepository', 'HelmRepository', 'HelmChart', 'Bucket'],
        'kustomize-controller': ['Kustomization'],
        'helm-controller': ['HelmRelease'],
        'notification-controller': ['Alert', 'Provider', 'Receiver'],
        'image-reflector-controller': ['ImageRepository', 'ImagePolicy'],
        'image-automation-controller': ['ImageUpdateAutomation'],
    };
    var WHAT = {
        'source-controller': 'Fetches Git, OCI, Helm and bucket sources and serves them to the others as artifacts.',
        'kustomize-controller': 'Builds and applies Kustomizations, prunes what left Git, and checks health.',
        'helm-controller': 'Installs, upgrades, tests and rolls back Helm releases.',
        'notification-controller': 'Sends Flux’s events to Slack, Teams and others, and takes webhooks in.',
        'image-reflector-controller': 'Scans image registries for tags and picks the latest by policy.',
        'image-automation-controller': 'Writes new image tags back to Git.',
    };

    var state = { ctx: null, model: null, pods: {}, panel: null, sig: '' };

    var $ = function (id) {
        return document.getElementById(id);
    };

    function fail(err) {
        $('error').textContent = (err && err.message) || String(err);
        $('error').hidden = false;
    }

    function colour(i) {
        return 'var(--chart-' + Math.min(i + 1, 8) + ', ' + FALLBACK[Math.min(i, 7)] + ')';
    }

    function selectorOf(d) {
        var labels = F.dig(d, 'spec.selector.matchLabels') || {};
        return Object.keys(labels)
            .map(function (k) {
                return k + '=' + labels[k];
            })
            .join(',');
    }

    function podsOf(c) {
        return state.pods[c.namespace + '/' + c.name] || [];
    }

    function restarts(pod) {
        return (F.dig(pod, 'status.containerStatuses') || []).reduce(function (n, s) {
            return n + (s.restartCount || 0);
        }, 0);
    }

    function podReady(pod) {
        var list = F.dig(pod, 'status.containerStatuses') || [];
        return list.length > 0 && list.every(function (s) {
            return s.ready;
        });
    }

    function lastTermination(pod) {
        var list = F.dig(pod, 'status.containerStatuses') || [];
        for (var i = 0; i < list.length; i++) {
            var t = F.dig(list[i], 'lastState.terminated');
            if (t) return t;
        }
        return null;
    }

    // ----- one controller ------------------------------------------------------

    function card(c, m) {
        var short = c.name.replace(/-controller$/, '');
        var box = el('section', 'card controller-card ' + c.tone);
        var head = el('div', 'controller-head');
        var ring = K.ring(
            [
                { tone: c.tone === 'ok' ? 'ok' : 'error', count: c.ready, label: 'Ready' },
                { tone: 'muted', count: Math.max(0, c.want - c.ready), label: 'Not ready' },
            ],
            Math.max(1, c.want),
            { size: 56, stroke: 6, center: c.ready + '/' + c.want },
        );
        var title = el('div', 'controller-title');
        add(title, el('h2', '', short), el('p', 'faint small', WHAT[c.name] || ''));
        var tags = el('div', 'controller-tags');
        if (c.version) tags.appendChild(el('code', 'rev', c.version));
        tags.appendChild(K.chip(c.tone === 'ok' ? 'Running' : c.want === 0 ? 'Scaled to zero' : c.ready ? 'Degraded' : 'Down', c.tone, c.tone === 'ok' ? 'check' : 'alert'));
        add(head, ring, title, tags);
        box.appendChild(head);

        // What depends on it, and how that part of Flux is doing.
        var owns = OWNS[c.name] || [];
        var nodes = [];
        owns.forEach(function (k) {
            nodes = nodes.concat(m.byKind[k] || []);
        });
        if (owns.length) {
            var load = el('div', 'controller-load');
            var counts = { error: 0, warn: 0, info: 0, paused: 0, muted: 0, ok: 0 };
            nodes.forEach(function (n) {
                counts[n.tone] = (counts[n.tone] || 0) + 1;
            });
            var bar = el('div', 'statebar-bar small-bar');
            ['error', 'warn', 'info', 'paused', 'muted', 'ok'].forEach(function (t) {
                if (!counts[t]) return;
                var seg = el('i', 'seg ' + t);
                seg.style.flexGrow = String(counts[t]);
                bar.appendChild(seg);
            });
            if (!nodes.length) bar.appendChild(el('i', 'seg muted'));
            var words = el('div', 'small');
            add(words, el('strong', '', K.plural(nodes.length, 'object')), el('span', 'faint', ' reconciled'), counts.error ? el('span', 'error-text', ' · ' + counts.error + ' failing') : null, counts.warn ? el('span', 'warn-text', ' · ' + counts.warn + ' waiting') : null);
            add(load, words, bar);
            box.appendChild(load);
            if (c.tone !== 'ok' && nodes.length) {
                box.appendChild(el('p', 'detail-message error', 'While it is down, none of these ' + nodes.length + ' are reconciled: changes in Git wait, and drift is not put back.'));
            }
        }

        // Its pods.
        var pods = podsOf(c);
        var list = el('div', 'pods');
        pods.forEach(function (pod) {
            var ready = podReady(pod);
            var n = restarts(pod);
            var row = el('div', 'pod');
            var term = lastTermination(pod);
            add(
                row,
                el('i', 'dot ' + (ready ? 'ok' : 'error')),
                el('span', 'mono pod-name', pod.metadata.name),
                n ? K.chip(K.plural(n, 'restart'), n > 3 ? 'error' : 'warn', 'refresh', term ? 'Last: ' + (term.reason || '') + (term.exitCode !== undefined ? ' (exit ' + term.exitCode + ')' : '') : '') : el('span', 'faint small', 'no restarts'),
                el('span', 'faint small', K.age(F.time(pod.metadata.creationTimestamp)).replace(' ago', '') + ' old'),
            );
            var logs = K.button('Logs', 'small', 'activity', function () {
                sdk.logs({ kind: 'pods', namespace: pod.metadata.namespace, name: pod.metadata.name }).catch(fail);
            });
            var openPod = K.button('', 'small icon-only', 'open', function () {
                sdk.open({ kind: 'pods', namespace: pod.metadata.namespace, name: pod.metadata.name }).catch(fail);
            });
            openPod.title = 'Open the pod';
            openPod.setAttribute('aria-label', 'Open ' + pod.metadata.name);
            add(row, el('span', 'pod-buttons'));
            add(row.lastChild, logs, openPod);
            list.appendChild(row);
        });
        if (!pods.length) list.appendChild(el('p', 'quiet small', 'No pods.'));
        box.appendChild(list);

        // What it runs, and how.
        var container = (F.dig(c.obj, 'spec.template.spec.containers') || [])[0] || {};
        var facts = el('dl', 'facts');
        var fact = function (label, value) {
            if (!value) return;
            add(facts, el('dt', '', label), add(el('dd', ''), value));
        };
        fact('Image', el('span', 'mono wrap', container.image || ''));
        var res = container.resources || {};
        var r = [];
        if (res.requests) r.push('requests ' + [res.requests.cpu, res.requests.memory].filter(Boolean).join(' / '));
        if (res.limits) r.push('limits ' + [res.limits.cpu, res.limits.memory].filter(Boolean).join(' / '));
        fact('Resources', r.join(' · '));
        var flags = (container.args || []).filter(function (a) {
            return /^--(concurrent|requeue-dependency|log-level|watch-all-namespaces|no-cross-namespace-refs|default-service-account|helm-cache-max-size|feature-gates|kube-api-qps|kube-api-burst)/.test(a);
        });
        if (flags.length) {
            var chips = el('div', 'chips');
            flags.forEach(function (f) {
                chips.appendChild(el('code', 'rev', f.replace(/^--/, '')));
            });
            fact('Settings', chips);
        }
        box.appendChild(facts);

        // Its own CPU and memory, when Prometheus has them.
        var sparks = el('div', 'controller-sparks');
        (state.panel && state.panel.charts ? state.panel.charts : [])
            .filter(function (ch) {
                return /^controller-/.test(ch.id);
            })
            .forEach(function (ch) {
                var mine = ch.series.filter(function (s) {
                    return s.name.indexOf(c.name + '-') === 0;
                });
                if (!mine.length) return;
                var slot = el('div', 'spark');
                slot.appendChild(el('span', 'faint small', ch.label));
                slot.appendChild(K.lineChart({ label: ch.label, unit: ch.unit, series: mine, error: '' }, { width: 220, height: 70, colour: colour }));
                sparks.appendChild(slot);
            });
        if (sparks.childNodes.length) box.appendChild(sparks);

        var foot = el('div', 'row-buttons');
        add(
            foot,
            K.button('Open the Deployment', 'small ghost', 'open', function () {
                sdk.open({ kind: 'deployments', namespace: c.namespace, name: c.name }).catch(fail);
            }),
        );
        box.appendChild(foot);
        return box;
    }

    function draw() {
        var m = state.model;
        var box = $('cards');
        box.textContent = '';
        if (!m.controllers.length) {
            var empty = el('div', 'empty');
            add(empty, K.icon('server'), el('p', '', 'No Deployments labelled app.kubernetes.io/part-of=flux. Flux may run under other labels, or its controllers may be outside this cluster.'));
            box.appendChild(empty);
            return;
        }
        var versions = {};
        m.controllers.forEach(function (c) {
            if (c.version) versions[c.version] = true;
        });
        var down = m.controllers.filter(function (c) {
            return c.tone !== 'ok' && c.want > 0;
        });
        var sub = $('subtitle');
        sub.textContent =
            (down.length ? K.plural(down.length, 'controller is', 'controllers are') + ' not ready. ' : 'All ' + m.controllers.length + ' controllers are ready. ') +
            (Object.keys(versions).length > 1 ? 'They run different versions (' + Object.keys(versions).join(', ') + '), which usually means an upgrade stopped half way.' : m.version ? 'Flux ' + m.version + ' in ' + m.fluxNamespace + '.' : '');
        m.controllers
            .slice()
            .sort(function (a, b) {
                return (a.tone === 'ok' ? 1 : 0) - (b.tone === 'ok' ? 1 : 0) || a.name.localeCompare(b.name);
            })
            .forEach(function (c) {
                box.appendChild(card(c, m));
            });
    }

    function drawCharts() {
        var box = $('charts');
        var panel = state.panel;
        var charts = panel && panel.source && panel.source.available
            ? panel.charts.filter(function (c) {
                  return /^controller-/.test(c.id);
              })
            : [];
        if (!charts.length) {
            box.hidden = true;
            return;
        }
        box.hidden = false;
        box.textContent = '';
        var head = el('div', 'card-head');
        add(head, K.icon('chart'), el('h2', '', 'What the controllers use'), el('span', 'faint small', 'the last ' + Math.round(panel.range / 60) + ' hours, by controller'));
        box.appendChild(head);
        var grid = el('div', 'charts two');
        var w = Math.max(260, Math.floor((box.clientWidth - 90) / 2));
        charts.forEach(function (c) {
            // Named by controller, not by pod: the hash in a pod's name says
            // nothing a person needs here.
            c = Object.assign({}, c, {
                series: c.series.map(function (x) {
                    return { name: x.name.replace(/^(.*-controller)-[a-z0-9]+-[a-z0-9]+$/, '$1'), points: x.points };
                }),
            });
            var slot = el('div', 'chart');
            add(slot, el('h3', 'chart-title', c.label), c.description ? el('p', 'chart-desc', c.description) : null, K.lineChart(c, { width: w, height: 150, colour: colour }));
            grid.appendChild(slot);
        });
        box.appendChild(grid);
    }

    function tick() {
        return F.load(sdk).then(function (m) {
            $('error').hidden = true;
            state.model = m;
            return Promise.all(
                m.controllers.map(function (c) {
                    var sel = selectorOf(c.obj);
                    if (!sel) return null;
                    return sdk.list({ kind: 'pods', namespace: c.namespace, selector: sel }).then(
                        function (pods) {
                            state.pods[c.namespace + '/' + c.name] = pods;
                        },
                        function () {
                            state.pods[c.namespace + '/' + c.name] = [];
                        },
                    );
                }),
            ).then(function () {
                var sig =
                    m.sig +
                    JSON.stringify(
                        Object.keys(state.pods).map(function (k) {
                            return state.pods[k].map(function (p) {
                                return [p.metadata.name, podReady(p), restarts(p)];
                            });
                        }),
                    );
                if (sig === state.sig) return;
                state.sig = sig;
                draw();
            });
        });
    }

    sdk.ready()
        .then(function (context) {
            state.ctx = context;
            var loop = function () {
                (document.visibilityState === 'hidden' ? Promise.resolve() : tick().catch(fail)).then(function () {
                    setTimeout(loop, POLL);
                });
            };
            loop();
            var charts = function () {
                if (!sdk.charts) return;
                sdk.charts({ minutes: 360 })
                    .then(function (panel) {
                        state.panel = panel;
                        state.sig = '';
                        drawCharts();
                        if (state.model) draw();
                    })
                    .catch(function () {})
                    .then(function () {
                        setTimeout(charts, CHARTS_EVERY);
                    });
            };
            charts();
        })
        .catch(fail);
})();

// The Kustomizations, Helm releases and Sources views: every object of the
// kind as a row that says what it is doing, not just its fields -- what it
// applied and how much, which chart version is out and how the last releases
// went, how long ago a source last changed -- with its buttons on the row and
// the same buttons for a whole selection at once.
(function () {
    'use strict';

    var sdk = window.k8sdockside;
    var F = window.Flux;
    var K = window.FluxKit;
    var el = K.el;
    var add = K.add;

    var POLL = 5000;
    var STATES = [
        { id: 'failing', label: 'Failing', tone: 'error', match: ['failed', 'stalled'] },
        { id: 'waiting', label: 'Waiting', tone: 'warn', match: ['waiting'] },
        { id: 'progressing', label: 'Reconciling', tone: 'info', match: ['progressing'] },
        { id: 'suspended', label: 'Suspended', tone: 'paused', match: ['suspended'] },
        { id: 'pending', label: 'Not reconciled yet', tone: 'muted', match: ['pending'] },
        { id: 'ready', label: 'Ready', tone: 'ok', match: ['ready', 'static'] },
    ];

    // What each view lists, how it reads, and what it draws above its rows.
    var VIEWS = {
        kustomizations: {
            title: 'Kustomizations',
            subtitle: 'Each one applies a path from a source to the cluster, and keeps it there.',
            kinds: ['Kustomization'],
            sorts: [
                ['state', 'Worst first'],
                ['name', 'Name'],
                ['size', 'Most applied'],
                ['changed', 'Changed lately'],
            ],
        },
        helmreleases: {
            title: 'Helm releases',
            subtitle: 'Each one installs a chart and keeps the release at the version and values in Git.',
            kinds: ['HelmRelease'],
            sorts: [
                ['state', 'Worst first'],
                ['name', 'Name'],
                ['changed', 'Released lately'],
                ['chart', 'Chart'],
            ],
        },
        sources: {
            title: 'Sources',
            subtitle: 'Where Flux fetches from: Git repositories, OCI artifacts, Helm repositories and buckets.',
            kinds: ['GitRepository', 'OCIRepository', 'HelmRepository', 'Bucket'],
            sorts: [
                ['state', 'Worst first'],
                ['name', 'Name'],
                ['changed', 'Changed lately'],
                ['feeds', 'Most read'],
            ],
        },
    };

    var state = { ctx: null, view: null, viewId: '', model: null, sig: '', q: '', ns: '', filter: '', sort: 'state', selected: {}, busy: {}, notice: '' };

    var $ = function (id) {
        return document.getElementById(id);
    };

    function fail(err) {
        $('error').textContent = (err && err.message) || String(err);
        $('error').hidden = false;
    }

    function open(n) {
        sdk.open(F.ref(n)).catch(fail);
    }

    function onMap(n) {
        var go = function () {
            sdk.openView('map').catch(fail);
        };
        if (sdk.storage) sdk.storage.set('map.selected', n.key).then(go, go);
        else go();
    }

    function stateOf(n) {
        for (var i = 0; i < STATES.length; i++) if (STATES[i].match.indexOf(n.state) >= 0) return STATES[i].id;
        return 'pending';
    }

    function all() {
        var m = state.model;
        if (!m) return [];
        var out = [];
        state.view.kinds.forEach(function (k) {
            out = out.concat(m.byKind[k] || []);
        });
        return out;
    }

    function shown() {
        var q = state.q.trim().toLowerCase();
        var list = all().filter(function (n) {
            if (state.ns && n.namespace !== state.ns) return false;
            if (state.filter && stateOf(n) !== state.filter) return false;
            if (q) {
                var hay = [n.name, n.namespace, n.path, n.chart, n.url, n.revision, n.kind].join(' ').toLowerCase();
                if (hay.indexOf(q) < 0) return false;
            }
            return true;
        });
        var by = {
            state: F.byState,
            name: function (a, b) {
                return a.name.localeCompare(b.name) || a.namespace.localeCompare(b.namespace);
            },
            size: function (a, b) {
                return b.inventory.length - a.inventory.length;
            },
            changed: function (a, b) {
                return (b.changedAt || b.since) - (a.changedAt || a.since);
            },
            chart: function (a, b) {
                return (a.chart || '').localeCompare(b.chart || '') || a.name.localeCompare(b.name);
            },
            feeds: function (a, b) {
                return b.consumers.length - a.consumers.length;
            },
        }[state.sort];
        return list.sort(by || F.byState);
    }

    // ----- above the rows --------------------------------------------------------

    function drawSummary() {
        var box = $('summary');
        box.textContent = '';
        var list = all();
        var counts = {};
        list.forEach(function (n) {
            var s = stateOf(n);
            counts[s] = (counts[s] || 0) + 1;
        });
        var bar = el('div', 'card summary-states');
        var head = el('div', 'card-head');
        add(head, K.icon('check'), el('h2', '', 'State'), el('span', 'count', String(list.length)));
        bar.appendChild(head);
        var ready = (counts.ready || 0);
        var body = el('div', 'state-body');
        body.appendChild(
            K.ring(
                STATES.map(function (s) {
                    return { tone: s.tone, count: counts[s.id] || 0, label: s.label };
                }),
                list.length,
                { size: 84, stroke: 8, center: list.length ? Math.round((ready / list.length) * 100) + '%' : '–', sub: 'ready' },
            ),
        );
        bar.appendChild(body);
        body.appendChild(
            K.stateBar(
                STATES.map(function (s) {
                    return { id: s.id, label: s.label, tone: s.tone, count: counts[s.id] || 0 };
                }),
                state.filter,
                function (id) {
                    state.filter = id;
                    drawSummary();
                    drawRows();
                },
            ),
        );
        body.lastChild.appendChild(el('p', 'quiet small', state.filter ? 'Showing only ' + label(state.filter).toLowerCase() + '. Click it again to show all.' : 'Click a state to show only those.'));
        box.appendChild(bar);

        var chart = el('div', 'card summary-chart');
        box.appendChild(chart);
        var width = Math.max(260, (chart.clientWidth || 520) - 34);
        if (state.viewId === 'kustomizations') drawSizes(chart, list);
        else if (state.viewId === 'helmreleases') drawReleases(chart, list, width);
        else drawFreshness(chart, list);
    }

    function label(id) {
        for (var i = 0; i < STATES.length; i++) if (STATES[i].id === id) return STATES[i].label;
        return id;
    }

    function drawSizes(box, list) {
        var head = el('div', 'card-head');
        var total = list.reduce(function (n, x) {
            return n + x.inventory.length;
        }, 0);
        add(head, K.icon('layers'), el('h2', '', 'What each one keeps in place'), el('span', 'count', K.plural(total, 'object')));
        box.appendChild(head);
        var big = list
            .filter(function (n) {
                return n.inventory.length;
            })
            .sort(function (a, b) {
                return b.inventory.length - a.inventory.length;
            })
            .slice(0, 6);
        if (!big.length) {
            box.appendChild(el('p', 'quiet', 'Nothing applied yet.'));
            return;
        }
        box.appendChild(
            K.barList(
                big.map(function (n) {
                    return {
                        label: n.name,
                        value: n.inventory.length,
                        tone: n.tone,
                        title: n.namespace + '/' + n.name + ' · ' + n.label,
                        onPick: function () {
                            open(n);
                        },
                    };
                }),
            ),
        );
    }

    // Every release's history, as releases a day over the last month: a quiet
    // month and a week of failed upgrades look different at a glance.
    function drawReleases(box, list, width) {
        var head = el('div', 'card-head');
        add(head, K.icon('chart'), el('h2', '', 'Releases, last 30 days'));
        box.appendChild(head);
        var DAY = 86400e3;
        var today = new Date();
        today.setHours(0, 0, 0, 0);
        var start = today.getTime() - 29 * DAY;
        var bins = [];
        for (var i = 0; i < 30; i++) bins.push({ at: start + i * DAY, ok: 0, failed: 0 });
        var total = 0;
        var failed = 0;
        list.forEach(function (n) {
            n.history.forEach(function (h) {
                if (!h.at || h.at < start) return;
                var b = bins[Math.min(29, Math.floor((h.at - start) / DAY))];
                if (h.status === 'failed') {
                    b.failed++;
                    failed++;
                } else b.ok++;
                total++;
            });
        });
        head.appendChild(el('span', 'count', K.plural(total, 'release') + (failed ? ' · ' + failed + ' failed' : '')));
        box.appendChild(
            K.columns(
                bins.map(function (b) {
                    return {
                        at: b.at,
                        parts: [
                            { tone: 'ok', count: b.ok, label: 'released' },
                            { tone: 'error', count: b.failed, label: 'failed' },
                        ],
                    };
                }),
                {
                    width: width,
                    height: 110,
                    label: 'Helm releases a day over the last 30 days',
                    tick: function (b, i) {
                        return i % 7 === 1 ? new Date(b.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
                    },
                },
            ),
        );
    }

    // How long since each source last took a new revision. A source that
    // follows a busy branch changes daily; one that has not changed in months
    // may be pointing at the wrong place.
    function drawFreshness(box, list) {
        var head = el('div', 'card-head');
        add(head, K.icon('clock'), el('h2', '', 'Since each last changed'));
        box.appendChild(head);
        var dated = list
            .filter(function (n) {
                return n.changedAt;
            })
            .sort(function (a, b) {
                return a.changedAt - b.changedAt;
            })
            .slice(0, 7);
        if (!dated.length) {
            box.appendChild(el('p', 'quiet', 'No source has fetched anything yet.'));
            return;
        }
        var now = Date.now();
        // On a log scale, so a minute and a month both get a readable bar.
        var span = function (n) {
            return Math.log10(Math.max(60e3, now - n.changedAt) / 60e3) + 1;
        };
        box.appendChild(
            K.barList(
                dated.map(function (n) {
                    return {
                        label: n.name,
                        value: span(n),
                        tone: n.tone,
                        title: F.SHORT[n.kind] + ' · ' + n.label,
                        onPick: function () {
                            open(n);
                        },
                        text: K.age(n.changedAt, now).replace(' ago', ''),
                    };
                }),
            ),
        );
    }

    // ----- the bulk bar --------------------------------------------------------

    function selectedNodes() {
        var m = state.model;
        return Object.keys(state.selected)
            .map(function (k) {
                return m && m.index[k];
            })
            .filter(Boolean);
    }

    function bulk(what, nodes, label) {
        if (!nodes.length) return;
        K.runAll(sdk, what, nodes)
            .then(function (r) {
                if (r.declined && !r.done) return;
                state.notice =
                    label +
                    ' ' +
                    K.plural(r.done, 'object') +
                    '.' +
                    (r.failed.length
                        ? ' ' +
                          r.failed
                              .map(function (f) {
                                  return f.name + ': ' + f.error;
                              })
                              .join('; ')
                        : '');
                state.selected = {};
                drawBulk();
                drawRows();
                setTimeout(function () {
                    state.notice = '';
                    drawBulk();
                }, 8000);
            })
            .catch(fail);
    }

    function drawBulk() {
        var box = $('bulk');
        box.textContent = '';
        if (state.notice) box.appendChild(el('span', 'notice', state.notice));
        var sel = selectedNodes();
        var list = all();
        if (sel.length) {
            box.appendChild(el('span', 'bulk-count', sel.length + ' selected'));
            var reconcilable = sel.filter(function (n) {
                return !n.suspended;
            });
            if (reconcilable.length)
                box.appendChild(
                    K.button('Reconcile', 'small primary', 'refresh', function () {
                        bulk('reconcile', reconcilable, 'Asked Flux to reconcile');
                    }),
                );
            if (reconcilable.length)
                box.appendChild(
                    K.button('Suspend', 'small', 'pause', function () {
                        bulk('suspend', reconcilable, 'Suspended');
                    }),
                );
            var paused = sel.filter(function (n) {
                return n.suspended;
            });
            if (paused.length)
                box.appendChild(
                    K.button('Resume', 'small', 'play', function () {
                        bulk('resume', paused, 'Resumed');
                    }),
                );
            box.appendChild(
                K.button('Clear', 'small ghost', 'close', function () {
                    state.selected = {};
                    drawBulk();
                    drawRows();
                }),
            );
            return;
        }
        var active = list.filter(function (n) {
            return !n.suspended;
        });
        var failing = list.filter(function (n) {
            return n.state === 'failed' || n.state === 'stalled';
        });
        var suspended = list.filter(function (n) {
            return n.suspended;
        });
        if (failing.length)
            box.appendChild(
                K.button('Reconcile the ' + failing.length + ' failing', 'small', 'refresh', function () {
                    bulk('reconcile', failing, 'Asked Flux to reconcile');
                }),
            );
        if (suspended.length)
            box.appendChild(
                K.button('Resume the ' + suspended.length + ' suspended', 'small', 'play', function () {
                    bulk('resume', suspended, 'Resumed');
                }),
            );
        if (active.length)
            box.appendChild(
                K.button('Reconcile all ' + active.length, 'small primary', 'refresh', function () {
                    bulk('reconcile', active, 'Asked Flux to reconcile');
                }),
            );
    }

    // ----- the rows ----------------------------------------------------------------

    function act(n, what, verb) {
        var id = F.actionId(n, what);
        if (!id) return;
        state.busy[n.key] = true;
        drawRows();
        K.run(sdk, id, n)
            .then(function (done) {
                if (done) {
                    state.notice = verb + ' ' + n.name + '.';
                    drawBulk();
                    setTimeout(function () {
                        state.notice = '';
                        drawBulk();
                    }, 6000);
                }
            })
            .catch(fail)
            .then(function () {
                delete state.busy[n.key];
                drawRows();
            });
    }

    function buttons(n) {
        var row = el('div', 'row-buttons');
        if (state.busy[n.key]) {
            row.appendChild(el('span', 'faint small', 'Waiting for your answer…'));
            return row;
        }
        if (n.suspended) {
            row.appendChild(
                K.button('Resume', 'small primary', 'play', function () {
                    act(n, 'resume', 'Resumed');
                }),
            );
        } else {
            if (n.kind === 'HelmRelease' && n.state === 'stalled')
                row.appendChild(
                    K.button('Reset', 'small primary', 'undo', function () {
                        act(n, 'reset', 'Asked Flux to retry');
                    }),
                );
            row.appendChild(
                K.button('Reconcile', 'small' + (n.state === 'failed' ? ' primary' : ''), 'refresh', function () {
                    act(n, 'reconcile', 'Asked Flux to reconcile');
                }),
            );
            var pause = K.button('', 'small icon-only', 'pause', function () {
                act(n, 'suspend', 'Suspended');
            });
            pause.title = 'Suspend';
            pause.setAttribute('aria-label', 'Suspend ' + n.name);
            row.appendChild(pause);
        }
        var map = K.button('', 'small icon-only', 'graph', function () {
            onMap(n);
        });
        map.title = 'Show on the delivery map';
        map.setAttribute('aria-label', 'Show ' + n.name + ' on the delivery map');
        row.appendChild(map);
        return row;
    }

    function check(n) {
        var box = el('input', 'row-check');
        box.type = 'checkbox';
        box.checked = !!state.selected[n.key];
        box.setAttribute('aria-label', 'Select ' + n.name);
        box.addEventListener('change', function () {
            if (box.checked) state.selected[n.key] = true;
            else delete state.selected[n.key];
            box.closest('.row').classList.toggle('picked', box.checked);
            drawBulk();
        });
        return box;
    }

    function nameBlock(n, sub) {
        var main = el('div', 'row-main');
        var line = el('div', 'row-name');
        var name = K.link(n.name, function () {
            open(n);
        });
        add(line, name, el('span', 'faint', ' ' + (state.viewId === 'sources' ? F.SHORT[n.kind] + ' · ' : '') + n.namespace));
        main.appendChild(line);
        if (sub) main.appendChild(sub);
        return main;
    }

    // What a Kustomization applied, as one bar split by kind.
    function inventoryBar(n) {
        var box = el('div', 'inv');
        if (!n.inventory.length) {
            box.appendChild(el('span', 'faint small', 'nothing applied'));
            return box;
        }
        var byKind = {};
        n.inventory.forEach(function (e) {
            byKind[e.kind] = (byKind[e.kind] || 0) + 1;
        });
        var kinds = Object.keys(byKind).sort(function (a, b) {
            return byKind[b] - byKind[a];
        });
        var bar = el('div', 'inv-bar');
        kinds.forEach(function (k, i) {
            var seg = el('i', '');
            seg.style.flexGrow = String(byKind[k]);
            seg.style.background = 'var(--chart-' + Math.min(i + 1, 8) + ')';
            seg.title = byKind[k] + ' ' + k;
            bar.appendChild(seg);
        });
        add(box, bar, el('span', 'inv-text', K.plural(n.inventory.length, 'object') + ' · ' + kinds.slice(0, 2).join(', ') + (kinds.length > 2 ? '…' : '')));
        return box;
    }

    // A release's history, oldest to newest, as dots: green deployed, red
    // failed, grey superseded.
    function historyDots(n) {
        var box = el('div', 'hist');
        var list = n.history.slice(0, 10).reverse();
        if (!list.length) {
            box.appendChild(el('span', 'faint small', 'not released yet'));
            return box;
        }
        var dots = el('div', 'hist-dots');
        list.forEach(function (h, i) {
            var tone = h.status === 'failed' ? 'error' : h.status === 'deployed' ? 'ok' : 'muted';
            var d = el('i', 'dot ' + tone + (i === list.length - 1 ? ' last' : ''));
            d.title = h.version + ' · ' + h.status + (h.at ? ' · ' + K.age(h.at) : '');
            dots.appendChild(d);
        });
        add(box, dots, el('span', 'hist-text', K.plural(n.history.length, 'release') + (n.changedAt ? ' · ' + K.age(n.changedAt) : '')));
        return box;
    }

    function row(n) {
        var m = state.model;
        var r = el('div', 'row ' + n.tone + (state.selected[n.key] ? ' picked' : '') + (n.suspended ? ' suspended' : ''));
        r.setAttribute('role', 'listitem');
        var stripe = el('span', 'row-icon ' + n.tone);
        stripe.appendChild(K.icon(K.KIND_ICON[n.kind]));
        stripe.title = n.label;

        var sub = el('div', 'row-sub');
        var mid = el('div', 'row-mid');
        var vis = el('div', 'row-vis');
        var src = m.index[n.sourceKey];
        if (n.kind === 'Kustomization') {
            add(sub, src ? el('span', 'mono', src.name) : null, el('span', 'faint', ' → '), el('span', 'mono', n.path), n.dependsOn.length ? el('span', 'faint', ' · after ' + n.dependsOn.map(function (k) { return k.split('/').pop(); }).join(', ')) : null);
            if (n.revision) mid.appendChild(K.rev(n.revision));
            if (n.attempted && n.attempted !== n.revision) mid.appendChild(K.chip('tried ' + F.shortRev(n.attempted), 'error', 'alert', 'Flux tried this revision and could not apply it'));
            vis.appendChild(inventoryBar(n));
        } else if (n.kind === 'HelmRelease') {
            add(sub, el('span', 'mono', n.chart || 'chart'), src ? el('span', 'faint', ' from ' + src.name) : null, n.dependsOn.length ? el('span', 'faint', ' · after ' + n.dependsOn.map(function (k) { return k.split('/').pop(); }).join(', ')) : null);
            if (n.revision) mid.appendChild(el('code', 'rev', n.revision));
            if (n.appVersion) mid.appendChild(el('span', 'faint small', 'app ' + n.appVersion));
            vis.appendChild(historyDots(n));
        } else {
            var where = el('span', 'mono', F.urlLabel(n.url));
            where.title = n.url;
            add(sub, where, n.ref ? el('span', 'faint', ' · ' + n.ref) : null);
            if (n.revision) mid.appendChild(K.rev(n.revision));
            var feeds = el('div', 'feeds-line');
            add(feeds, el('strong', '', String(n.consumers.length)), el('span', 'faint', n.consumers.length === 1 ? ' reader' : ' readers'));
            if (n.changedAt) feeds.appendChild(el('span', 'faint', ' · changed ' + K.age(n.changedAt)));
            vis.appendChild(feeds);
        }

        var stateCell = el('div', 'row-state');
        stateCell.appendChild(K.stateChip(n));
        if (n.since && n.state !== 'ready') stateCell.appendChild(el('span', 'faint small', K.age(n.since)));
        if (n.message && n.state !== 'ready' && n.state !== 'suspended') {
            stateCell.title = n.message;
        }

        add(r, check(n), stripe, nameBlock(n, sub), mid, vis, stateCell, buttons(n));
        if (n.message && (n.state === 'failed' || n.state === 'stalled' || n.state === 'waiting')) {
            var msg = el('div', 'row-message', K.clip(n.message, 260));
            msg.title = n.message;
            r.appendChild(msg);
        }
        return r;
    }

    function drawRows() {
        var box = $('rows');
        box.textContent = '';
        var list = shown();
        var total = all().length;
        $('shown').textContent = list.length === total ? K.plural(total, 'object') : list.length + ' of ' + total;
        if (!list.length) {
            var empty = el('div', 'empty');
            add(empty, K.icon(total ? 'search' : 'cube'), el('p', '', total ? 'Nothing matches.' : 'There are none in this cluster.'));
            box.appendChild(empty);
            return;
        }
        var headRow = el('div', 'row row-head');
        var every = el('input', 'row-check');
        every.type = 'checkbox';
        every.setAttribute('aria-label', 'Select all shown');
        every.checked = list.every(function (n) {
            return state.selected[n.key];
        });
        every.addEventListener('change', function () {
            list.forEach(function (n) {
                if (every.checked) state.selected[n.key] = true;
                else delete state.selected[n.key];
            });
            drawBulk();
            drawRows();
        });
        var cols = { kustomizations: ['Revision', 'Applied'], helmreleases: ['Version', 'History'], sources: ['Revision', 'Read by'] }[state.viewId];
        add(headRow, every, el('span', ''), el('span', '', 'Name'), el('span', '', cols[0]), el('span', '', cols[1]), el('span', '', 'State'), el('span', '', ''));
        box.appendChild(headRow);
        list.forEach(function (n) {
            box.appendChild(row(n));
        });
    }

    function fillNamespaces() {
        var sel = $('ns');
        var spaces = {};
        all().forEach(function (n) {
            spaces[n.namespace] = true;
        });
        var want = [''].concat(Object.keys(spaces).sort());
        var have = Array.prototype.map.call(sel.options, function (o) {
            return o.value;
        });
        if (have.join('\n') === want.join('\n')) return;
        sel.textContent = '';
        want.forEach(function (ns) {
            var o = el('option', '', ns || 'All namespaces');
            o.value = ns;
            sel.appendChild(o);
        });
        sel.value = state.ns;
    }

    function render() {
        if (!state.model) return;
        fillNamespaces();
        drawSummary();
        drawBulk();
        drawRows();
    }

    // ----- wiring ----------------------------------------------------------------------

    $('q').addEventListener('input', function (e) {
        state.q = e.target.value;
        drawRows();
    });
    $('ns').addEventListener('change', function (e) {
        state.ns = e.target.value;
        drawRows();
    });
    $('sort').addEventListener('change', function (e) {
        state.sort = e.target.value;
        drawRows();
    });

    var lastWidth = 0;
    if (typeof ResizeObserver === 'function') {
        new ResizeObserver(function () {
            var w = document.body.clientWidth;
            if (Math.abs(w - lastWidth) > 60 && state.model) {
                lastWidth = w;
                drawSummary();
            }
        }).observe(document.body);
    }

    function viewOf(ctx) {
        if (VIEWS[ctx.viewId]) return ctx.viewId;
        var m = /view=([a-z]+)/.exec(location.hash || '');
        return m && VIEWS[m[1]] ? m[1] : 'kustomizations';
    }

    sdk.ready()
        .then(function (context) {
            state.ctx = context;
            state.viewId = viewOf(context);
            state.view = VIEWS[state.viewId];
            document.title = state.view.title;
            $('title').textContent = state.view.title;
            $('subtitle').textContent = state.view.subtitle;
            state.view.sorts.forEach(function (s) {
                var o = el('option', '', 'Sort: ' + s[1]);
                o.value = s[0];
                $('sort').appendChild(o);
            });
            var loop = function () {
                var go = document.visibilityState === 'hidden' ? Promise.resolve() : F.load(sdk).then(function (m) {
                    $('error').hidden = true;
                    if (m.sig === state.sig) return;
                    state.model = m;
                    state.sig = m.sig;
                    // Selections of objects that are gone go with them.
                    Object.keys(state.selected).forEach(function (k) {
                        if (!m.index[k]) delete state.selected[k];
                    });
                    render();
                }, fail);
                go.then(function () {
                    setTimeout(loop, POLL);
                });
            };
            loop();
        })
        .catch(fail);
})();

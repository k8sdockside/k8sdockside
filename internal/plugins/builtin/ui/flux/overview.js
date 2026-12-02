// Flux's own overview, in place of the page the app generates for every
// plugin. It says first whether Flux is in this cluster at all, then what the
// generated page could not: a verdict, which objects want a person and the
// button that fixes each, what has changed lately, and every object at once,
// so the one red square among sixty green ones is the first thing seen.
(function () {
    'use strict';

    var sdk = window.k8sdockside;
    var F = window.Flux;
    var K = window.FluxKit;
    var el = K.el;
    var add = K.add;

    var POLL = 5000;
    var EVENTS_EVERY = 15000;
    var SUMMARY_EVERY = 30000;
    var CHARTS_EVERY = 60000;
    var CHART_MINUTES = 360;
    var FALLBACK = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'];
    var RANGES = [
        { id: '24h', label: '24 hours', ms: 86400e3 },
        { id: '7d', label: '7 days', ms: 7 * 86400e3 },
        { id: '30d', label: '30 days', ms: 30 * 86400e3 },
    ];

    var state = { ctx: null, model: null, sig: '', summary: null, panel: null, events: null, notice: '', range: '7d', busy: {} };

    var $ = function (id) {
        return document.getElementById(id);
    };

    function fail(err) {
        $('error').textContent = (err && err.message) || String(err);
        $('error').hidden = false;
    }

    function open(node) {
        sdk.open(F.ref(node)).catch(fail);
    }

    // The map opens on whatever was picked here: it reads the key on load.
    function openOnMap(node) {
        var go = function () {
            sdk.openView('map').catch(fail);
        };
        if (node && sdk.storage) sdk.storage.set('map.selected', node.key).then(go, go);
        else go();
    }

    function pick(key) {
        var n = state.model && state.model.index[key];
        if (n) open(n);
    }

    function colour(i) {
        return 'var(--chart-' + Math.min(i + 1, 8) + ', ' + FALLBACK[Math.min(i, 7)] + ')';
    }

    function act(node, what, label) {
        var id = F.actionId(node, what);
        if (!id) return;
        state.busy[node.key] = true;
        drawNeeds(state.model);
        K.run(sdk, id, node)
            .then(function (done) {
                if (done) {
                    state.notice = label + ' ' + node.name + '.';
                    setTimeout(function () {
                        state.notice = '';
                        if (state.model) drawNeeds(state.model);
                    }, 6000);
                }
            })
            .catch(fail)
            .then(function () {
                delete state.busy[node.key];
                if (state.model) drawNeeds(state.model);
            });
    }

    // ----- the hero ----------------------------------------------------------

    function verdict(m) {
        var c = m.counts;
        var total = c.source.total + c.apply.total + c.image.total;
        if (!total) return { tone: 'ok', icon: 'check', text: 'Flux is ready, but it is not reconciling anything yet' };
        var failed = c.source.failed + c.apply.failed + c.image.failed;
        var waiting = c.source.waiting + c.apply.waiting + c.image.waiting;
        var suspended = c.source.suspended + c.apply.suspended + c.image.suspended;
        if (failed) return { tone: 'error', icon: 'alert', text: K.plural(failed, 'object is', 'objects are') + ' failing to reconcile' };
        if (waiting) return { tone: 'warn', icon: 'wait', text: K.plural(waiting, 'object is', 'objects are') + ' waiting on a dependency' };
        var applying = c.apply.total;
        var base = applying ? (applying === 1 ? 'The one applier is' : 'All ' + (applying - c.apply.suspended) + ' appliers are') + ' in step with their sources' : 'Every source is fetching';
        if (suspended) return { tone: 'paused', icon: 'pause', text: base + ' · ' + suspended + ' suspended' };
        return { tone: 'ok', icon: 'check', text: base };
    }

    function story(m) {
        var p = el('p', 'story');
        var b = function (text, cls) {
            return el('strong', cls || '', text);
        };
        var c = m.counts;
        if (!c.source.total && !c.apply.total) {
            add(p, 'Flux has no sources yet. Run ', el('code', '', 'flux bootstrap'), ' or create a GitRepository and a Kustomization, and they will appear here with what they deliver.');
            return p;
        }
        var ks = (m.byKind.Kustomization || []).length;
        var hr = (m.byKind.HelmRelease || []).length;
        add(p, 'Delivering from ', b(K.plural(c.source.total, 'source')));
        if (ks && hr) add(p, ' through ', b(K.plural(ks, 'Kustomization')), ' and ', b(K.plural(hr, 'Helm release')));
        else if (ks) add(p, ' through ', b(K.plural(ks, 'Kustomization')));
        else if (hr) add(p, ' through ', b(K.plural(hr, 'Helm release')));
        if (m.managedTotal) add(p, ', keeping ', b(K.plural(m.managedTotal, 'object')), ' in place');
        add(p, '.');
        var last = F.moments(m).filter(function (x) {
            return x.lane === 'apply' && x.tone === 'ok';
        })[0];
        if (last) add(p, ' The last change: ', b(last.node.name), ' ', last.what.replace(/^(applied|upgraded to|installed|redeployed) /, '$1 '), ', ' + K.age(last.at) + '.');
        return p;
    }

    function drawHero(m) {
        var hero = $('hero');
        hero.textContent = '';
        var v = verdict(m);
        hero.className = 'hero ' + v.tone;

        var main = el('div', 'hero-main');
        var eyebrow = el('div', 'eyebrow');
        var logo = el('span', 'logo');
        logo.appendChild(K.icon('logo'));
        add(eyebrow, logo, el('span', '', 'Flux' + (m.version ? ' ' + m.version : '')), el('span', 'faint', '· ' + state.ctx.contextName + (m.fluxNamespace ? ' · ' + m.fluxNamespace : '')));
        main.appendChild(eyebrow);

        var head = el('h1', 'verdict ' + v.tone);
        add(head, K.icon(v.icon), el('span', '', v.text));
        main.appendChild(head);
        main.appendChild(story(m));

        var cta = el('div', 'cta');
        cta.appendChild(
            K.button('Open the delivery map', 'primary', 'graph', function () {
                openOnMap(null);
            }),
        );
        var failing = m.attention.filter(function (n) {
            return (n.state === 'failed' || n.state === 'stalled') && F.actionId(n, 'reconcile');
        });
        // Everything that is not suspended: sources first, so the appliers
        // then reconcile against what was just fetched.
        var everything = m.nodes
            .filter(function (n) {
                return !n.suspended && F.actionId(n, 'reconcile') && (n.group === 'source' || n.group === 'apply');
            })
            .sort(function (a, b) {
                return (a.group === 'source' ? 0 : 1) - (b.group === 'source' ? 0 : 1);
            });
        if (everything.length) {
            cta.appendChild(
                K.button('Reconcile everything', 'ghost', 'sync', function () {
                    K.runAll(sdk, 'reconcile', everything)
                        .then(function (r) {
                            if (!r.done) return;
                            state.notice = 'Asked Flux to reconcile ' + K.plural(r.done, 'object') + '.' + (r.failed.length ? ' ' + r.failed.length + ' could not be asked.' : '');
                            drawNeeds(state.model);
                        })
                        .catch(fail);
                }),
            );
        }
        if (failing.length > 1) {
            cta.appendChild(
                K.button('Reconcile the ' + failing.length + ' failing', 'ghost', 'refresh', function () {
                    // One question naming every object, so nothing is
                    // touched that was not looked at.
                    K.runAll(sdk, 'reconcile', failing).catch(fail);
                }),
            );
        }
        main.appendChild(cta);
        add(main, K.about(sdk, state.ctx && state.ctx.plugin, fail));
        hero.appendChild(main);

        var groups = [
            { label: 'Kustomizations', icon: 'layers', nodes: m.byKind.Kustomization || [] },
            { label: 'Helm releases', icon: 'helm', nodes: m.byKind.HelmRelease || [] },
            {
                label: 'Sources',
                icon: 'git',
                nodes: m.nodes
                    .filter(function (n) {
                        return n.group === 'source';
                    })
                    .sort(F.byState),
            },
            {
                label: 'Image automation',
                icon: 'image',
                nodes: m.nodes
                    .filter(function (n) {
                        return n.group === 'image';
                    })
                    .sort(F.byState),
            },
        ];
        if (
            groups.some(function (g) {
                return g.nodes.length;
            })
        ) {
            var side = el('div', 'hero-side');
            var heroWidth = hero.clientWidth || 900;
            var width = heroWidth < 920 ? Math.max(240, heroWidth - 64) : Math.min(520, Math.max(240, heroWidth * 0.4));
            side.appendChild(K.statusGrid(groups, { width: width, maxHeight: 250, onPick: pick }));
            var legend = el('div', 'grid-legend');
            [
                ['ok', 'Ready'],
                ['info', 'Reconciling'],
                ['warn', 'Waiting'],
                ['error', 'Failing'],
                ['paused', 'Suspended'],
            ].forEach(function (pair) {
                var key = el('span', 'key');
                add(key, el('i', 'sq ' + pair[0]), el('span', '', pair[1]));
                legend.appendChild(key);
            });
            side.appendChild(legend);
            hero.appendChild(side);
        }
    }

    // ----- the tiles ---------------------------------------------------------

    function drawTiles(m) {
        var tiles = $('tiles');
        tiles.hidden = false;
        tiles.textContent = '';

        function tile(title, iconName, c, viewId, extra) {
            var t = el('section', 'tile');
            var head = el('div', 'tile-head');
            add(head, K.icon(iconName), el('h2', '', title));
            if (viewId) {
                head.appendChild(
                    K.link(
                        'All',
                        function () {
                            sdk.openView(viewId).catch(fail);
                        },
                        'Open the table',
                    ),
                );
            }
            t.appendChild(head);
            var body = el('div', 'tile-body');
            var parts = [
                { tone: 'error', count: c.failed, label: 'Failing' },
                { tone: 'warn', count: c.waiting, label: 'Waiting' },
                { tone: 'info', count: c.progressing, label: 'Reconciling' },
                { tone: 'paused', count: c.suspended, label: 'Suspended' },
                { tone: 'muted', count: c.pending, label: 'Not reconciled yet' },
                { tone: 'ok', count: c.ready, label: 'Ready' },
            ];
            body.appendChild(K.ring(parts, c.total, { center: c.total ? Math.round((c.ready / c.total) * 100) + '%' : '–', sub: 'ready' }));
            var facts = el('div', 'tile-facts');
            add(facts, el('div', 'tile-big', String(c.total)));
            var lines = el('div', 'tile-lines');
            parts.forEach(function (p) {
                if (!p.count || p.tone === 'ok') return;
                var line = el('span', 'tile-line');
                add(line, el('i', 'dot ' + p.tone), el('span', '', p.count + ' ' + p.label.toLowerCase()));
                lines.appendChild(line);
            });
            if (!lines.childNodes.length) {
                var all = el('span', 'tile-line');
                add(all, el('i', 'dot ok'), el('span', '', c.total ? 'all ready' : 'none'));
                lines.appendChild(all);
            }
            facts.appendChild(lines);
            if (extra) facts.appendChild(el('div', 'tile-extra', extra));
            body.appendChild(facts);
            t.appendChild(body);
            return t;
        }

        var sourceKinds = ['GitRepository', 'OCIRepository', 'HelmRepository', 'Bucket']
            .map(function (k) {
                var n = (m.byKind[k] || []).length;
                return n ? n + ' ' + F.SHORT[k] : '';
            })
            .filter(Boolean)
            .join(' · ');
        tiles.appendChild(tile('Sources', 'git', m.counts.source, 'sources', sourceKinds));
        tiles.appendChild(tile('Kustomizations', 'layers', m.counts.Kustomization, 'kustomizations', m.managedTotal ? K.plural(m.managedTotal, 'object') + ' applied' : ''));
        var charts = {};
        (m.byKind.HelmRelease || []).forEach(function (n) {
            if (n.chart) charts[n.chart] = true;
        });
        tiles.appendChild(tile('Helm releases', 'helm', m.counts.HelmRelease, 'helmreleases', Object.keys(charts).length ? K.plural(Object.keys(charts).length, 'chart') : ''));
        if (m.counts.image.total) tiles.appendChild(tile('Image automation', 'image', m.counts.image, 'imagepolicies', ''));
        else tiles.appendChild(controllersTile(m));
    }

    function controllersTile(m) {
        var t = el('section', 'tile');
        var head = el('div', 'tile-head');
        add(head, K.icon('server'), el('h2', '', 'Controllers'));
        t.appendChild(head);
        var ready = m.controllers.filter(function (c) {
            return c.tone === 'ok';
        }).length;
        var body = el('div', 'tile-body');
        body.appendChild(
            K.ring(
                [
                    { tone: 'error', count: m.controllers.length - ready, label: 'Not ready' },
                    { tone: 'ok', count: ready, label: 'Ready' },
                ],
                m.controllers.length,
                { center: ready + '/' + m.controllers.length, sub: 'ready' },
            ),
        );
        var facts = el('div', 'tile-facts');
        var lines = el('div', 'tile-lines');
        m.controllers.forEach(function (c) {
            var line = el('span', 'tile-line');
            add(line, el('i', 'dot ' + c.tone), el('span', '', c.name.replace(/-controller$/, '')));
            lines.appendChild(line);
        });
        if (!m.controllers.length) lines.appendChild(el('span', 'tile-line faint', 'none found'));
        facts.appendChild(lines);
        body.appendChild(facts);
        t.appendChild(body);
        return t;
    }

    // ----- needs you -----------------------------------------------------------

    function fixes(n) {
        var out = [];
        if (!state.ctx || state.busy[n.key]) return out;
        if (n.state === 'suspended') {
            if (F.actionId(n, 'resume')) out.push(['Resume', 'primary', 'play', 'resume', 'Asked Flux to resume']);
            return out;
        }
        if (n.kind === 'HelmRelease' && n.state === 'stalled') out.push(['Reset retries', 'primary', 'undo', 'reset', 'Asked Flux to retry']);
        if (n.state === 'waiting') return out;
        if (F.actionId(n, 'reconcile')) out.push(['Reconcile', out.length ? '' : 'primary', 'refresh', 'reconcile', 'Asked Flux to reconcile']);
        return out;
    }

    function drawNeeds(m) {
        var box = $('needs');
        box.textContent = '';
        var head = el('div', 'card-head');
        add(head, K.icon('alert'), el('h2', '', 'Needs you'), el('span', 'count', m.attention.length ? String(m.attention.length) : ''));
        box.appendChild(head);
        if (state.notice) box.appendChild(el('p', 'notice', state.notice));
        if (!m.attention.length) {
            var calm = el('div', 'calm');
            add(calm, K.icon('check'), el('span', '', 'Nothing. Every source is fetching and every applier has applied what it was given.'));
            box.appendChild(calm);
            return;
        }
        var list = el('ul', 'needs');
        m.attention.slice(0, 8).forEach(function (n) {
            var li = el('li', 'need ' + n.tone);
            var top = el('div', 'need-top');
            var kindIcon = el('span', 'need-icon ' + n.tone);
            kindIcon.appendChild(K.icon(K.KIND_ICON[n.kind]));
            var title = el('div', 'need-title');
            add(
                title,
                K.link(
                    n.name,
                    function () {
                        open(n);
                    },
                    'Open ' + n.kind + ' ' + n.name,
                ),
                el('span', 'faint', ' ' + n.kind + (n.namespace ? ' · ' + n.namespace : '')),
            );
            add(top, kindIcon, title, K.stateChip(n));
            li.appendChild(top);
            var why = whyText(n, m);
            if (why) li.appendChild(el('p', 'need-why', K.clip(why, 320)));
            var row = el('div', 'need-actions');
            fixes(n).forEach(function (f) {
                row.appendChild(
                    K.button(f[0], 'small ' + f[1], f[2], function () {
                        act(n, f[3], f[4]);
                    }),
                );
            });
            if (state.busy[n.key]) row.appendChild(el('span', 'faint small', 'Waiting for your answer…'));
            row.appendChild(
                K.button('On the map', 'small ghost', 'graph', function () {
                    openOnMap(n);
                }),
            );
            if (n.since) row.appendChild(el('span', 'need-age', (n.state === 'suspended' ? 'since ' : '') + K.age(n.since)));
            li.appendChild(row);
            list.appendChild(li);
        });
        box.appendChild(list);
        if (m.attention.length > 8) box.appendChild(el('p', 'quiet', '… and ' + (m.attention.length - 8) + ' more on the delivery map.'));
    }

    // Why a node is in the list, said plainly. A Kustomization waiting on a
    // dependency names the dependency, which is where the person has to look.
    function whyText(n, m) {
        if (n.state === 'waiting') {
            var blockers = n.dependsOn
                .map(function (k) {
                    return m.index[k];
                })
                .filter(function (d) {
                    return d && d.state !== 'ready';
                });
            if (blockers.length)
                return (
                    'Waiting for ' +
                    blockers
                        .map(function (d) {
                            return d.name + ' (' + d.label.toLowerCase() + ')';
                        })
                        .join(', ') +
                    '.'
                );
        }
        if (n.state === 'suspended') return 'Suspended: Flux does not reconcile it, so changes to its source are not applied.';
        if (n.slow) return 'Reconciling for ' + K.age(n.since).replace(' ago', '') + ' now. ' + (n.message || '');
        var src = m.index[n.sourceKey];
        if (src && src.state !== 'ready' && src.state !== 'static' && n.state === 'failed') return 'Its source ' + src.name + ' is ' + src.label.toLowerCase() + ': ' + (src.message || n.message);
        return n.message;
    }

    // ----- activity ----------------------------------------------------------

    // What the controllers said lately. Events, when the app can read them,
    // because they carry the words; otherwise the moments the objects
    // themselves remember.
    function drawActivity(m) {
        var box = $('activity');
        box.textContent = '';
        var head = el('div', 'card-head');
        add(head, K.icon('activity'), el('h2', '', 'Lately'));
        box.appendChild(head);
        var events = state.events;
        var list = el('ul', 'stream');
        var rows = [];
        if (events && events.length) {
            head.appendChild(el('span', 'faint small', 'from Flux’s events'));
            events.slice(0, 9).forEach(function (e) {
                rows.push({
                    tone: e.warning ? 'error' : /Progressing|DependencyNotReady/.test(e.reason) ? 'info' : 'ok',
                    key: e.key,
                    name: e.name,
                    kind: e.kind,
                    what: e.reason.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(),
                    detail: e.message,
                    at: e.at,
                    count: e.count,
                });
            });
        } else {
            F.moments(m)
                .slice(0, 9)
                .forEach(function (x) {
                    rows.push({ tone: x.tone, key: x.node.key, name: x.node.name, kind: x.node.kind, what: x.what, detail: '', at: x.at });
                });
        }
        if (!rows.length) {
            box.appendChild(el('p', 'quiet', 'Nothing has happened that Flux remembers.'));
            return;
        }
        rows.forEach(function (r) {
            var li = el('li', 'event');
            var dot = el('i', 'dot ' + r.tone);
            var body = el('div', 'event-body');
            var line = el('div', 'event-line');
            add(
                line,
                K.link(r.name, function () {
                    pick(r.key);
                }),
                el('span', 'event-what', ' ' + r.what),
                r.count > 1 ? el('span', 'faint', ' ×' + r.count) : null,
            );
            body.appendChild(line);
            if (r.detail) {
                var d = el('div', 'event-detail', K.clip(r.detail, 160));
                d.title = r.detail;
                body.appendChild(d);
            }
            add(li, dot, body, el('span', 'event-age', K.age(r.at)));
            list.appendChild(li);
        });
        box.appendChild(list);
    }

    // ----- the timeline ------------------------------------------------------

    function drawHistory(m) {
        var box = $('history');
        box.hidden = false;
        box.textContent = '';
        var head = el('div', 'card-head');
        add(head, K.icon('clock'), el('h2', '', 'Delivery timeline'));
        var seg = el('div', 'segmented');
        seg.setAttribute('role', 'group');
        seg.setAttribute('aria-label', 'Time range');
        RANGES.forEach(function (r) {
            var b = K.button(r.label, r.id === state.range ? 'on' : '', null, function () {
                state.range = r.id;
                if (sdk.storage) sdk.storage.set('overview.range', r.id).catch(function () {});
                drawHistory(state.model);
            });
            b.setAttribute('aria-pressed', String(r.id === state.range));
            seg.appendChild(b);
        });
        head.appendChild(seg);
        box.appendChild(head);
        var range = RANGES.filter(function (r) {
            return r.id === state.range;
        })[0];
        var to = Date.now();
        var from = to - range.ms;
        var moments = F.moments(m, from);
        var failed = moments.filter(function (x) {
            return x.tone === 'error';
        }).length;
        var sub = el('p', 'quiet');
        add(
            sub,
            moments.length
                ? K.plural(moments.length, 'change') + ' in the last ' + range.label + (failed ? ', ' + failed + ' of them failing' : '') + '. Each dot is a source taking a new revision, a release deploying or a Kustomization changing state.'
                : 'Nothing changed in the last ' + range.label + '.',
        );
        box.appendChild(sub);
        var wrap = el('div', 'timeline-box');
        wrap.appendChild(K.timeline(moments, { width: Math.max(320, box.clientWidth - 36 || 900), from: from, to: to, onPick: pick }));
        box.appendChild(wrap);
        var legend = el('div', 'legend');
        [
            ['ok', 'Fetched, applied or released'],
            ['error', 'Failed'],
            ['info', 'Reconciling'],
            ['warn', 'Waiting'],
        ].forEach(function (p) {
            var key = el('span', 'key');
            add(key, el('i', 'dot ' + p[0]), el('span', '', p[1]));
            legend.appendChild(key);
        });
        box.appendChild(legend);
    }

    // ----- sources and what is applied ---------------------------------------

    function drawSources(m) {
        var box = $('sources');
        box.textContent = '';
        var head = el('div', 'card-head');
        add(head, K.icon('git'), el('h2', '', 'Sources'), el('span', 'count', String(m.counts.source.total)));
        box.appendChild(head);
        var sources = m.nodes
            .filter(function (n) {
                return n.group === 'source';
            })
            .sort(function (a, b) {
                return F.STATE_RANK[a.state] - F.STATE_RANK[b.state] || b.consumers.length - a.consumers.length || a.name.localeCompare(b.name);
            });
        if (!sources.length) {
            box.appendChild(el('p', 'quiet', 'No sources.'));
            return;
        }
        var most = sources.reduce(function (x, s) {
            return Math.max(x, s.consumers.length);
        }, 1);
        var list = el('div', 'sources');
        sources.slice(0, 8).forEach(function (s) {
            var row = K.button('', 'source-row ' + s.tone, null, function () {
                open(s);
            });
            var ic = el('span', 'source-icon ' + s.tone);
            ic.appendChild(K.icon(K.KIND_ICON[s.kind]));
            var text = el('span', 'source-text');
            var line = el('span', 'source-name');
            add(line, el('strong', '', s.name), el('span', 'faint', ' ' + F.SHORT[s.kind]));
            var where = el('span', 'source-where', F.urlLabel(s.url) + (s.ref ? ' · ' + s.ref : ''));
            where.title = s.url;
            add(text, line, where);
            var right = el('span', 'source-right');
            if (s.revision) right.appendChild(K.rev(s.revision));
            right.appendChild(el('span', 'faint small', s.changedAt ? 'changed ' + K.age(s.changedAt) : s.label));
            var feeds = el('span', 'feeds');
            var bar = el('i', 'feeds-bar');
            bar.style.width = (s.consumers.length / most) * 100 + '%';
            feeds.title = K.plural(s.consumers.length, 'reader');
            add(feeds, bar);
            add(row, ic, text, right, feeds);
            list.appendChild(row);
        });
        box.appendChild(list);
        if (sources.length > 8) box.appendChild(el('p', 'quiet', '… and ' + (sources.length - 8) + ' more.'));
    }

    function drawManaged(m) {
        var box = $('managed');
        box.textContent = '';
        var head = el('div', 'card-head');
        add(head, K.icon('layers'), el('h2', '', 'What Flux keeps in place'), el('span', 'count', m.managedTotal ? String(m.managedTotal) : ''));
        box.appendChild(head);
        var kinds = Object.keys(m.managed).sort(function (a, b) {
            return m.managed[b] - m.managed[a] || a.localeCompare(b);
        });
        if (!kinds.length) {
            box.appendChild(el('p', 'quiet', 'The Kustomizations have no inventory yet. Flux records what each one applied once it has applied it.'));
        } else {
            box.appendChild(el('p', 'quiet', 'What the Kustomizations applied, by kind. Flux puts back any of these that drift, and prunes them when they leave Git.'));
            var shown = kinds.slice(0, 9);
            var rest = kinds.slice(9).reduce(function (n, k) {
                return n + m.managed[k];
            }, 0);
            var rows = shown.map(function (k) {
                var appKind = F.OPENABLE[k];
                return {
                    label: k,
                    value: m.managed[k],
                    tone: 'accent',
                    onPick:
                        appKind && state.ctx && state.ctx.readable.indexOf(appKind) >= 0
                            ? function () {
                                  sdk.open({ kind: appKind }).catch(fail);
                              }
                            : null,
                };
            });
            if (rest) rows.push({ label: 'Other kinds', value: rest, tone: 'muted' });
            box.appendChild(K.barList(rows));
        }

        // Which appliers carry the most: the biggest Kustomizations, and the
        // charts the Helm releases come from.
        var big = (m.byKind.Kustomization || [])
            .filter(function (n) {
                return n.inventory.length;
            })
            .sort(function (a, b) {
                return b.inventory.length - a.inventory.length;
            })
            .slice(0, 5);
        if (big.length) {
            box.appendChild(el('h3', 'sub-head', 'Largest Kustomizations'));
            box.appendChild(
                K.barList(
                    big.map(function (n) {
                        return {
                            label: n.name,
                            value: n.inventory.length,
                            tone: n.tone,
                            title: n.namespace + '/' + n.name,
                            onPick: function () {
                                open(n);
                            },
                        };
                    }),
                ),
            );
        }
    }

    // ----- Flux itself -------------------------------------------------------

    function drawSystem(m) {
        var box = $('system');
        box.hidden = false;
        box.textContent = '';
        var head = el('div', 'card-head');
        add(head, K.icon('server'), el('h2', '', 'Flux itself'));
        head.appendChild(
            K.link(
                'Controllers',
                function () {
                    sdk.openView('controllers').catch(fail);
                },
                'Open the controllers’ Deployments',
            ),
        );
        box.appendChild(head);

        var ctl = el('div', 'controllers');
        m.controllers.forEach(function (c) {
            var row = K.button('', 'controller ' + c.tone, null, function () {
                sdk.open({ kind: 'deployments', namespace: c.namespace, name: c.name }).catch(fail);
            });
            add(row, el('i', 'dot ' + c.tone), el('span', 'controller-name', c.name), el('span', 'faint mono small', c.version || ''), el('span', 'controller-ready', c.ready + '/' + c.want));
            ctl.appendChild(row);
        });
        if (!m.controllers.length) ctl.appendChild(el('p', 'quiet', 'No Deployments labelled app.kubernetes.io/part-of=flux. Flux may run under other labels, or outside this cluster.'));
        box.appendChild(ctl);

        var panel = state.panel;
        var charts = el('div', 'charts');
        if (panel && panel.source && panel.source.available) {
            // The controllers' own CPU and memory are on the Controllers view.
            panel.charts
                .filter(function (c) {
                    return !/^controller-/.test(c.id);
                })
                .forEach(function (c) {
                    var card = el('div', 'chart');
                    card.appendChild(el('h3', 'chart-title', c.label));
                    if (c.description) card.appendChild(el('p', 'chart-desc', c.description));
                    card.appendChild(K.lineChart(c, { width: chartWidth(), height: 140, colour: colour }));
                    charts.appendChild(card);
                });
            box.appendChild(charts);
            box.appendChild(el('p', 'quiet small', 'From ' + panel.source.describe + ', the last ' + Math.round(panel.range / 60) + ' hours.'));
        } else if (panel) {
            box.appendChild(
                el(
                    'p',
                    'quiet',
                    panel.source && panel.source.error
                        ? 'No metrics: ' + panel.source.error
                        : 'No Prometheus found, so no reconcile times. Everything else on this page is read from the objects themselves.',
                ),
            );
        }
    }

    function chartWidth() {
        var w = $('system').clientWidth || 900;
        var cols = w > 1100 ? 3 : w > 700 ? 2 : 1;
        return Math.max(240, Math.floor((w - 36 - (cols - 1) * 14) / cols) - 26);
    }

    function drawFoot() {
        var foot = $('foot');
        foot.hidden = false;
        foot.textContent = '';
        var views = [
            ['map', 'Delivery map', 'graph'],
            ['kustomizations', 'Kustomizations', 'layers'],
            ['helmreleases', 'Helm releases', 'helm'],
            ['sources', 'Sources', 'git'],
            ['controllers', 'Controllers', 'server'],
            ['imagepolicies', 'Image policies', 'image'],
            ['alerts', 'Alerts', 'bell'],
        ];
        var present = state.model ? state.model.present : {};
        var kindFor = { kustomizations: 'Kustomization', helmreleases: 'HelmRelease', imagepolicies: 'ImagePolicy', alerts: 'Alert' };
        views.forEach(function (v) {
            if (kindFor[v[0]] && !present[kindFor[v[0]]]) return;
            foot.appendChild(
                K.button(v[1], 'go-tile', v[2], function () {
                    if (v[0] === 'map') openOnMap(null);
                    else sdk.openView(v[0]).catch(fail);
                }),
            );
        });
    }

    // ----- not here ----------------------------------------------------------

    function drawAbsent(summary) {
        ['tiles', 'columns', 'history', 'lower', 'system', 'foot'].forEach(function (id) {
            $(id).hidden = true;
        });
        var hero = $('hero');
        hero.textContent = '';
        hero.className = 'hero absent';
        var main = el('div', 'hero-main');
        var eyebrow = el('div', 'eyebrow');
        var logo = el('span', 'logo');
        logo.appendChild(K.icon('logo'));
        add(eyebrow, logo, el('span', '', 'Flux'), el('span', 'faint', '· ' + state.ctx.contextName));
        main.appendChild(eyebrow);
        if (summary && !summary.checked) {
            add(main, el('h1', 'verdict muted', 'Could not ask the cluster about Flux'), el('p', 'story', summary.error || 'The cluster did not answer.'));
        } else {
            add(main, el('h1', 'verdict muted', 'Flux is not running in this cluster'), el('p', 'story', 'None of the Flux custom resources this page reads are served here.'));
            if (summary) {
                var req = el('ul', 'reqs');
                summary.requirements.forEach(function (r) {
                    var li = el('li', r.served ? 'ok' : r.optional ? 'muted' : 'error');
                    add(li, K.icon(r.served ? 'check' : 'close'), el('span', '', r.label), el('span', 'faint', r.optional ? ' (optional)' : ''));
                    req.appendChild(li);
                });
                main.appendChild(req);
            }
            var cta = el('div', 'cta');
            cta.appendChild(
                K.button('Getting started with Flux', 'primary', 'open', function () {
                    sdk.openUrl('https://fluxcd.io/flux/get-started/').catch(fail);
                }),
            );
            main.appendChild(cta);
        }
        add(main, K.about(sdk, state.ctx && state.ctx.plugin, fail));
        hero.appendChild(main);
    }

    // ----- putting it together -----------------------------------------------

    function render() {
        var m = state.model;
        var summary = state.summary;
        if (summary && (!summary.checked || !summary.installed) && !(m && m.installed)) {
            drawAbsent(summary);
            return;
        }
        if (!m) return;
        if (!m.installed) {
            drawAbsent(summary);
            return;
        }
        $('columns').hidden = false;
        $('lower').hidden = false;
        drawHero(m);
        drawTiles(m);
        drawNeeds(m);
        drawActivity(m);
        drawHistory(m);
        drawSources(m);
        drawManaged(m);
        drawSystem(m);
        drawFoot();
    }

    function every(ms, fn) {
        var timer = 0;
        function run() {
            // Nothing is read while the window is hidden: the next turn waits
            // for it to be shown, and runs the moment it is.
            if (document.visibilityState === 'hidden') {
                document.addEventListener('visibilitychange', function shown() {
                    if (document.visibilityState === 'hidden') return;
                    document.removeEventListener('visibilitychange', shown);
                    run();
                });
                return;
            }
            Promise.resolve()
                .then(fn)
                .catch(fail)
                .then(function () {
                    timer = setTimeout(run, ms);
                });
        }
        run();
        return function () {
            clearTimeout(timer);
        };
    }

    K.tooltip(document.body, '.cell, .dot[data-key]', function (target, into) {
        var m = state.model;
        var n = m && m.index[target.dataset.key];
        if (!n) return false;
        if (target.dataset.what) {
            add(into, el('strong', 'tip-title', n.name), el('div', 'tip-sub', n.kind + (n.namespace ? ' · ' + n.namespace : '')));
            into.appendChild(el('div', 'tip-note', target.dataset.what));
            var when = new Date(Number(target.dataset.at));
            into.appendChild(el('div', 'tip-sub', when.toLocaleString() + ' · ' + K.age(when.getTime())));
            return true;
        }
        return K.describeNode(n, into, m.index);
    });

    var lastWidth = 0;
    if (typeof ResizeObserver === 'function') {
        new ResizeObserver(function () {
            // The grid, the timeline and the charts are laid out for a width;
            // redraw them when it moves.
            var w = document.body.clientWidth;
            if (Math.abs(w - lastWidth) > 40 && state.model && state.model.installed) {
                lastWidth = w;
                drawHero(state.model);
                drawHistory(state.model);
                drawSystem(state.model);
            }
        }).observe(document.body);
    }

    sdk.ready()
        .then(function (context) {
            state.ctx = context;
            var canEvents = context.readable.indexOf('events') >= 0;
            var stored = sdk.storage ? sdk.storage.get('overview.range').catch(function () {
                return null;
            }) : Promise.resolve(null);
            return stored.then(function (range) {
                if (range && RANGES.some(function (r) {
                    return r.id === range;
                })) state.range = range;
                every(POLL, function () {
                    return F.load(sdk).then(function (m) {
                        $('error').hidden = true;
                        if (m.sig === state.sig) return;
                        state.model = m;
                        state.sig = m.sig;
                        render();
                    });
                });
                if (canEvents) {
                    every(EVENTS_EVERY, function () {
                        return sdk.list({ kind: 'events', namespace: '' }).then(
                            function (items) {
                                var ev = F.fluxEvents(items);
                                var sig = ev.length + ':' + (ev[0] ? ev[0].at + ev[0].key : '');
                                if (sig === state.eventsSig) return;
                                state.eventsSig = sig;
                                state.events = ev;
                                if (state.model && state.model.installed) drawActivity(state.model);
                            },
                            function () {
                                state.events = null;
                            },
                        );
                    });
                }
                every(SUMMARY_EVERY, function () {
                    return sdk.summary().then(function (summary) {
                        var changed = JSON.stringify(summary) !== JSON.stringify(state.summary);
                        state.summary = summary;
                        if (changed) render();
                    });
                });
                every(CHARTS_EVERY, function () {
                    if (!sdk.charts) return null;
                    return sdk.charts({ minutes: CHART_MINUTES }).then(function (panel) {
                        state.panel = panel;
                        if (state.model && state.model.installed) drawSystem(state.model);
                    });
                });
            });
        })
        .catch(fail);
})();

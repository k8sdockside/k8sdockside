// The delivery map: every source, Kustomization and Helm release as a box,
// laid out left to right in the order things happen. A source comes first;
// a Kustomization comes after the source it reads, the Kustomizations it
// depends on and the one that applied it. So a red box turns its edges red,
// and everything stuck behind it is plainly to its right.
(function () {
    'use strict';

    var sdk = window.k8sdockside;
    var F = window.Flux;
    var K = window.FluxKit;
    var D = window.FluxDetail;
    var el = K.el;
    var add = K.add;
    var svg = K.svg;

    var POLL = 5000;
    var NW = 214;
    var NH = 50;
    var GAP_Y = 12;
    var GAP_X = 88;
    var HEAD = 34;
    var PAD = 16;

    var state = { ctx: null, model: null, sig: '', selected: '', hover: '', q: '', ns: '', problems: false, zoom: 1, fit: true, layout: null, notice: '' };

    var $ = function (id) {
        return document.getElementById(id);
    };

    function fail(err) {
        $('error').textContent = (err && err.message) || String(err);
        $('error').hidden = false;
    }

    // ----- what is drawn -------------------------------------------------------

    function upstream(n) {
        var out = [];
        if (n.sourceKey) out.push(n.sourceKey);
        if (n.managedBy) out.push(n.managedBy);
        return out.concat(n.dependsOn);
    }

    function downstream(n) {
        return n.consumers.concat(n.requiredBy, n.manages);
    }

    function closure(m, start, step) {
        var seen = {};
        var queue = start.slice();
        while (queue.length) {
            var k = queue.shift();
            if (seen[k] || !m.index[k]) continue;
            seen[k] = true;
            step(m.index[k]).forEach(function (x) {
                if (!seen[x]) queue.push(x);
            });
        }
        return seen;
    }

    function drawable(m, n) {
        if (n.group === 'apply') return true;
        if (n.group !== 'source') return false;
        // A HelmChart is drawn only when a release names it with chartRef.
        return n.kind !== 'HelmChart' || n.consumers.length > 0;
    }

    // Which nodes the filters leave, plus what they need to make sense: a
    // match keeps everything upstream of it, and a problem keeps everything
    // it holds up as well.
    function visible(m, f) {
        var base = m.nodes.filter(function (n) {
            return drawable(m, n);
        });
        var keep = {};
        var seeds = base.filter(function (n) {
            if (f.ns && n.namespace !== f.ns && n.group !== 'source') return false;
            if (f.ns && n.group === 'source' && n.namespace !== f.ns) return false;
            if (f.q && (n.name + ' ' + n.namespace).toLowerCase().indexOf(f.q) < 0) return false;
            if (f.problems && (n.tone === 'ok' || n.tone === 'muted')) return false;
            return true;
        });
        var keys = seeds.map(function (n) {
            return n.key;
        });
        var up = closure(m, keys, upstream);
        Object.keys(up).forEach(function (k) {
            keep[k] = true;
        });
        if (f.problems) {
            var down = closure(m, keys, downstream);
            Object.keys(down).forEach(function (k) {
                keep[k] = true;
            });
        }
        // A source in the namespace with nothing reading it still belongs.
        return base.filter(function (n) {
            return keep[n.key];
        });
    }

    // Columns, rows and edges. Pure, so it can be reasoned about apart from
    // the drawing: the same model and filters always give the same picture.
    function layout(m, f) {
        var nodes = visible(m, f);
        var on = {};
        nodes.forEach(function (n) {
            on[n.key] = true;
        });

        var edges = [];
        nodes.forEach(function (n) {
            if (n.sourceKey && on[n.sourceKey]) edges.push({ from: n.sourceKey, to: n.key, type: 'feed' });
            // "Applied by" is drawn between appliers only. Nearly every source
            // is applied by the root Kustomization, and an edge back from it to
            // each of them would say the same thing many times over.
            if (n.managedBy && on[n.managedBy] && n.group === 'apply') edges.push({ from: n.managedBy, to: n.key, type: 'manage' });
            n.dependsOn.forEach(function (d) {
                if (on[d]) edges.push({ from: d, to: n.key, type: 'dep' });
            });
        });

        // Ranks squeezed to consecutive columns.
        var ranks = {};
        nodes.forEach(function (n) {
            ranks[n.rank] = true;
        });
        var order = Object.keys(ranks)
            .map(Number)
            .sort(function (a, b) {
                return a - b;
            });
        var colOf = {};
        order.forEach(function (r, i) {
            colOf[r] = i;
        });
        var cols = order.map(function () {
            return [];
        });
        nodes.forEach(function (n) {
            cols[colOf[n.rank]].push(n);
        });
        cols.forEach(function (c, i) {
            c.sort(function (a, b) {
                if (i === 0) return b.consumers.length - a.consumers.length || a.name.localeCompare(b.name);
                return a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name);
            });
        });

        // Barycentre sweeps: each box moves towards the boxes it is joined
        // to, which untangles most crossings in a few passes.
        var preds = {};
        var succs = {};
        edges.forEach(function (e) {
            (preds[e.to] = preds[e.to] || []).push(e.from);
            (succs[e.from] = succs[e.from] || []).push(e.to);
        });
        var pos = {};
        function index() {
            cols.forEach(function (c) {
                c.forEach(function (n, i) {
                    pos[n.key] = i;
                });
            });
        }
        function sweep(c, links) {
            var w = {};
            c.forEach(function (n, i) {
                var l = (links[n.key] || []).filter(function (k) {
                    return pos[k] !== undefined;
                });
                w[n.key] = l.length
                    ? l.reduce(function (s, k) {
                          return s + pos[k];
                      }, 0) / l.length
                    : i;
            });
            c.sort(function (a, b) {
                return w[a.key] - w[b.key];
            });
        }
        index();
        for (var pass = 0; pass < 6; pass++) {
            for (var i = 1; i < cols.length; i++) {
                sweep(cols[i], preds);
                index();
            }
            for (var j = cols.length - 2; j >= 0; j--) {
                sweep(cols[j], succs);
                index();
            }
        }

        var tallest = cols.reduce(function (mx, c) {
            return Math.max(mx, c.length);
        }, 0);
        var H = HEAD + tallest * (NH + GAP_Y) + PAD;
        var W = PAD * 2 + cols.length * NW + Math.max(0, cols.length - 1) * GAP_X;
        var at = {};
        cols.forEach(function (c, ci) {
            var colH = c.length * (NH + GAP_Y) - GAP_Y;
            var y0 = HEAD + Math.max(0, (H - HEAD - PAD - colH) / 2);
            c.forEach(function (n, ri) {
                at[n.key] = { x: PAD + ci * (NW + GAP_X), y: y0 + ri * (NH + GAP_Y), col: ci };
            });
        });
        edges.forEach(function (e) {
            var a = m.index[e.from];
            var b = m.index[e.to];
            // Trouble flows downstream: an edge out of a failing box wears its
            // colour, and so does one into a box that is waiting on it.
            if (a.tone === 'error') e.tone = 'error';
            else if (e.type === 'dep' && b.state === 'waiting' && a.state !== 'ready') e.tone = 'warn';
            else if (a.tone === 'paused') e.tone = 'paused';
            else e.tone = '';
        });
        return { nodes: nodes, edges: edges, at: at, cols: cols, W: Math.max(W, 320), H: Math.max(H, 140) };
    }

    // ----- drawing it ------------------------------------------------------------

    function columnLabel(i, cols) {
        if (i === 0 && cols[0].length && cols[0][0].group === 'source') return 'Sources';
        var first = cols[0].length && cols[0][0].group === 'source' ? 1 : 0;
        return cols.length - first === 1 ? 'Applied' : 'Stage ' + (i - first + 1);
    }

    function subline(n) {
        if (n.group === 'source') return n.revision ? F.shortRev(n.revision) : n.ref || n.label;
        if (n.kind === 'HelmRelease') return (n.chart || 'chart') + ' ' + (n.revision || n.chartVersion || '');
        if (n.state !== 'ready') return n.label + (n.reason && n.reason !== 'Suspended' ? ' · ' + n.reason : '');
        return n.revision ? F.shortRev(n.revision) : n.path;
    }

    function fit(text, chars) {
        text = String(text || '');
        return text.length > chars ? text.slice(0, chars - 1) + '…' : text;
    }

    function edgePath(a, b) {
        var x1 = a.x + NW;
        var y1 = a.y + NH / 2;
        var x2 = b.x;
        var y2 = b.y + NH / 2;
        if (x2 <= x1) {
            // Same column: an arc out to the left.
            var lx = Math.min(a.x, b.x) - 30;
            return 'M' + a.x + ' ' + y1 + ' C' + lx + ' ' + y1 + ' ' + lx + ' ' + y2 + ' ' + b.x + ' ' + y2;
        }
        var bend = Math.max(30, (x2 - x1) / 2);
        return 'M' + x1 + ' ' + y1 + ' C' + (x1 + bend) + ' ' + y1 + ' ' + (x2 - bend) + ' ' + y2 + ' ' + (x2 - 6) + ' ' + y2;
    }

    function draw() {
        var m = state.model;
        var canvas = $('canvas');
        if (!m) return;
        var f = { q: state.q.trim().toLowerCase(), ns: state.ns, problems: state.problems };
        var L = layout(m, f);
        state.layout = L;
        canvas.textContent = '';

        if (!L.nodes.length) {
            var empty = el('div', 'empty');
            add(
                empty,
                K.icon(state.problems ? 'check' : 'search'),
                el(
                    'p',
                    '',
                    state.problems
                        ? 'Nothing needs you' + (state.ns ? ' in ' + state.ns : '') + '. Every source is fetching and every applier has applied.'
                        : m.nodes.length
                          ? 'Nothing matches.'
                          : 'Flux has no sources, Kustomizations or Helm releases yet.',
                ),
            );
            canvas.appendChild(empty);
            return;
        }

        // Fitting stops at 70%: smaller than that the names cannot be read, and
        // a map that scrolls sideways is better than one nobody can read.
        var zoom = state.fit ? Math.min(1, Math.max(0.7, (canvas.clientWidth - 8) / L.W)) : state.zoom;
        state.zoom = zoom;
        var root = svg('svg', { viewBox: '0 0 ' + L.W + ' ' + L.H, width: Math.round(L.W * zoom), height: Math.round(L.H * zoom), class: 'map', role: 'group' });
        root.setAttribute('aria-label', 'Delivery map: ' + L.nodes.length + ' objects');

        var defs = svg('defs', {});
        ['', 'error', 'warn', 'paused'].forEach(function (tone) {
            var mk = svg('marker', { id: 'arrow' + (tone ? '-' + tone : ''), viewBox: '0 0 10 10', refX: '7', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' });
            mk.appendChild(svg('path', { d: 'M0 1L9 5L0 9z', class: 'arrowhead ' + tone }));
            defs.appendChild(mk);
        });
        root.appendChild(defs);

        L.cols.forEach(function (c, i) {
            if (!c.length) return;
            var x = PAD + i * (NW + GAP_X);
            var t = svg('text', { x: x + 2, y: 18, class: 'col-label' });
            t.textContent = columnLabel(i, L.cols).toUpperCase() + '  ·  ' + c.length;
            root.appendChild(t);
        });

        var edgeLayer = svg('g', { class: 'edges' });
        L.edges.forEach(function (e) {
            var p = svg('path', {
                d: edgePath(L.at[e.from], L.at[e.to]),
                class: 'edge ' + e.type + (e.tone ? ' ' + e.tone : ''),
                'marker-end': 'url(#arrow' + (e.tone ? '-' + e.tone : '') + ')',
            });
            p.dataset.from = e.from;
            p.dataset.to = e.to;
            edgeLayer.appendChild(p);
        });
        root.appendChild(edgeLayer);

        var nodeLayer = svg('g', { class: 'nodes' });
        L.nodes.forEach(function (n) {
            var p = L.at[n.key];
            var g = svg('g', {
                class: 'node ' + n.tone + (n.suspended ? ' suspended' : '') + (n.state === 'progressing' ? ' busy' : '') + (n.key === state.selected ? ' selected' : ''),
                transform: 'translate(' + p.x + ' ' + p.y + ')',
                tabindex: '0',
                role: 'button',
            });
            g.dataset.key = n.key;
            g.setAttribute('aria-label', n.kind + ' ' + n.name + ', ' + n.label);
            g.appendChild(svg('rect', { class: 'box', width: NW, height: NH, rx: 10 }));
            g.appendChild(svg('rect', { class: 'stripe', x: 0, y: 0, width: 4, height: NH, rx: 2 }));
            var ic = K.icon(K.KIND_ICON[n.kind], 'node-icon');
            ic.setAttribute('x', '12');
            ic.setAttribute('y', '9');
            ic.setAttribute('width', '15');
            ic.setAttribute('height', '15');
            g.appendChild(ic);
            var name = svg('text', { x: 33, y: 21, class: 'node-name' });
            name.textContent = fit(n.name, 23);
            g.appendChild(name);
            var sub = svg('text', { x: 12, y: 39, class: 'node-sub' });
            sub.textContent = fit((n.namespace ? n.namespace + ' · ' : '') + subline(n), 28);
            g.appendChild(sub);
            g.appendChild(svg('circle', { class: 'state-dot', cx: NW - 13, cy: 15, r: 4.5 }));
            nodeLayer.appendChild(g);
        });
        root.appendChild(nodeLayer);
        canvas.appendChild(root);
        light(state.hover || state.selected);
    }

    // Lights up a node's whole line of descent, both ways, and dims the rest.
    function light(key) {
        var root = document.querySelector('svg.map');
        if (!root) return;
        var m = state.model;
        if (!key || !m.index[key]) {
            root.classList.remove('focusing');
            root.querySelectorAll('.lit').forEach(function (x) {
                x.classList.remove('lit');
            });
            return;
        }
        var up = closure(m, [key], upstream);
        var down = closure(m, [key], downstream);
        root.classList.add('focusing');
        root.querySelectorAll('.node').forEach(function (g) {
            g.classList.toggle('lit', !!(up[g.dataset.key] || down[g.dataset.key]));
        });
        root.querySelectorAll('.edge').forEach(function (p) {
            var on = (up[p.dataset.from] && up[p.dataset.to]) || (down[p.dataset.from] && down[p.dataset.to]);
            p.classList.toggle('lit', !!on);
        });
    }

    // ----- the drawer --------------------------------------------------------------

    function select(key, scroll) {
        state.selected = key || '';
        var drawer = $('drawer');
        document.querySelectorAll('svg.map .node').forEach(function (g) {
            g.classList.toggle('selected', g.dataset.key === state.selected);
        });
        light(state.selected);
        var n = state.model && state.model.index[state.selected];
        if (!n) {
            drawer.hidden = true;
            document.body.classList.remove('with-drawer');
            return;
        }
        drawDrawer(n);
        if (scroll) {
            var g = document.querySelector('svg.map .node[data-key="' + cssEscape(n.key) + '"]');
            if (g && g.scrollIntoView) g.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
        }
    }

    function cssEscape(s) {
        return window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&');
    }

    function drawDrawer(n) {
        var drawer = $('drawer');
        drawer.textContent = '';
        drawer.hidden = false;
        document.body.classList.add('with-drawer');
        var close = K.button('', 'icon-button close', 'close', function () {
            select('');
        });
        close.setAttribute('aria-label', 'Close');
        drawer.appendChild(close);
        if (state.notice) drawer.appendChild(el('p', 'notice', state.notice));
        drawer.appendChild(
            D.render(n, {
                sdk: sdk,
                model: state.model,
                onPick: function (x) {
                    if (!document.querySelector('svg.map .node[data-key="' + cssEscape(x.key) + '"]')) {
                        // Out of view under the filters: clear them so it can
                        // be shown.
                        state.q = '';
                        state.ns = '';
                        state.problems = false;
                        $('q').value = '';
                        $('ns').value = '';
                        $('problems').checked = false;
                        draw();
                    }
                    select(x.key, true);
                },
                onOpen: function (x) {
                    sdk.open(F.ref(x)).catch(fail);
                },
                onDone: function (text) {
                    state.notice = text + '.';
                    drawDrawer(n);
                    setTimeout(function () {
                        state.notice = '';
                    }, 6000);
                },
                onError: fail,
            }),
        );
    }

    // ----- wiring --------------------------------------------------------------------

    function drawLegend() {
        var legend = $('legend');
        legend.textContent = '';
        [
            ['ok', 'Ready'],
            ['info', 'Reconciling'],
            ['warn', 'Waiting'],
            ['error', 'Failing'],
            ['paused', 'Suspended'],
        ].forEach(function (p) {
            var key = el('span', 'key');
            add(key, el('i', 'dot ' + p[0]), el('span', '', p[1]));
            legend.appendChild(key);
        });
        [
            ['feed', 'reads'],
            ['dep', 'waits for'],
            ['manage', 'applied by'],
        ].forEach(function (p) {
            var key = el('span', 'key');
            var line = svg('svg', { width: 26, height: 8, class: 'edge-key', 'aria-hidden': 'true' });
            line.appendChild(svg('line', { x1: 1, y1: 4, x2: 25, y2: 4, class: 'edge ' + p[0] }));
            add(key, line, el('span', '', p[1]));
            legend.appendChild(key);
        });
    }

    function fillNamespaces(m) {
        var sel = $('ns');
        var have = Array.prototype.map.call(sel.options, function (o) {
            return o.value;
        });
        var want = [''].concat(m.namespaces);
        if (have.join('\n') === want.join('\n')) return;
        sel.textContent = '';
        want.forEach(function (ns) {
            var o = el('option', '', ns || 'All namespaces');
            o.value = ns;
            sel.appendChild(o);
        });
        sel.value = state.ns;
    }

    var canvas = $('canvas');
    canvas.addEventListener('click', function (event) {
        var g = event.target.closest && event.target.closest('.node');
        if (g) select(g.dataset.key === state.selected ? '' : g.dataset.key);
        else if (event.target === canvas || (event.target.tagName === 'svg' && state.selected)) select('');
    });
    canvas.addEventListener('dblclick', function (event) {
        var g = event.target.closest && event.target.closest('.node');
        var n = g && state.model.index[g.dataset.key];
        if (n) sdk.open(F.ref(n)).catch(fail);
    });
    canvas.addEventListener('keydown', function (event) {
        var g = event.target.closest && event.target.closest('.node');
        if (!g) return;
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            select(g.dataset.key);
        }
    });
    canvas.addEventListener('pointerover', function (event) {
        var g = event.target.closest && event.target.closest('.node');
        if (!g || g.dataset.key === state.hover) return;
        state.hover = g.dataset.key;
        light(state.hover);
    });
    canvas.addEventListener('pointerleave', function () {
        state.hover = '';
        light(state.selected);
    });
    canvas.addEventListener('pointerout', function (event) {
        var g = event.target.closest && event.target.closest('.node');
        if (g && !(event.relatedTarget && event.relatedTarget.closest && event.relatedTarget.closest('.node'))) {
            state.hover = '';
            light(state.selected);
        }
    });

    K.tooltip(canvas, '.node', function (g, into) {
        var n = state.model && state.model.index[g.dataset.key];
        return n ? K.describeNode(n, into, state.model.index) : false;
    });

    $('q').addEventListener('input', function (e) {
        state.q = e.target.value;
        draw();
    });
    $('ns').addEventListener('change', function (e) {
        state.ns = e.target.value;
        draw();
    });
    $('problems').addEventListener('change', function (e) {
        state.problems = e.target.checked;
        draw();
    });
    $('zoom-in').addEventListener('click', function () {
        state.fit = false;
        state.zoom = Math.min(2, state.zoom * 1.2);
        draw();
    });
    $('zoom-out').addEventListener('click', function () {
        state.fit = false;
        state.zoom = Math.max(0.3, state.zoom / 1.2);
        draw();
    });
    $('zoom-fit').addEventListener('click', function () {
        state.fit = true;
        draw();
    });
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && state.selected) select('');
        if (e.key === '/' && document.activeElement !== $('q')) {
            e.preventDefault();
            $('q').focus();
        }
    });

    var lastWidth = 0;
    if (typeof ResizeObserver === 'function') {
        new ResizeObserver(function () {
            var w = canvas.clientWidth;
            if (state.fit && Math.abs(w - lastWidth) > 30 && state.model) {
                lastWidth = w;
                draw();
            }
        }).observe(canvas);
    }

    // What to open on: the app's focus ("#selected=Kustomization/ns/name"),
    // or a key the overview left behind.
    function wanted() {
        var m = /selected=([^&]+)/.exec(location.hash || '');
        if (m) return Promise.resolve(decodeURIComponent(m[1]));
        if (!sdk.storage) return Promise.resolve('');
        return sdk.storage.get('map.selected').then(
            function (key) {
                if (key) sdk.storage.remove('map.selected').catch(function () {});
                return key || '';
            },
            function () {
                return '';
            },
        );
    }

    function poll(first) {
        return F.load(sdk).then(function (m) {
            $('error').hidden = true;
            if (m.sig === state.sig) return;
            state.model = m;
            state.sig = m.sig;
            fillNamespaces(m);
            draw();
            if (state.selected) {
                if (m.index[state.selected]) drawDrawer(m.index[state.selected]);
                else select('');
            }
            if (first) first(m);
        });
    }

    drawLegend();
    sdk.ready()
        .then(function (context) {
            state.ctx = context;
            return wanted();
        })
        .then(function (key) {
            var once = function () {
                if (key && state.model.index[key]) select(key, true);
            };
            var loop = function () {
                if (document.visibilityState !== 'hidden') poll().catch(fail);
                setTimeout(loop, POLL);
            };
            return poll(once).then(function () {
                setTimeout(loop, POLL);
            });
        })
        .catch(fail);

    window.FluxMap = { layout: layout };
})();

// The drawing kit the Flux pages share: icons, chips, rings, bar lists, the
// status grid, the delivery timeline and a small time chart.
//
// Everything that came from the cluster is written with textContent, never
// innerHTML: the frame is sandboxed, but a page that let an object's name run
// as markup would be handing that name the bridge.
(function () {
    'use strict';

    var F = window.Flux;
    var SVG = 'http://www.w3.org/2000/svg';

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function add(parent) {
        for (var i = 1; i < arguments.length; i++) {
            var child = arguments[i];
            if (child === null || child === undefined || child === false) continue;
            parent.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
        }
        return parent;
    }

    function svg(tag, attrs) {
        var node = document.createElementNS(SVG, tag);
        Object.keys(attrs || {}).forEach(function (k) {
            node.setAttribute(k, attrs[k]);
        });
        return node;
    }

    // Single-stroke icons on a 24-unit grid.
    var ICONS = {
        // Two currents, one feeding the other: Flux's loop.
        logo: ['M4 8c3-3 6-3 8 0s5 3 8 0', 'M4 16c3-3 6-3 8 0s5 3 8 0', 'M12 8v8'],
        git: ['M6 3v12', 'M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M18 9a9 9 0 0 1-9 9'],
        oci: ['M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M12 12l8-4.5', 'M12 12v9', 'M12 12L4 7.5'],
        helm: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 3v4', 'M12 17v4', 'M3 12h4', 'M17 12h4', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
        bucket: ['M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z', 'M4 6l2 14h12l2-14'],
        layers: ['M12 3l9 5-9 5-9-5z', 'M3 13l9 5 9-5'],
        image: ['M4 5h16v14H4z', 'M4 15l4-4 4 4 3-3 5 5'],
        bell: ['M6 16V11a6 6 0 1 1 12 0v5l2 2H4z', 'M10 20a2 2 0 0 0 4 0'],
        sync: ['M20 11a8 8 0 0 0-14.9-3.5', 'M4 4v4h4', 'M4 13a8 8 0 0 0 14.9 3.5', 'M20 20v-4h-4'],
        refresh: ['M20 12a8 8 0 1 1-2.3-5.6', 'M20 4v4h-4'],
        alert: ['M12 3l10 18H2z', 'M12 10v4', 'M12 17.5h.01'],
        check: ['M4 12.5l5 5L20 6.5'],
        close: ['M6 6l12 12', 'M18 6L6 18'],
        arrow: ['M5 12h14', 'M13 6l6 6-6 6'],
        open: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v6H4V6h6'],
        clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2'],
        search: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M20 20l-4-4'],
        pause: ['M8 5h3v14H8z', 'M13 5h3v14h-3z'],
        play: ['M7 4l13 8-13 8z'],
        wait: ['M7 3h10', 'M7 21h10', 'M8 3c0 5 8 5 8 9s-8 4-8 9', 'M16 3c0 5-8 5-8 9s8 4 8 9'],
        pending: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M8 12h.01', 'M12 12h.01', 'M16 12h.01'],
        graph: ['M5 6a2 2 0 1 0 0-.01', 'M5 18a2 2 0 1 0 0-.01', 'M19 12a2 2 0 1 0 0-.01', 'M7 6.5l10 4.5', 'M7 17.5l10-4.5'],
        server: ['M4 5h16v5H4z', 'M4 14h16v5H4z', 'M8 7.5h.01', 'M8 16.5h.01'],
        chart: ['M4 4v16h16', 'M8 15l3-4 3 2 5-6'],
        activity: ['M3 12h4l3-8 4 16 3-8h4'],
        cube: ['M12 3l8 4.5v9L12 21l-8-4.5v-9z'],
        link: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
        forward: ['M5 5l7 7-7 7', 'M13 5l7 7-7 7'],
        undo: ['M9 14L4 9l5-5', 'M4 9h10a6 6 0 0 1 0 12h-3'],
        filter: ['M4 5h16l-6 7v6l-4 2v-8z'],
    };

    var KIND_ICON = {
        GitRepository: 'git',
        OCIRepository: 'oci',
        HelmRepository: 'helm',
        HelmChart: 'helm',
        Bucket: 'bucket',
        Kustomization: 'layers',
        HelmRelease: 'helm',
        ImageRepository: 'image',
        ImagePolicy: 'image',
        ImageUpdateAutomation: 'image',
        Alert: 'bell',
        Provider: 'bell',
        Receiver: 'bell',
    };

    var STATE_ICON = {
        ready: 'check',
        static: 'check',
        failed: 'alert',
        stalled: 'alert',
        waiting: 'wait',
        progressing: 'sync',
        pending: 'pending',
        suspended: 'pause',
    };

    function icon(name, className) {
        var node = svg('svg', { viewBox: '0 0 24 24', class: 'ico' + (className ? ' ' + className : ''), 'aria-hidden': 'true' });
        (ICONS[name] || ICONS.cube).forEach(function (d) {
            node.appendChild(svg('path', { d: d }));
        });
        return node;
    }

    function chip(text, tone, iconName, title) {
        var node = el('span', 'chip' + (tone ? ' ' + tone : ''));
        if (iconName) node.appendChild(icon(iconName));
        node.appendChild(el('span', '', text));
        if (title) node.title = title;
        return node;
    }

    function stateChip(node) {
        return chip(node.label, node.tone, STATE_ICON[node.state], node.reason || '');
    }

    function button(text, className, iconName, onClick) {
        var node = el('button', className || '');
        node.type = 'button';
        if (iconName) node.appendChild(icon(iconName));
        if (text) node.appendChild(el('span', '', text));
        if (onClick) node.addEventListener('click', onClick);
        return node;
    }

    function link(text, onClick, title) {
        var node = el('button', 'link', text);
        node.type = 'button';
        if (title) node.title = title;
        node.addEventListener('click', onClick);
        return node;
    }

    function about(sdk, plugin, onError) {
        if (!plugin || !plugin.links || !plugin.links.length) return null;
        var row = el('div', 'about');
        row.appendChild(el('span', 'about-label', plugin.version ? 'Plugin ' + plugin.version + ' ·' : 'About'));
        plugin.links.forEach(function (l) {
            row.appendChild(
                link(
                    l.label,
                    function () {
                        sdk.openUrl(l.url).catch(onError || function () {});
                    },
                    l.url,
                ),
            );
        });
        return row;
    }

    function age(t, now) {
        if (!t) return '';
        var seconds = Math.max(0, ((now || Date.now()) - t) / 1000);
        if (seconds < 10) return 'just now';
        if (seconds < 90) return Math.round(seconds) + 's ago';
        if (seconds < 5400) return Math.round(seconds / 60) + 'm ago';
        if (seconds < 172800) return Math.round(seconds / 3600) + 'h ago';
        return Math.round(seconds / 86400) + 'd ago';
    }

    function plural(n, one, many) {
        return n + ' ' + (n === 1 ? one : many || one + 's');
    }

    function rev(text, title) {
        var node = el('code', 'rev', F.shortRev(text));
        node.title = title || text;
        return node;
    }

    // ----- rings and bars ------------------------------------------------------

    // A ring of a count's parts, worst first from twelve o'clock, with the
    // ready share written in the middle.
    // parts: [{ tone, count, label }]
    function ring(parts, total, opts) {
        opts = opts || {};
        var size = opts.size || 92;
        var stroke = opts.stroke || 9;
        var r = (size - stroke) / 2;
        var c = 2 * Math.PI * r;
        var node = svg('svg', { viewBox: '0 0 ' + size + ' ' + size, class: 'ring', width: size, height: size, role: 'img' });
        node.appendChild(svg('circle', { cx: size / 2, cy: size / 2, r: r, class: 'ring-track', 'stroke-width': stroke }));
        var at = 0;
        var gap = parts.filter(function (p) {
            return p.count > 0;
        }).length > 1 ? 2 : 0;
        parts.forEach(function (p) {
            if (!p.count || !total) return;
            var len = (p.count / total) * c;
            var seg = svg('circle', {
                cx: size / 2,
                cy: size / 2,
                r: r,
                class: 'ring-seg ' + p.tone,
                'stroke-width': stroke,
                'stroke-dasharray': Math.max(0.5, len - gap) + ' ' + c,
                'stroke-dashoffset': String(-at),
                transform: 'rotate(-90 ' + size / 2 + ' ' + size / 2 + ')',
            });
            var t = svg('title', {});
            t.textContent = p.label + ': ' + p.count;
            seg.appendChild(t);
            node.appendChild(seg);
            at += len;
        });
        var big = svg('text', { x: size / 2, y: size / 2 + (opts.sub ? 1 : 6), class: 'ring-big', 'text-anchor': 'middle' });
        big.textContent = opts.center !== undefined ? opts.center : String(total);
        node.appendChild(big);
        if (opts.sub) {
            var sub = svg('text', { x: size / 2, y: size / 2 + 16, class: 'ring-sub', 'text-anchor': 'middle' });
            sub.textContent = opts.sub;
            node.appendChild(sub);
        }
        node.setAttribute(
            'aria-label',
            parts
                .filter(function (p) {
                    return p.count;
                })
                .map(function (p) {
                    return p.label + ' ' + p.count;
                })
                .join(', ') || 'none',
        );
        return node;
    }

    // Labelled horizontal bars, each scaled to the largest.
    // rows: [{ label, value, text?, tone?, title?, onPick? }] -- text, when
    // given, is written in place of the value.
    function barList(rows, opts) {
        opts = opts || {};
        var max = rows.reduce(function (m, r) {
            return Math.max(m, r.value);
        }, 0);
        var list = el('div', 'barlist');
        rows.forEach(function (r) {
            var row = r.onPick ? button('', 'bar-row', null, r.onPick) : el('div', 'bar-row');
            var label = el('span', 'bar-label', r.label);
            label.title = r.title || r.label;
            var track = el('span', 'bar-track');
            var fill = el('i', 'bar-fill ' + (r.tone || 'accent'));
            fill.style.width = (max ? Math.max(2, (r.value / max) * 100) : 0) + '%';
            track.appendChild(fill);
            add(row, label, track, el('span', 'bar-value', r.text !== undefined ? r.text : opts.format ? opts.format(r.value) : String(r.value)));
            list.appendChild(row);
        });
        return list;
    }

    // ----- the status grid -----------------------------------------------------

    // Every object as a small square, in rows by kind, worst first: the one
    // red square among sixty green ones is what the eye finds first. Squares
    // shrink to fit rather than scroll.
    // groups: [{ label, nodes }]  opts: { width, onPick(key) }
    function statusGrid(groups, opts) {
        var wrap = el('div', 'grid-box');
        var width = Math.max(220, opts.width || 420);
        var most = groups.reduce(function (m, g) {
            return Math.max(m, g.nodes.length);
        }, 1);
        var cell = 18;
        var labelW = 0;
        while (cell > 8) {
            var cols = Math.floor((width - labelW) / (cell + 3));
            var rows = groups.reduce(function (n, g) {
                return n + Math.max(1, Math.ceil(g.nodes.length / Math.max(1, cols)));
            }, 0);
            if (rows * (cell + 3) + groups.length * 22 < (opts.maxHeight || 240) || most <= cols) break;
            cell -= 2;
        }
        var perRow = Math.max(1, Math.floor(width / (cell + 3)));
        groups.forEach(function (g) {
            if (!g.nodes.length) return;
            var head = el('div', 'grid-head');
            add(head, icon(g.icon || 'cube'), el('span', '', g.label), el('span', 'faint', String(g.nodes.length)));
            wrap.appendChild(head);
            var rowsNeeded = Math.ceil(g.nodes.length / perRow);
            var H = rowsNeeded * (cell + 3);
            var W = Math.min(g.nodes.length, perRow) * (cell + 3);
            var node = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, class: 'squares', role: 'group' });
            node.setAttribute('aria-label', g.label);
            g.nodes.forEach(function (n, i) {
                var x = (i % perRow) * (cell + 3);
                var y = Math.floor(i / perRow) * (cell + 3);
                var sq = svg('rect', {
                    x: x,
                    y: y,
                    width: cell,
                    height: cell,
                    rx: Math.max(2, cell / 5),
                    class: 'cell ' + n.tone + (n.state === 'progressing' ? ' busy' : ''),
                    tabindex: '0',
                    role: 'button',
                });
                sq.setAttribute('aria-label', n.kind + ' ' + n.name + ', ' + n.label);
                sq.dataset.key = n.key;
                node.appendChild(sq);
            });
            wrap.appendChild(node);
        });
        wrap.addEventListener('click', function (event) {
            var c = event.target.closest && event.target.closest('.cell');
            if (c && opts.onPick) opts.onPick(c.dataset.key);
        });
        wrap.addEventListener('keydown', function (event) {
            if ((event.key === 'Enter' || event.key === ' ') && event.target.classList && event.target.classList.contains('cell') && opts.onPick) {
                event.preventDefault();
                opts.onPick(event.target.dataset.key);
            }
        });
        return wrap;
    }

    // ----- the tooltip -----------------------------------------------------------

    // One floating tip for a root, filled by `describe` for whatever element
    // matching `selector` is under the pointer or has the keyboard.
    function tooltip(root, selector, describe) {
        var tip = el('div', 'tip');
        tip.hidden = true;
        tip.setAttribute('role', 'tooltip');
        document.body.appendChild(tip);

        function place(x0, y0) {
            var pad = 14;
            var x = x0 + pad;
            var y = y0 + pad;
            if (x + tip.offsetWidth > window.innerWidth - 8) x = x0 - tip.offsetWidth - pad;
            if (y + tip.offsetHeight > window.innerHeight - 8) y = y0 - tip.offsetHeight - pad;
            tip.style.left = Math.max(8, x) + 'px';
            tip.style.top = Math.max(8, y) + 'px';
        }

        function show(target, x, y) {
            tip.textContent = '';
            if (!describe(target, tip)) {
                tip.hidden = true;
                return;
            }
            tip.hidden = false;
            place(x, y);
        }

        root.addEventListener('pointerover', function (event) {
            var target = event.target.closest && event.target.closest(selector);
            if (target) show(target, event.clientX, event.clientY);
        });
        root.addEventListener('pointermove', function (event) {
            if (!tip.hidden) place(event.clientX, event.clientY);
        });
        root.addEventListener('pointerout', function (event) {
            var target = event.target.closest && event.target.closest(selector);
            if (target && !target.contains(event.relatedTarget)) tip.hidden = true;
        });
        root.addEventListener('focusin', function (event) {
            var target = event.target.closest && event.target.closest(selector);
            if (!target) return;
            var box = target.getBoundingClientRect();
            show(target, box.right, box.bottom);
        });
        root.addEventListener('focusout', function () {
            tip.hidden = true;
        });
        return tip;
    }

    function describeNode(n, into, index) {
        var head = el('div', 'tip-head');
        add(head, icon(KIND_ICON[n.kind]), el('strong', 'tip-title', n.name));
        into.appendChild(head);
        into.appendChild(el('div', 'tip-sub', n.kind + (n.namespace ? ' · ' + n.namespace : '')));
        var chips = el('div', 'tip-chips');
        chips.appendChild(stateChip(n));
        if (n.revision) chips.appendChild(rev(n.revision));
        into.appendChild(chips);
        var what = F.describe(n, index || {});
        if (what) into.appendChild(el('div', 'tip-sub mono', what));
        if (n.message && n.state !== 'ready') into.appendChild(el('div', 'tip-note', clip(n.message, 280)));
        return true;
    }

    function clip(s, max) {
        s = String(s || '');
        return s.length > max ? s.slice(0, max - 1) + '…' : s;
    }

    // ----- the delivery timeline -------------------------------------------------

    // Every dated thing the objects remember, as dots on a time axis, one lane
    // each for sources, appliers and image automation. Close dots stack into
    // a little column rather than hide each other.
    // opts: { width, from, to, onPick(key) }
    function timeline(moments, opts) {
        var LANES = [
            { id: 'source', label: 'Sources fetched' },
            { id: 'apply', label: 'Applied & released' },
            { id: 'image', label: 'Image updates' },
        ].filter(function (l) {
            return l.id !== 'image' || moments.some(function (m) {
                return m.lane === 'image';
            });
        });
        var width = Math.max(320, opts.width || 700);
        var left = 132;
        var right = 14;
        var laneH = 44;
        var top = 8;
        var H = top + LANES.length * laneH + 26;
        var from = opts.from;
        var to = opts.to;
        var x = function (t) {
            return left + ((t - from) / (to - from)) * (width - left - right);
        };
        var node = svg('svg', { viewBox: '0 0 ' + width + ' ' + H, class: 'timeline', width: width, height: H, role: 'img' });
        node.setAttribute('aria-label', moments.length + ' changes in the period shown');

        // Day or hour ticks, whichever gives a readable number of them.
        var span = to - from;
        var step = span <= 26 * 3600e3 ? 3 * 3600e3 : span <= 8 * 86400e3 ? 86400e3 : 7 * 86400e3;
        var first = Math.ceil(from / step) * step;
        if (step >= 86400e3) {
            var d = new Date(from);
            d.setHours(24, 0, 0, 0);
            first = d.getTime();
        }
        for (var t = first; t <= to; t += step) {
            var gx = x(t);
            node.appendChild(svg('line', { x1: gx, x2: gx, y1: top, y2: H - 22, class: 'grid-line' }));
            var lab = svg('text', { x: gx, y: H - 8, class: 'axis', 'text-anchor': 'middle' });
            var dt = new Date(t);
            lab.textContent = step < 86400e3 ? pad2(dt.getHours()) + ':00' : dt.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });
            node.appendChild(lab);
        }

        LANES.forEach(function (lane, i) {
            var y = top + i * laneH;
            node.appendChild(svg('rect', { x: left, y: y + 4, width: width - left - right, height: laneH - 8, rx: 6, class: 'lane' }));
            var name = svg('text', { x: 0, y: y + laneH / 2 + 4, class: 'lane-label' });
            name.textContent = lane.label;
            node.appendChild(name);

            var bins = {};
            moments
                .filter(function (m) {
                    return m.lane === lane.id && m.at >= from && m.at <= to;
                })
                .sort(function (a, b) {
                    // Failures last, so they are drawn on top.
                    return (a.tone === 'error' ? 1 : 0) - (b.tone === 'error' ? 1 : 0) || a.at - b.at;
                })
                .forEach(function (m) {
                    var cx = x(m.at);
                    var bin = Math.round(cx / 9);
                    var stack = (bins[bin] = (bins[bin] || 0) + 1);
                    if (stack > 3) return;
                    var cy = y + laneH / 2 + (stack === 1 ? 0 : stack === 2 ? -9 : 9);
                    var dot = svg('circle', { cx: cx, cy: cy, r: m.tone === 'error' ? 5.5 : 4.5, class: 'dot ' + m.tone, tabindex: '0', role: 'button' });
                    dot.dataset.key = m.node.key;
                    dot.dataset.at = String(m.at);
                    dot.dataset.what = m.what;
                    dot.setAttribute('aria-label', m.node.name + ' ' + m.what);
                    node.appendChild(dot);
                });
        });

        // Now, as a line, so "the last dot was two days ago" reads at once.
        node.appendChild(svg('line', { x1: x(to), x2: x(to), y1: top, y2: H - 22, class: 'now-line' }));

        node.addEventListener('click', function (event) {
            var dot = event.target.closest && event.target.closest('.dot');
            if (dot && opts.onPick) opts.onPick(dot.dataset.key);
        });
        node.addEventListener('keydown', function (event) {
            if (event.key === 'Enter' && event.target.classList && event.target.classList.contains('dot') && opts.onPick) opts.onPick(event.target.dataset.key);
        });
        return node;
    }

    function pad2(n) {
        return n < 10 ? '0' + n : String(n);
    }

    // ----- a time chart ------------------------------------------------------------

    var UNIT = {
        seconds: function (v) {
            return v < 1 ? Math.round(v * 1000) + ' ms' : v < 60 ? v.toFixed(v < 10 ? 2 : 1) + ' s' : (v / 60).toFixed(1) + ' min';
        },
        'ops/s': function (v) {
            return (v < 10 ? v.toFixed(2) : Math.round(v)) + '/s';
        },
        count: function (v) {
            return String(Math.round(v));
        },
        cores: function (v) {
            return v < 1 ? Math.round(v * 1000) + 'm' : v.toFixed(2);
        },
        bytes: function (v) {
            if (v < 1024) return Math.round(v) + ' B';
            if (v < 1048576) return Math.round(v / 1024) + ' KiB';
            if (v < 1073741824) return Math.round(v / 1048576) + ' MiB';
            return (v / 1073741824).toFixed(1) + ' GiB';
        },
    };

    function formatter(unit) {
        return (
            UNIT[unit] ||
            function (v) {
                return Math.abs(v) >= 100 ? String(Math.round(v)) : String(Math.round(v * 100) / 100);
            }
        );
    }

    // A Prometheus chart as lines, with a legend and a crosshair that reads
    // every series at the time under the pointer.
    // opts: { width, height, colour(i, name) }
    function lineChart(chart, opts) {
        var fmt = formatter(chart.unit);
        var width = Math.max(240, opts.width || 400);
        var H = opts.height || 150;
        var left = 58;
        var right = 8;
        var top = 8;
        var bottom = 20;
        var series = chart.series
            .filter(function (s) {
                return s.points && s.points.length;
            })
            .slice(0, 8);
        var wrap = el('div', 'tchart');
        if (!series.length) {
            wrap.appendChild(el('p', 'quiet', chart.error || 'No data in this window.'));
            return wrap;
        }
        var t0 = Infinity;
        var t1 = -Infinity;
        var max = 0;
        series.forEach(function (s) {
            s.points.forEach(function (p) {
                t0 = Math.min(t0, p.t);
                t1 = Math.max(t1, p.t);
                max = Math.max(max, p.v);
            });
        });
        if (t1 === t0) t1 = t0 + 60;
        max = niceMax(max);
        var x = function (t) {
            return left + ((t - t0) / (t1 - t0)) * (width - left - right);
        };
        var y = function (v) {
            return top + (1 - v / max) * (H - top - bottom);
        };
        var node = svg('svg', { viewBox: '0 0 ' + width + ' ' + H, width: width, height: H, class: 'lines', role: 'img' });
        node.setAttribute('aria-label', chart.label);
        [0, 0.5, 1].forEach(function (f) {
            var gy = y(max * f);
            node.appendChild(svg('line', { x1: left, x2: width - right, y1: gy, y2: gy, class: 'grid-line' }));
            var lab = svg('text', { x: left - 6, y: gy + 4, class: 'axis', 'text-anchor': 'end' });
            lab.textContent = fmt(max * f);
            node.appendChild(lab);
        });
        [t0, t1].forEach(function (t, i) {
            var lab = svg('text', { x: x(t), y: H - 4, class: 'axis', 'text-anchor': i ? 'end' : 'start' });
            var d = new Date(t * 1000);
            lab.textContent = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
            node.appendChild(lab);
        });
        series.forEach(function (s, i) {
            var d = '';
            var prev = null;
            s.points.forEach(function (p) {
                // A gap of more than three steps is a gap, not a slope.
                var jump = prev && p.t - prev.t > ((t1 - t0) / Math.max(1, s.points.length)) * 3;
                d += (d && !jump ? 'L' : 'M') + x(p.t).toFixed(1) + ' ' + y(p.v).toFixed(1);
                prev = p;
            });
            var path = svg('path', { d: d, class: 'series' });
            path.style.stroke = opts.colour(i, s.name);
            node.appendChild(path);
        });
        var cross = svg('line', { y1: top, y2: H - bottom, class: 'crosshair', visibility: 'hidden' });
        node.appendChild(cross);
        var hit = svg('rect', { x: left, y: top, width: width - left - right, height: H - top - bottom, class: 'hit' });
        node.appendChild(hit);
        wrap.appendChild(node);

        var legend = el('div', 'legend');
        var values = [];
        series.forEach(function (s, i) {
            var key = el('span', 'key');
            var sw = el('i', 'swatch');
            sw.style.background = opts.colour(i, s.name);
            var val = el('strong', '', fmt(s.points[s.points.length - 1].v));
            values.push(val);
            add(key, sw, el('span', '', s.name || chart.label), val);
            legend.appendChild(key);
        });
        wrap.appendChild(legend);

        function at(event) {
            var box = node.getBoundingClientRect();
            var px = ((event.clientX - box.left) / box.width) * width;
            var t = t0 + ((px - left) / (width - left - right)) * (t1 - t0);
            cross.setAttribute('x1', String(px));
            cross.setAttribute('x2', String(px));
            cross.setAttribute('visibility', 'visible');
            series.forEach(function (s, i) {
                var best = s.points[0];
                s.points.forEach(function (p) {
                    if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
                });
                values[i].textContent = fmt(best.v);
            });
        }
        hit.addEventListener('pointermove', at);
        hit.addEventListener('pointerleave', function () {
            cross.setAttribute('visibility', 'hidden');
            series.forEach(function (s, i) {
                values[i].textContent = fmt(s.points[s.points.length - 1].v);
            });
        });
        return wrap;
    }

    function niceMax(v) {
        if (!(v > 0)) return 1;
        var p = Math.pow(10, Math.floor(Math.log10(v)));
        var n = v / p;
        return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
    }

    // ----- running actions ---------------------------------------------------------

    // Runs one of the manifest's actions. The app asks the user first; a "no"
    // is not an error worth showing.
    function run(sdk, actionId, node) {
        return sdk.run(actionId, { kind: node.appKind, namespace: node.namespace, name: node.name }).then(
            function () {
                return true;
            },
            function (err) {
                if (/declined/.test((err && err.message) || '')) return false;
                throw err;
            },
        );
    }

    // Runs one verb -- reconcile, suspend, resume -- on many nodes. Nodes of
    // different kinds take different actions, so there is one question per
    // kind, each naming every object it covers. An app without runAll asks
    // about each object in turn.
    // Resolves { done, failed: [{ name, error }], declined }.
    function runAll(sdk, what, nodes) {
        var groups = {};
        var order = [];
        nodes.forEach(function (n) {
            var id = F.actionId(n, what);
            if (!id) return;
            if (!groups[id]) {
                groups[id] = [];
                order.push(id);
            }
            groups[id].push(n);
        });
        var result = { done: 0, failed: [], declined: false };
        return order
            .reduce(function (chain, id) {
                return chain.then(function () {
                    if (result.declined) return null;
                    var list = groups[id];
                    if (sdk.runAll) {
                        return sdk
                            .runAll(
                                id,
                                list.map(function (n) {
                                    return { namespace: n.namespace, name: n.name };
                                }),
                            )
                            .then(
                                function (r) {
                                    result.done += r.done;
                                    result.failed = result.failed.concat(r.failed || []);
                                },
                                function (err) {
                                    if (/declined/.test((err && err.message) || '')) result.declined = true;
                                    else throw err;
                                },
                            );
                    }
                    return list.reduce(function (c, n) {
                        return c.then(function () {
                            if (result.declined) return null;
                            return run(sdk, id, n).then(function (ok) {
                                if (ok) result.done++;
                                else result.declined = true;
                            });
                        });
                    }, Promise.resolve());
                });
            }, Promise.resolve())
            .then(function () {
                return result;
            });
    }

    // A stacked bar of states, worst first, each part a button that filters
    // to it. parts: [{ id, label, tone, count }]
    function stateBar(parts, active, onPick) {
        var total = parts.reduce(function (n, p) {
            return n + p.count;
        }, 0);
        var wrap = el('div', 'statebar');
        var bar = el('div', 'statebar-bar');
        var keys = el('div', 'statebar-keys');
        parts.forEach(function (p) {
            if (!p.count) return;
            var seg = el('i', 'seg ' + p.tone + (active && active !== p.id ? ' faded' : ''));
            seg.style.flexGrow = String(p.count);
            seg.title = p.label + ': ' + p.count;
            bar.appendChild(seg);
            var key = button('', 'statebar-key' + (active === p.id ? ' on' : ''), null, function () {
                onPick(active === p.id ? '' : p.id);
            });
            key.setAttribute('aria-pressed', String(active === p.id));
            add(key, el('i', 'dot ' + p.tone), el('span', '', p.label), el('strong', '', String(p.count)));
            keys.appendChild(key);
        });
        if (!total) bar.appendChild(el('i', 'seg muted'));
        add(wrap, bar, keys);
        return wrap;
    }

    // Columns over days, each stacked from its parts: how many releases a day,
    // and how many of them failed. bins: [{ at, parts: [{ tone, count, label }] }]
    function columns(bins, opts) {
        var width = Math.max(240, opts.width || 400);
        var H = opts.height || 120;
        var left = 26;
        var bottom = 18;
        var top = 6;
        var max = bins.reduce(function (m, b) {
            return Math.max(
                m,
                b.parts.reduce(function (n, p) {
                    return n + p.count;
                }, 0),
            );
        }, 0);
        max = Math.max(1, Math.ceil(max));
        var step = (width - left - 4) / Math.max(1, bins.length);
        var bw = Math.max(2, Math.min(18, step - 3));
        var y = function (v) {
            return top + (1 - v / max) * (H - top - bottom);
        };
        var node = svg('svg', { viewBox: '0 0 ' + width + ' ' + H, width: width, height: H, class: 'columns-chart', role: 'img' });
        node.setAttribute('aria-label', opts.label || 'Columns');
        [0, max].forEach(function (v) {
            node.appendChild(svg('line', { x1: left, x2: width - 4, y1: y(v), y2: y(v), class: 'grid-line' }));
            var t = svg('text', { x: left - 6, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' });
            t.textContent = String(v);
            node.appendChild(t);
        });
        bins.forEach(function (b, i) {
            var x = left + i * step + (step - bw) / 2;
            var at = 0;
            b.parts.forEach(function (p) {
                if (!p.count) return;
                var y1 = y(at + p.count);
                var rect = svg('rect', { x: x, y: y1, width: bw, height: Math.max(1, y(at) - y1 - (at ? 1 : 0)), rx: 2, class: 'col ' + p.tone });
                var t = svg('title', {});
                t.textContent = new Date(b.at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) + ': ' + p.count + ' ' + p.label;
                rect.appendChild(t);
                node.appendChild(rect);
                at += p.count;
            });
            if (opts.tick && opts.tick(b, i)) {
                var lab = svg('text', { x: x + bw / 2, y: H - 4, class: 'axis', 'text-anchor': 'middle' });
                lab.textContent = opts.tick(b, i);
                node.appendChild(lab);
            }
        });
        return node;
    }

    window.FluxKit = {
        runAll: runAll,
        stateBar: stateBar,
        columns: columns,
        el: el,
        add: add,
        svg: svg,
        icon: icon,
        KIND_ICON: KIND_ICON,
        STATE_ICON: STATE_ICON,
        chip: chip,
        stateChip: stateChip,
        button: button,
        link: link,
        about: about,
        age: age,
        plural: plural,
        rev: rev,
        clip: clip,
        ring: ring,
        barList: barList,
        statusGrid: statusGrid,
        tooltip: tooltip,
        describeNode: describeNode,
        timeline: timeline,
        lineChart: lineChart,
        formatter: formatter,
        run: run,
    };
})();

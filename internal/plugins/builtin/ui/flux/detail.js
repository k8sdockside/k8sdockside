// One Flux object in full: what state it is in and why, what it reads, what it
// waits on and what waits on it, what it applied, and the buttons that act on
// it. Drawn in the delivery map's drawer and as the panel in an object's own
// detail view, so the two always say the same thing.
(function () {
    'use strict';

    var F = window.Flux;
    var K = window.FluxKit;
    var el = K.el;
    var add = K.add;

    // The order buttons are drawn in, whatever order the app offers them.
    var ORDER = ['reconcile', 'reset', 'force', 'resume', 'suspend'];

    function fact(grid, label, value) {
        if (value === null || value === undefined || value === '') return;
        add(grid, el('dt', '', label), add(el('dd', ''), value));
    }

    function nodeChip(n, onPick) {
        var b = K.button('', 'node-chip ' + n.tone, K.KIND_ICON[n.kind], function () {
            onPick(n);
        });
        add(b, el('span', '', n.name), el('i', 'dot ' + n.tone));
        b.title = n.kind + ' ' + (n.namespace ? n.namespace + '/' : '') + n.name + ' · ' + n.label;
        return b;
    }

    function chips(keys, m, onPick, missing) {
        var row = el('div', 'chips');
        keys.forEach(function (k) {
            var n = m.index[k];
            if (n) row.appendChild(nodeChip(n, onPick));
            else if (missing) row.appendChild(K.chip(k.split('/').slice(1).join('/') + ' (missing)', 'error', 'alert', 'No such object'));
        });
        return row.childNodes.length ? row : null;
    }

    // The actions the app offers on this object right now, as buttons.
    function actions(sdk, n, opts) {
        var row = el('div', 'detail-actions');
        if (!sdk.actions || !F.actionId(n, 'reconcile')) return Promise.resolve(row);
        return sdk.actions({ kind: n.appKind, namespace: n.namespace, name: n.name }).then(
            function (offered) {
                offered
                    .filter(function (a) {
                        return a.pluginId === 'flux';
                    })
                    .sort(function (a, b) {
                        return ORDER.indexOf(a.id.split('-')[0]) - ORDER.indexOf(b.id.split('-')[0]);
                    })
                    .forEach(function (a, i) {
                        var verb = a.id.split('-')[0];
                        var iconName = { reconcile: 'refresh', suspend: 'pause', resume: 'play', force: 'forward', reset: 'undo' }[verb];
                        row.appendChild(
                            K.button(a.label, (i === 0 ? 'primary ' : '') + (a.tone === 'danger' ? 'danger ' : '') + 'small', iconName, function () {
                                K.run(sdk, a.id, n).then(function (done) {
                                    if (done && opts.onDone) opts.onDone(a.done || a.label);
                                }, opts.onError);
                            }),
                        );
                    });
                // Reconciling a Kustomization or release fetches nothing new;
                // with its source first, it does -- what `flux reconcile
                // --with-source` does.
                var src = opts.model.index[n.sourceKey];
                var srcAction = src && F.actionId(src, 'reconcile');
                var mine = F.actionId(n, 'reconcile');
                if (srcAction && !n.suspended && !src.suspended && (n.kind === 'Kustomization' || n.kind === 'HelmRelease')) {
                    row.appendChild(
                        K.button('With source', 'small', 'sync', function () {
                            K.run(sdk, srcAction, src)
                                .then(function (done) {
                                    return done ? K.run(sdk, mine, n) : false;
                                })
                                .then(function (done) {
                                    if (done && opts.onDone) opts.onDone('Asked Flux to fetch ' + src.name + ' and reconcile ' + n.name);
                                }, opts.onError);
                        }),
                    );
                }
                return row;
            },
            function () {
                return row;
            },
        );
    }

    // Everything about one node. opts: { sdk, model, onPick(node), onOpen(node),
    // onDone(text), onError(err), compact }
    function render(n, opts) {
        var m = opts.model;
        var box = el('div', 'detail');

        var head = el('div', 'detail-head');
        var ic = el('span', 'detail-icon ' + n.tone);
        ic.appendChild(K.icon(K.KIND_ICON[n.kind]));
        var title = el('div', 'detail-title');
        add(title, el('h2', '', n.name), el('div', 'faint', n.kind + (n.namespace ? ' · ' + n.namespace : '')));
        add(head, ic, title, K.stateChip(n));
        if (!opts.compact) box.appendChild(head);

        if (n.message && n.state !== 'ready') {
            var msg = el('div', 'detail-message ' + n.tone);
            if (n.reason) msg.appendChild(el('strong', '', n.reason.replace(/([a-z])([A-Z])/g, '$1 $2')));
            msg.appendChild(el('p', '', n.message));
            box.appendChild(msg);
        } else if (opts.compact) {
            var line = el('div', 'detail-state');
            add(line, K.stateChip(n), n.since ? el('span', 'faint small', (n.state === 'ready' ? 'ready since ' : 'since ') + K.age(n.since)) : null);
            box.appendChild(line);
        }

        var slot = el('div', 'detail-actions-slot');
        box.appendChild(slot);
        actions(opts.sdk, n, opts).then(function (row) {
            if (!opts.compact)
                row.appendChild(
                    K.button('Open', 'small ghost', 'open', function () {
                        opts.onOpen(n);
                    }),
                );
            if (row.childNodes.length) slot.appendChild(row);
        });

        var grid = el('dl', 'facts');
        var src = m.index[n.sourceKey];
        if (n.group === 'source') {
            var url = el('span', 'mono wrap', n.url);
            fact(grid, n.kind === 'Bucket' ? 'Endpoint' : 'URL', n.url ? url : null);
            fact(grid, 'Follows', n.ref);
            fact(grid, 'Revision', n.revision ? K.rev(n.revision) : null);
            fact(grid, 'Changed', n.changedAt ? K.age(n.changedAt) : null);
            if (n.size) fact(grid, 'Artifact', size(n.size));
        }
        if (n.kind === 'Kustomization') {
            fact(grid, 'Source', src ? nodeChip(src, opts.onPick) : n.sourceKey ? K.chip(n.sourceKey.replace(/\/\//, '/') + ' (missing)', 'error', 'alert') : null);
            fact(grid, 'Path', el('span', 'mono', n.path));
            fact(grid, 'Applied', n.revision ? K.rev(n.revision) : el('span', 'faint', 'nothing yet'));
            if (n.attempted && n.attempted !== n.revision) fact(grid, 'Tried', K.rev(n.attempted, 'The revision Flux last tried and could not apply'));
            fact(grid, 'Into', n.targetNamespace || null);
            fact(grid, 'Prune', n.prune ? 'yes — removed from Git means removed here' : 'no');
        }
        if (n.kind === 'HelmRelease') {
            fact(grid, 'Chart', el('span', 'mono', (n.chart || '?') + (n.revision ? ' ' + n.revision : n.chartVersion ? ' ' + n.chartVersion : '')));
            if (n.appVersion) fact(grid, 'App version', n.appVersion);
            fact(grid, 'From', src ? nodeChip(src, opts.onPick) : null);
            fact(grid, 'Release', el('span', 'mono', (n.targetNamespace ? n.targetNamespace + '/' : '') + n.releaseName));
            if (n.failures) fact(grid, 'Failures', K.chip(K.plural(n.failures, 'failed attempt'), 'error', 'alert'));
        }
        if (n.kind === 'HelmChart') {
            fact(grid, 'Chart', n.ref);
            fact(grid, 'From', src ? nodeChip(src, opts.onPick) : null);
        }
        fact(grid, 'Every', n.interval ? F.durationText(n.interval) : null);
        if (n.managedBy && m.index[n.managedBy]) fact(grid, 'Applied by', nodeChip(m.index[n.managedBy], opts.onPick));
        fact(grid, 'Waits for', chips(n.dependsOn, m, opts.onPick, true));
        fact(grid, 'Needed by', chips(n.requiredBy, m, opts.onPick));
        if (n.group === 'source') fact(grid, 'Read by', chips(n.consumers, m, opts.onPick) || el('span', 'faint', 'nothing — no Kustomization or release uses it'));
        if (n.manages.length) fact(grid, 'Applies', chips(n.manages, m, opts.onPick));
        box.appendChild(grid);

        if (n.kind === 'Kustomization' && n.inventory.length) {
            var byKind = {};
            n.inventory.forEach(function (e) {
                byKind[e.kind] = (byKind[e.kind] || 0) + 1;
            });
            var kinds = Object.keys(byKind).sort(function (a, b) {
                return byKind[b] - byKind[a] || a.localeCompare(b);
            });
            var section = el('div', 'detail-section');
            section.appendChild(el('h3', 'sub-head', 'What it applied · ' + n.inventory.length));
            section.appendChild(
                K.barList(
                    kinds.slice(0, opts.compact ? 6 : 8).map(function (k) {
                        return { label: k, value: byKind[k], tone: 'accent' };
                    }),
                ),
            );
            if (kinds.length > (opts.compact ? 6 : 8)) section.appendChild(el('p', 'quiet small', '+ ' + (kinds.length - (opts.compact ? 6 : 8)) + ' more kinds'));
            box.appendChild(section);
        }

        if (n.kind === 'HelmRelease' && n.history.length) {
            var hist = el('div', 'detail-section');
            hist.appendChild(el('h3', 'sub-head', 'Releases'));
            var list = el('ol', 'history');
            n.history.slice(0, 6).forEach(function (h) {
                var tone = h.status === 'deployed' ? 'ok' : h.status === 'failed' ? 'error' : 'muted';
                var li = el('li', tone);
                add(li, el('i', 'dot ' + tone), el('span', 'mono', h.chart + ' ' + h.version), h.appVersion ? el('span', 'faint', ' app ' + h.appVersion) : null, el('span', 'history-status', h.status), el('span', 'faint small', h.at ? K.age(h.at) : ''));
                if (h.release) li.title = 'Helm release revision ' + h.release;
                list.appendChild(li);
            });
            hist.appendChild(list);
            box.appendChild(hist);
        }
        return box;
    }

    function size(bytes) {
        if (bytes < 1024) return bytes + ' B';
        if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KiB';
        return (bytes / 1048576).toFixed(1) + ' MiB';
    }

    window.FluxDetail = { render: render };
})();

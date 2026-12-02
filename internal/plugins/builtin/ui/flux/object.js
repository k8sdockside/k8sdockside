// The Flux panel in a Kustomization's, Helm release's or source's own detail
// view: its state and why, what it reads and what waits on it, what it applied
// or released, and the plugin's buttons for it. It reads every Flux object, not
// just this one, because "waits for apps-infra, which is failing" is the
// answer, and it takes the other objects to give it.
(function () {
    'use strict';

    var sdk = window.k8sdockside;
    var F = window.Flux;
    var K = window.FluxKit;
    var D = window.FluxDetail;
    var el = K.el;
    var add = K.add;
    var POLL = 5000;

    var state = { ctx: null, key: '', sig: '', notice: '' };

    var $ = function (id) {
        return document.getElementById(id);
    };

    function fail(err) {
        $('error').textContent = (err && err.message) || String(err);
        $('error').hidden = false;
    }

    function kindName(appKind) {
        var names = Object.keys(F.KINDS);
        for (var i = 0; i < names.length; i++) if (F.KINDS[names[i]] === appKind) return names[i];
        return '';
    }

    function draw(m) {
        var root = $('root');
        var n = m.index[state.key];
        var sig = m.sig + state.notice;
        if (sig === state.sig) return;
        state.sig = sig;
        root.textContent = '';
        if (!n) {
            root.appendChild(el('p', 'quiet', 'Flux has not reported on this object yet.'));
            return;
        }
        if (state.notice) root.appendChild(el('p', 'notice', state.notice));
        var body = D.render(n, {
            sdk: sdk,
            model: m,
            compact: true,
            onPick: function (x) {
                sdk.open(F.ref(x)).catch(fail);
            },
            onOpen: function (x) {
                sdk.open(F.ref(x)).catch(fail);
            },
            onDone: function (text) {
                state.notice = text + '.';
                draw(m);
                setTimeout(function () {
                    state.notice = '';
                    tick();
                }, 6000);
            },
            onError: fail,
        });
        root.appendChild(body);
        var more = el('div', 'panel-foot');
        add(
            more,
            K.button('Show on the delivery map', 'small ghost', 'graph', function () {
                var go = function () {
                    sdk.openView('map').catch(fail);
                };
                if (sdk.storage) sdk.storage.set('map.selected', n.key).then(go, go);
                else go();
            }),
        );
        root.appendChild(more);
    }

    function tick() {
        if (document.visibilityState === 'hidden') return Promise.resolve();
        return F.load(sdk).then(function (m) {
            $('error').hidden = true;
            draw(m);
        }, fail);
    }

    sdk.ready()
        .then(function (context) {
            state.ctx = context;
            var obj = context.object;
            if (!obj) throw new Error('This page is a panel, and was opened without an object.');
            state.key = F.keyOf(kindName(obj.kind), obj.namespace, obj.name);
            var loop = function () {
                tick().then(function () {
                    setTimeout(loop, POLL);
                });
            };
            loop();
        })
        .catch(fail);
})();

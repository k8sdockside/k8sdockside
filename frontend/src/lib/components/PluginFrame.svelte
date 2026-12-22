<!--
  One of a plugin's own views: a page from the plugin's folder, in a sandboxed
  frame, and the one narrow door through which it reaches the cluster.

  The frame is sandboxed without allow-same-origin, so the page has an opaque
  origin: it cannot touch this document, the app's storage, or -- because the Go
  side refuses the runtime to opaque origins -- the services. What it can do is
  post messages here, and everything it asks for is answered by `handle` below,
  which only speaks for the kinds the plugin declares and never writes without
  the user saying yes in a dialog the page cannot reach.

  The page talks to this through the SDK the Go side serves at
  /plugin-ui/_sdk/k8sdockside.js; see internal/plugins/sdk.
-->
<script lang="ts">
    import { dateTimeSettings } from '../datetime.svelte';
    import { onDestroy, untrack } from 'svelte';
    import {
        MetricsService,
        PluginService,
        ResourceService,
        TerminalService,
    } from '../../../bindings/github.com/k8sdockside/k8sdockside/internal/services';
    import { adoptPanel } from '../charts/adopt';
    import { isPluginOverview, PLUGIN_OVERVIEW, pluginKindFor } from '../catalogue';
    import { openExternal } from '../links';
    import { adoptPluginSummary } from '../plugins/adopt';
    import { pluginState, setPluginState } from '../plugins/storage';
    import { detail, type DetailTarget } from '../state/detail.svelte';
    import { fields } from '../state/fields';
    import { forwards } from '../state/forwards.svelte';
    import { DETAILS_TAB_ID } from '../state/panes';
    import { resourceTabId, workspace } from '../state/workspace.svelte';
    import { pluginFocus } from '../plugins/focus.svelte';
    import Icon from './Icon.svelte';

    interface Props {
        contextId: string;
        /** The `plugin:<id>/<view>` kind a tab was opened with, for a page that is a whole tab. */
        kind?: string;
        /**
         * For a panel in an object's detail view instead: which plugin's, which
         * of its sections, and the object it is drawn for.
         */
        section?: { pluginId: string; sectionId: string; object: DetailTarget };
    }

    let { contextId, kind = '', section }: Props = $props();

    /** Matches PROTOCOL in the SDK. Bumped only for a change old pages would misread. */
    const PROTOCOL = 'k8sdockside/plugin@1';
    /**
     * Moves the confirmation to the end of the page, so it covers the window
     * and sits in its middle -- not in the middle of this frame, which may be
     * a short section off to one side, or inside something that scrolls or is
     * transformed (and so holds a fixed element to itself).
     */
    function toBody(node: HTMLElement) {
        document.body.appendChild(node);
        return {
            destroy() {
                node.remove();
            },
        };
    }

    /** Where tools.run puts the file the user chose, when it asks for one. */
    const PATH_TOKEN = '{path}';

    let plugin = $derived(
        section ? (workspace.plugins.find((p) => p.id === section.pluginId) ?? null) : workspace.pluginFor(kind),
    );
    let view = $derived(section ? null : workspace.pluginViewFor(kind));
    let sectionSpec = $derived(section ? (plugin?.sections ?? []).find((s) => s.id === section.sectionId) ?? null : null);
    /** The object a section is drawn for; null on a tab. */
    let object = $derived(section?.object ?? null);
    let context = $derived(workspace.contexts.find((c) => c.id === contextId) ?? null);
    let contextName = $derived(context ? workspace.displayName(context) : contextId);

    let frame = $state<HTMLIFrameElement | null>(null);

    /**
     * The object a tab's page was asked to open on -- from a search hit, for a
     * view that declares a focus. See plugins/focus.svelte.ts.
     *
     * It rides in the address after the #, and each request reloads the frame:
     * a page reads its address as it loads, and a fragment changed under a page
     * already loaded would not load anything. The request is taken as it is
     * used, so bringing the tab forward again later opens the page as the
     * reader left it rather than back on the object searched for.
     */
    const tabId = untrack(() => (section ? '' : resourceTabId(contextId, kind)));
    let focusHash = $state('');
    let focusNonce = $state(0);
    $effect(() => {
        if (!tabId || !pluginFocus.peek(tabId)) return;
        untrack(() => {
            const asked = pluginFocus.take(tabId);
            if (!asked) return;
            // The page is being opened on something it was searched for, and
            // a filter typed into it earlier could hide exactly that.
            fields.forget(tabId);
            focusHash = asked.hash;
            focusNonce = asked.nonce;
        });
    });

    /**
     * What the page is: a tab's view, the plugin's own overview, or a section.
     * Null when none of them is installed any more.
     */
    let page = $derived.by((): { id: string; entry: string; label: string } | null => {
        if (sectionSpec) return { id: sectionSpec.id, entry: sectionSpec.entry, label: sectionSpec.label };
        if (view && view.type === 'custom') return { id: view.id, entry: view.entry || 'index.html', label: view.label };
        if (!section && plugin?.overview && isPluginOverview(kind)) {
            return { id: PLUGIN_OVERVIEW, entry: plugin.overview.entry, label: plugin.name };
        }
        return null;
    });

    /**
     * Light or dark, as the page should start before the bridge has said a
     * word. It rides in the address so the SDK can set the page's colour
     * scheme before anything is drawn: WebKit keeps the scrollbars it drew
     * first, and a page that turned dark a moment after loading kept white
     * ones. Read once -- a later change of theme reaches the page through the
     * bridge, and changing the address would reload it.
     */
    const scheme = document.documentElement.dataset.themeBase === 'light' ? 'light' : 'dark';

    /** The page's address. Each segment is encoded; the Go side decodes and re-checks it. */
    let src = $derived.by(() => {
        if (!plugin || !page) return '';
        const entry = page.entry.split('/').map(encodeURIComponent).join('/');
        const address = `/plugin-ui/${encodeURIComponent(plugin.id)}/${entry}?scheme=${scheme}`;
        return focusHash ? `${address}#${focusHash}` : address;
    });

    /**
     * The app's zoom, which the page follows without ever seeing it.
     *
     * The app zooms with CSS zoom on its root, and WebKit gets a frame under a
     * zoomed element wrong: the page inside is laid out at the zoomed size and
     * then drawn zoomed again, so at any zoom but 1 it overflows its frame and
     * scrolls both ways whatever its size. So the frame is taken out of the
     * zoom -- the box around it zooms by 1 / zoom -- and scaled back up with a
     * transform. The page gets an ordinary viewport of exactly the room it is
     * shown in, in the app's own CSS pixels, and no zoom at all, which also
     * keeps its mouse positions and its element positions in the same units.
     */
    let zoom = $derived(workspace.zoom || 1);

    /**
     * A section's height: where the manifest says to start, then whatever the
     * page measures itself at. A tab fills its pane and ignores this.
     */
    let height = $state(0);
    $effect(() => {
        height = sectionSpec?.height ?? 240;
    });

    /** Reloads a section's page when the panel moves to another object. */
    let objectKey = $derived(object ? `${object.contextId}/${object.kind}/${object.namespace}/${object.name}` : '');
    /** What the frame is rebuilt on: another object for a section, another focus for a tab. */
    let frameKey = $derived(`${objectKey}|${focusNonce}`);

    /**
     * Where the page's own fields are kept between one build of the frame and
     * the next -- see fields.ts. The pane destroys a tab's frame whenever
     * another tab is brought forward, and a search typed into a plugin's page
     * was gone when it came back. The page cannot be read from here, so its
     * SDK reports what is typed into it and gets it back in `hello`.
     *
     * Per tab for a tab's page, and per object for a section: a section is
     * drawn for one object, and what was typed against one says nothing
     * about the next.
     */
    let fieldScope = $derived(
        section
            ? fields.scope(DETAILS_TAB_ID, `plugin#${section.pluginId}#${section.sectionId}#${objectKey}`)
            : fields.scope(tabId, 'page'),
    );

    /** At most this many fields, each at most this long, are kept for a page. */
    const MAX_FIELDS = 64;
    const MAX_FIELD_LENGTH = 4096;

    /**
     * What a page reported as typed into it, cut down to plain strings and
     * booleans under named keys. The page is the plugin's; nothing it sends is
     * trusted to be the shape the SDK would send.
     */
    function pageFields(raw: unknown): Record<string, string | boolean> {
        const out: Record<string, string | boolean> = {};
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
        for (const [name, value] of Object.entries(raw).slice(0, MAX_FIELDS)) {
            if (name.length > 200) continue;
            if (typeof value === 'boolean') out[name] = value;
            else if (typeof value === 'string' && value.length <= MAX_FIELD_LENGTH) out[name] = value;
        }
        return out;
    }

    // ----- the confirmation a write waits on -------------------------------

    interface Confirmation {
        title: string;
        target: DetailTarget;
        /** Shown in a code block: the patch, or what the action is. */
        detail: string;
        apply: string;
        /** Colours the answer as one that destroys something. */
        danger?: boolean;
        /** When set, the answer waits until this -- the object's name -- is typed. */
        typeToConfirm?: string;
        /**
         * A command the user may write over before saying yes, in place of
         * `detail`: the program, which stays, and the rest of the line.
         */
        edit?: { command: string; line: string };
        answer: (yes: boolean) => void;
    }

    let confirming = $state<Confirmation | null>(null);
    /** What has been typed towards a confirmation's typeToConfirm. */
    let typed = $state('');
    /** The command line as it stands in an editable confirmation. */
    let line = $state('');
    let answerable = $derived(
        !!confirming && (!confirming.typeToConfirm || typed === confirming.typeToConfirm) && (!confirming.edit || line.trim() !== ''),
    );

    function ask(request: Omit<Confirmation, 'answer'>): Promise<boolean> {
        // One at a time: a page that queues twenty would otherwise stack
        // twenty dialogs, and the user would be approving the pile, not a change.
        if (confirming) return Promise.reject(new Error('another change is already waiting for an answer'));
        return new Promise((resolve) => {
            typed = '';
            line = request.edit?.line ?? '';
            confirming = {
                ...request,
                answer: (yes) => {
                    if (request.edit) request.edit.line = line.trim();
                    confirming = null;
                    resolve(yes);
                },
            };
        });
    }

    onDestroy(() => confirming?.answer(false));

    // ----- the bridge --------------------------------------------------------

    /** The keys App's onZoomKey answers with Cmd/Ctrl held; F1 needs neither. */
    const APP_SHORTCUT_KEYS = new Set(['+', '=', '-', '_', '0', ',', 'b', 'B']);

    function text(value: unknown): string {
        return typeof value === 'string' ? value : '';
    }

    /** Refuses a kind the plugin did not declare. The Go side checks again for reads and writes. */
    function readable(value: unknown): string {
        const wanted = text(value);
        if (!plugin?.ui?.readable.includes(wanted)) {
            throw new Error(
                `${plugin?.name ?? 'This plugin'} does not declare "${wanted}", so its views cannot use it. Add it to "ui": { "kinds": [...] }.`,
            );
        }
        return wanted;
    }

    /**
     * A service call's query as the Go side takes it: each parameter a list of
     * strings. A page may give a single value, a number or a boolean.
     */
    function queryOf(value: unknown): Record<string, string[]> {
        const out: Record<string, string[]> = {};
        if (typeof value !== 'object' || value === null || Array.isArray(value)) return out;
        const scalar = (v: unknown): string | null =>
            typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : null;
        for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
            const values = (Array.isArray(raw) ? raw : [raw]).map(scalar).filter((v): v is string => v !== null);
            if (values.length) out[key] = values;
        }
        return out;
    }

    /** One of the tools the plugin declares. Go checks again. */
    function toolOf(
        p: { name: string; ui?: { tools: { id: string; label: string; command: string }[] } | null },
        params: Record<string, unknown>,
    ): { id: string; label: string; command: string } {
        const id = text(params.tool);
        const tool = (p.ui?.tools ?? []).find((t) => t.id === id);
        if (!tool) throw new Error(`${p.name} does not declare a tool "${id}" in "ui": { "tools": [...] }`);
        return tool;
    }

    /** A command's arguments as a page gives them: strings only. */
    function wordsOf(value: unknown): string[] {
        if (!Array.isArray(value)) return [];
        return value.filter((w): w is string => typeof w === 'string').slice(0, 256);
    }

    /** What a console's dock tab is called: the tool, and what the page says it is on. */
    function consoleName(tool: { command: string }, params: Record<string, unknown>): string {
        const on = text(params.label).slice(0, 80);
        return on ? `${tool.command} · ${on}` : tool.command;
    }

    function targetOf(params: Record<string, unknown>): DetailTarget {
        return {
            contextId,
            kind: readable(params.kind),
            namespace: text(params.namespace),
            name: text(params.name),
        };
    }

    /**
     * The theme as the page should wear it: every token the app has written on
     * its root, which is where applyTheme puts them.
     */
    function currentTheme(): { id: string; base: string; tokens: Record<string, string> } {
        const root = document.documentElement;
        const tokens: Record<string, string> = {};
        for (let i = 0; i < root.style.length; i++) {
            const name = root.style[i];
            if (name.startsWith('--')) tokens[name.slice(2)] = root.style.getPropertyValue(name).trim();
        }
        return { id: root.dataset.theme ?? '', base: root.dataset.themeBase ?? 'dark', tokens };
    }

    /**
     * The object an action is run on: the one named, which must be of the
     * action's kind, or else the one the section is drawn for.
     */
    function actionTarget(actionKind: string, params: Record<string, unknown>): DetailTarget {
        const name = text(params.name);
        if (name) return { contextId, kind: actionKind, namespace: text(params.namespace), name };
        if (object && object.kind === actionKind) return { ...object };
        throw new Error('name the object to run this on: { namespace, name }');
    }

    async function handle(method: string, params: Record<string, unknown>): Promise<unknown> {
        const p = plugin;
        const v = page;
        if (!p || !v || p.disabled) throw new Error('this plugin is no longer installed or is switched off');

        switch (method) {
            case 'hello':
                return {
                    pluginId: p.id,
                    viewId: section ? '' : v.id,
                    sectionId: section ? v.id : '',
                    object: object ? { kind: object.kind, namespace: object.namespace, name: object.name } : null,
                    contextId,
                    contextName,
                    readable: [...(p.ui?.readable ?? [])],
                    write: p.ui?.write ?? false,
                    registries: p.ui?.registries ?? false,
                    releases: [...(p.ui?.releases ?? [])],
                    tools: (p.ui?.tools ?? []).map((t) => ({ id: t.id, label: t.label, command: t.command })),
                    services: (p.ui?.services ?? []).map((svc) => ({ id: svc.id, label: svc.label, paths: [...svc.paths] })),
                    grpc: (p.ui?.grpc ?? []).map((g) => ({ id: g.id, label: g.label, methods: [...g.methods] })),
                    forwards: (p.ui?.forwards ?? []).map((f) => ({ id: f.id, label: f.label })),
                    actions: (p.actions ?? []).map((a) => ({ id: a.id, label: a.label, kind: a.kind })),
                    // What the plugin says about itself, so a page that is its
                    // own overview can link to what it is about the way the
                    // generated one does.
                    plugin: {
                        id: p.id,
                        name: p.name,
                        version: p.version ?? '',
                        docs: p.docs,
                        links: (p.links ?? []).map((l) => ({ label: l.label, url: l.url })),
                        author: p.author,
                        authorUrl: p.authorUrl ?? '',
                    },
                    theme: currentTheme(),
                    // How the user wants dates and times written, so a page
                    // can write them the way the app does. The SDK's format
                    // helpers read it; see datetime.svelte.ts.
                    datetime: { ...dateTimeSettings() },
                    // What was typed into the page when it was last on screen,
                    // for the SDK to put back. See fieldScope.
                    fields: fields.recall(fieldScope, 'page', {}),
                    // Which of the page's ui.section blocks are folded, so it
                    // draws them that way from the start.
                    folded: workspace.pluginFolds(p.id),
                };
            case 'actions': {
                // What this plugin offers on an object right now -- the section's
                // own, unless another is named -- so a page can draw its own
                // button group with only the buttons that apply.
                const target = text(params.name) ? targetOf(params) : object;
                if (!target) throw new Error('name the object: { kind, namespace, name }');
                const all =
                    (await PluginService.ObjectActions(contextId, target.kind, target.namespace, target.name)) ?? [];
                return all.filter((a) => a.pluginId === p.id);
            }
            case 'action': {
                const id = text(params.id);
                const spec = (p.actions ?? []).find((a) => a.id === id);
                if (!spec) throw new Error(`${p.name} declares no action called "${id}"`);
                const target = actionTarget(spec.kind, params);
                // Always asked, whatever the manifest says about confirming:
                // the click that got here was inside the plugin's own page, and
                // nothing the page draws can be taken as the user saying yes.
                // A delete cannot be taken back, so its name has to be typed.
                const deleting = spec.type === 'delete';
                const question = (spec.confirm ?? '')
                    .replaceAll('{name}', target.name)
                    .replaceAll('{namespace}', target.namespace);
                const where = `${target.namespace ? `${target.namespace}/` : ''}${target.name}`;
                const yes = await ask({
                    title: `${p.name} wants to run ${spec.label}`,
                    target,
                    detail: question ? `${question}\n\n${spec.label} — ${where}` : `${spec.label} — ${where}`,
                    apply: spec.label,
                    danger: deleting || spec.tone === 'danger',
                    typeToConfirm: deleting ? target.name : undefined,
                });
                if (!yes) throw new Error('the action was declined');
                const created = await PluginService.RunAction(
                    contextId,
                    p.id,
                    spec.id,
                    target.namespace,
                    target.name,
                );
                return { created };
            }
            case 'actionAll': {
                // One action on several objects, asked about once. The dialog
                // names every object, so a yes covers exactly those. A delete
                // is never run this way: each of its names has to be typed.
                const id = text(params.id);
                const spec = (p.actions ?? []).find((a) => a.id === id);
                if (!spec) throw new Error(`${p.name} declares no action called "${id}"`);
                if (spec.type === 'delete') throw new Error('a delete action runs on one object at a time');
                const list = Array.isArray(params.targets) ? (params.targets as Record<string, unknown>[]) : [];
                if (!list.length) throw new Error('name the objects to run this on: [{ namespace, name }]');
                if (list.length > 100) throw new Error('at most 100 objects at a time');
                const targets = list.map((t) => actionTarget(spec.kind, t && typeof t === 'object' ? t : {}));
                const names = targets.map((t) => `${t.namespace ? `${t.namespace}/` : ''}${t.name}`);
                const shown = names.slice(0, 25).join('\n') + (names.length > 25 ? `\n… and ${names.length - 25} more` : '');
                const question = spec.confirm && targets.length === 1 ? spec.confirm.replaceAll('{name}', targets[0].name).replaceAll('{namespace}', targets[0].namespace) + '\n\n' : '';
                const yes = await ask({
                    title: `${p.name} wants to run ${spec.label} on ${targets.length} ${targets.length === 1 ? 'object' : 'objects'}`,
                    target: targets[0],
                    detail: `${question}${spec.label} —\n${shown}`,
                    apply: `${spec.label} ${targets.length}`,
                    danger: spec.tone === 'danger',
                });
                if (!yes) throw new Error('the action was declined');
                const failed: { namespace: string; name: string; error: string }[] = [];
                for (const t of targets) {
                    try {
                        await PluginService.RunAction(contextId, p.id, spec.id, t.namespace, t.name);
                    } catch (err) {
                        failed.push({ namespace: t.namespace, name: t.name, error: err instanceof Error ? err.message : String(err) });
                    }
                }
                return { done: targets.length - failed.length, failed };
            }
            case 'resize': {
                // Sections only: a tab fills its pane whatever the page says.
                const wanted = Number(params.height);
                if (section && Number.isFinite(wanted)) height = Math.min(4000, Math.max(60, Math.ceil(wanted)));
                return null;
            }
            case 'shortcut': {
                // One of the app's own shortcuts, pressed while the page had
                // focus -- see the SDK. Replayed on this window, where App's
                // key handler takes it exactly as if it had been pressed here.
                // Only the keys that handler knows, so a page cannot press
                // anything else on the app's behalf.
                const key = text(params.key);
                const code = text(params.code);
                const metaKey = params.metaKey === true;
                const ctrlKey = params.ctrlKey === true;
                const known =
                    key === 'F1' ||
                    ((metaKey || ctrlKey) &&
                        (APP_SHORTCUT_KEYS.has(key) || code === 'NumpadAdd' || code === 'NumpadSubtract'));
                if (!known) throw new Error(`"${key}" is not one of the app's shortcuts`);
                window.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key,
                        code,
                        metaKey,
                        ctrlKey,
                        shiftKey: params.shiftKey === true,
                        altKey: params.altKey === true,
                        bubbles: true,
                        cancelable: true,
                    }),
                );
                return null;
            }
            case 'list':
                return (
                    (await PluginService.Objects(
                        contextId,
                        p.id,
                        readable(params.kind),
                        text(params.namespace),
                        text(params.selector),
                    )) ?? []
                );
            case 'get': {
                const target = targetOf(params);
                return PluginService.Object(contextId, p.id, target.kind, target.namespace, target.name);
            }
            case 'namespaces':
                return (await ResourceService.Namespaces(contextId)) ?? [];
            case 'summary':
                // What the generated overview is made of -- which of the kinds
                // it needs this cluster serves, and the manifest's card counts
                // -- so a page of the plugin's own can still answer "is this
                // even installed here?" first. The plugin's own, never another's.
                return adoptPluginSummary(await PluginService.Summary(contextId, p.id));
            case 'charts': {
                // The plugin's own overview charts, drawn by the page however
                // it likes -- the generated panel they would sit in is not on
                // screen when the plugin has an overview of its own. Only its
                // own overview surface: never another plugin's, never an object's.
                const wanted = Number(params.minutes);
                const minutes = Number.isFinite(wanted) ? Math.min(10080, Math.max(5, Math.round(wanted))) : 60;
                return adoptPanel(
                    await MetricsService.Charts(contextId, pluginKindFor(p.id, PLUGIN_OVERVIEW), '', '', minutes),
                );
            }
            case 'registry.lookup': {
                // Asked by the app, since the page has no network; Go checks
                // the declaration again, and that a pod runs the image.
                if (!p.ui?.registries) throw new Error(`${p.name} does not declare "ui": { "registries": true }`);
                const found = await PluginService.RegistryLookup(
                    contextId,
                    p.id,
                    text(params.image),
                    params.refresh === true,
                );
                return { ...found, tags: found?.tags ?? [] };
            }
            case 'releases': {
                // Asked by the app, since the page has no network; Go checks
                // the declaration again, and whether the user allows it.
                const repo = text(params.repo);
                if (!(p.ui?.releases ?? []).some((r) => r.toLowerCase() === repo.toLowerCase())) {
                    throw new Error(`${p.name} does not declare "ui": { "releases": [{ "github": "${repo}" }] }`);
                }
                const found = await PluginService.Releases(p.id, repo, params.refresh === true);
                return { ...found, releases: found?.releases ?? [] };
            }
            case 'services.get': {
                // A GET to one of the plugin's declared in-cluster services,
                // made by the app through the API server. Go checks the
                // declaration again, and that the path is under its prefixes.
                const id = text(params.service);
                const svc = (p.ui?.services ?? []).find((s) => s.id === id);
                if (!svc) throw new Error(`${p.name} does not declare a service "${id}" in "ui": { "services": [...] }`);
                return PluginService.ServiceGet(contextId, p.id, svc.id, text(params.path), queryOf(params.query));
            }
            case 'grpc.call': {
                // A call to one of the plugin's declared gRPC services, made
                // by the app through a port-forward to one of its pods. Go
                // checks the declaration again, that the method is one of
                // its declared ones, and the request against the descriptors.
                const id = text(params.service);
                const g = (p.ui?.grpc ?? []).find((s) => s.id === id);
                if (!g) throw new Error(`${p.name} does not declare a gRPC service "${id}" in "ui": { "grpc": [...] }`);
                const method = text(params.method).replace(/^\//, '');
                if (!g.methods.includes(method)) {
                    throw new Error(`${p.name} does not declare the method "${method}" on ${g.label}`);
                }
                const seconds = typeof params.timeout === 'number' ? Math.max(0, Math.floor(params.timeout)) : 0;
                const most = typeof params.messages === 'number' ? Math.max(0, Math.floor(params.messages)) : 0;
                return PluginService.GRPCCall(contextId, p.id, g.id, method, text(params.request), seconds, most);
            }
            case 'forwards.open': {
                // A port-forward to one of the plugin's declared Services,
                // opened in the browser. Go finds the Service; the user says
                // yes; the app's own forwards open it, so it is listed, and
                // stopped, with the others. One already up is reused.
                const id = text(params.forward);
                const f = (p.ui?.forwards ?? []).find((x) => x.id === id);
                if (!f) throw new Error(`${p.name} does not declare a forward "${id}" in "ui": { "forwards": [...] }`);
                const target = await PluginService.PluginForwardTarget(contextId, p.id, f.id);
                const live = forwards.list.find(
                    (r) =>
                        r.contextId === contextId &&
                        r.kind === 'services' &&
                        r.namespace === target.namespace &&
                        r.name === target.name &&
                        r.remotePort === target.port &&
                        r.state === 'active',
                );
                if (live) {
                    await forwards.open(live.id);
                    return { url: forwards.url(live) };
                }
                const yes = await ask({
                    title: `${p.name} wants to open ${target.label}`,
                    target: { contextId, kind: 'services', namespace: target.namespace, name: target.name },
                    detail: `Port-forward a free port on this computer to\nservice ${target.namespace}/${target.name} port ${target.port},\nand open it in your browser.\n\nIt is listed with your other port-forwards, where you can stop it.`,
                    apply: 'Open',
                });
                if (!yes) throw new Error('the port-forward was declined');
                const opened = await forwards.start(
                    { contextId, kind: 'services', namespace: target.namespace, name: target.name },
                    target.port,
                    0,
                    true,
                );
                return { url: forwards.url(opened) };
            }
            // The command line tools the plugin declares. Go matches every
            // command against the manifest's patterns again, and passes the
            // files the user chose; see internal/plugins/uitools.go.
            case 'tools.status':
                return PluginService.ToolStatus(contextId, p.id, toolOf(p, params).id);
            case 'tools.chooseFile':
                return PluginService.ToolChooseFile(contextId, p.id, toolOf(p, params).id, text(params.file));
            case 'tools.forgetFile':
                return PluginService.ToolForgetFile(contextId, p.id, toolOf(p, params).id, text(params.file));
            case 'tools.exec':
                return PluginService.ToolExec(contextId, p.id, toolOf(p, params).id, wordsOf(params.args));
            case 'tools.extract':
                // A read entry that is an extraction: Go runs the command,
                // parses its output and answers with only the fields the
                // manifest names. The output itself never comes this way.
                return (
                    (await PluginService.ToolExtract(contextId, p.id, toolOf(p, params).id, wordsOf(params.args))) ?? []
                ).map((r) => ({ node: r.node, fields: { ...(r.fields ?? {}) }, ...(r.error ? { error: r.error } : {}) }));
            case 'tools.run': {
                // Written out by Go exactly as it would be typed, shown to the
                // user, and run only if they say yes -- in a console in the
                // dock, where they can watch it.
                const tool = toolOf(p, params);
                let args = wordsOf(params.args);
                // A file the command writes or reads -- a backup, say -- is
                // the user's to choose, in a dialog, before the confirmation.
                // It replaces {path} in the arguments; the page never sees it
                // but in the command it gets back.
                const want = params.path && typeof params.path === 'object' ? (params.path as Record<string, unknown>) : null;
                if (want) {
                    if (!args.some((a) => a.includes(PATH_TOKEN))) {
                        throw new Error(`a run that asks for a path must give ${PATH_TOKEN} in its arguments`);
                    }
                    const chosen = await PluginService.ToolChoosePath(
                        contextId,
                        p.id,
                        tool.id,
                        want.mode === 'open' ? 'open' : 'save',
                        text(want.title),
                        text(want.name),
                    );
                    if (!chosen) throw new Error('the command was declined: no file was chosen');
                    args = args.map((a) => a.split(PATH_TOKEN).join(chosen));
                }
                const plan = await PluginService.ToolPlan(contextId, p.id, tool.id, 'run', args);
                const confirm = text(params.confirm);
                // The user may change the command where the page allows for
                // it -- never one that has to be confirmed by typing a name,
                // which is a check on exactly the command shown.
                const proposed = plan.display.slice(tool.command.length).trim();
                const edit = params.editable === true && !confirm ? { command: tool.command, line: proposed } : undefined;
                const yes = await ask({
                    title: text(params.title) || `${p.name} wants to run ${tool.command} ${args[0] ?? ''}`,
                    target: { contextId, kind: tool.command, namespace: '', name: '' },
                    detail: plan.display,
                    apply: 'Run in console',
                    danger: params.danger === true,
                    typeToConfirm: confirm || undefined,
                    edit,
                });
                if (!yes) throw new Error('the command was declined');
                const own = edit && edit.line !== proposed ? edit.line : '';
                workspace.openToolConsole(contextId, p.id, tool.id, consoleName(tool, params), wordsOf(params.defaults), args, own);
                // That it was changed, but not to what: that is the user's.
                return { command: plan.display, ...(own ? { edited: true } : {}) };
            }
            case 'tools.console': {
                const tool = toolOf(p, params);
                workspace.openToolConsole(contextId, p.id, tool.id, consoleName(tool, params), wordsOf(params.defaults), []);
                return null;
            }
            case 'tools.external': {
                // An interactive, full-screen command. In the dock's own
                // terminal unless the user has chosen theirs in Settings --
                // the console there has a real pseudo-terminal, so it draws
                // as it would anywhere else.
                const tool = toolOf(p, params);
                if (workspace.terminal.mode === 'external') {
                    await TerminalService.LaunchTool(contextId, p.id, tool.id, wordsOf(params.args));
                } else {
                    workspace.openToolCommand(contextId, p.id, tool.id, consoleName(tool, params), wordsOf(params.args));
                }
                return null;
            }
            case 'patch': {
                const target = targetOf(params);
                if (!p.ui?.write) throw new Error(`${p.name} does not declare "ui": { "write": true }`);
                const patch = text(params.patch);
                const yes = await ask({
                    title: `${p.name} wants to change ${target.name}`,
                    target,
                    detail: patch,
                    apply: 'Apply change',
                });
                if (!yes) throw new Error('the change was declined');
                await PluginService.Patch(contextId, p.id, target.kind, target.namespace, target.name, patch);
                return null;
            }
            case 'create': {
                const kind = readable(params.kind);
                if (!p.ui?.write) throw new Error(`${p.name} does not declare "ui": { "write": true }`);
                const body = text(params.object);
                let name = '';
                try {
                    const parsed = JSON.parse(body) as { metadata?: { name?: string; generateName?: string } };
                    name = parsed.metadata?.name || parsed.metadata?.generateName || '';
                } catch {
                    throw new Error('the object to create is not JSON');
                }
                const target: DetailTarget = { contextId, kind, namespace: text(params.namespace), name };
                const yes = await ask({
                    title: `${p.name} wants to create ${name || 'an object'}`,
                    target,
                    detail: body,
                    apply: 'Create',
                });
                if (!yes) throw new Error('the creation was declined');
                return { name: await PluginService.Create(contextId, p.id, kind, target.namespace, body) };
            }
            case 'open': {
                const target = targetOf(params);
                if (target.name) void detail.open(target);
                else workspace.openTab(contextId, target.kind);
                return null;
            }
            case 'openView': {
                const id = text(params.viewId);
                if (id !== PLUGIN_OVERVIEW && !p.views.some((other) => other.id === id)) {
                    throw new Error(`${p.name} has no view called "${id}"`);
                }
                workspace.openTab(contextId, pluginKindFor(p.id, id));
                return null;
            }
            case 'edit':
                workspace.openEditor(targetOf(params));
                return null;
            case 'logs':
                workspace.openLogs(targetOf(params));
                return null;
            case 'openUrl':
                await openExternal(text(params.url));
                return null;
            // What the page keeps between sessions: this plugin's, on this
            // tab's cluster, and nobody else's. The SDK encodes values as JSON.
            case 'storage.get': {
                const value = pluginState(p.id, contextId)[text(params.key)];
                return value === undefined ? null : value;
            }
            // A ui.section folded or opened: remembered with the app's own
            // sections, for every object and cluster.
            case 'section.fold': {
                const id = text(params.id).slice(0, 120);
                if (!id) throw new Error('name the section');
                workspace.setSectionFolded(`part:${p.id}:${id}`, params.folded === true);
                return null;
            }
            case 'fields.set':
                fields.keep(fieldScope, 'page', pageFields(params.fields));
                return null;
            case 'storage.keys':
                return Object.keys(pluginState(p.id, contextId)).sort();
            case 'storage.set':
                await setPluginState(p.id, contextId, text(params.key), text(params.value));
                return null;
            default:
                throw new Error(`unknown request "${method}"`);
        }
    }

    /**
     * Posts to the page. The target origin has to be '*': a sandboxed page's
     * origin is opaque and matches nothing else. What makes that safe is that
     * the window posted to is the frame's own.
     */
    function post(message: Record<string, unknown>): void {
        // Through JSON so what is posted is plain data: a $state proxy or a
        // binding's class instance would fail the structured clone.
        const plain = JSON.parse(JSON.stringify({ protocol: PROTOCOL, ...message })) as unknown;
        frame?.contentWindow?.postMessage(plain, '*');
    }

    function onMessage(event: MessageEvent): void {
        if (!frame || event.source !== frame.contentWindow) return;
        const msg = event.data as { protocol?: unknown; id?: unknown; method?: unknown; params?: unknown };
        if (!msg || msg.protocol !== PROTOCOL || typeof msg.id !== 'number' || typeof msg.method !== 'string') return;

        const id = msg.id;
        const params = (typeof msg.params === 'object' && msg.params !== null ? msg.params : {}) as Record<
            string,
            unknown
        >;
        handle(msg.method, params).then(
            (result) => post({ id, result: result ?? null }),
            (err: unknown) => post({ id, error: err instanceof Error ? err.message : String(err) }),
        );
    }

    // A change of how dates are written reaches the page the same way, so its
    // times change with the app's rather than at its next reload. Skipped on
    // the first run, which is before the page has said hello.
    let datetimeSeen = false;
    $effect(() => {
        const next = { ...dateTimeSettings() };
        if (!datetimeSeen) {
            datetimeSeen = true;
            return;
        }
        post({ event: 'datetime', data: next });
    });

    // A theme change repaints the page too: the app's root is watched, and the
    // tokens re-posted whenever applyTheme writes it.
    $effect(() => {
        const observer = new MutationObserver(() => post({ event: 'theme', data: currentTheme() }));
        observer.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['style', 'data-theme', 'data-theme-base'],
        });
        return () => observer.disconnect();
    });
</script>

<svelte:window onmessage={onMessage} />

<div class="host" class:section={!!section} style:height={section ? `${height}px` : null}>
    {#if section && (!plugin || !page || plugin.disabled)}
        <!-- A section whose plugin has gone draws nothing: the panel is about
             the object, and a notice about a missing plugin is noise there. -->
    {:else if !plugin || !page}
        <div class="gone">
            <Icon name="alert" size={18} />
            <div>
                <h1>This view is not installed</h1>
                <p>
                    The tab was opened on <code>{kind}</code>, and no installed plugin offers it. Add the folder it
                    came from under Settings → Plugins, or close this tab.
                </p>
            </div>
        </div>
    {:else if plugin.disabled}
        <div class="gone">
            <Icon name="alert" size={18} />
            <div>
                <h1>{plugin.name} is switched off</h1>
                <p>Switch it back on under Settings → Plugins to use this view.</p>
            </div>
        </div>
    {:else}
        <!-- allow-scripts and nothing else: no same-origin, no forms, no
             popups, no top-level navigation. The Go side repeats the sandbox in
             the page's own Content-Security-Policy. -->
        <div class="viewport" style:zoom={zoom === 1 ? null : 1 / zoom}>
            {#key frameKey}
                <iframe
                    bind:this={frame}
                    {src}
                    title="{plugin.name}: {page.label}"
                    sandbox="allow-scripts"
                    referrerpolicy="no-referrer"
                    style:width={zoom === 1 ? null : `${100 / zoom}%`}
                    style:height={zoom === 1 ? null : `${100 / zoom}%`}
                    style:transform={zoom === 1 ? null : `scale(${zoom})`}
                ></iframe>
            {/key}
        </div>

        {#if confirming}
            {@const c = confirming}
            <div class="scrim" use:toBody>
                <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="plugin-confirm-title">
                    <h2 id="plugin-confirm-title">{c.title}</h2>
                    <p>
                        {c.target.kind}{c.target.namespace ? ` in ${c.target.namespace}` : ''} on
                        <strong>{contextName}</strong>:
                    </p>
                    {#if c.edit}
                        <label class="command">
                            <span class="program">{c.edit.command}</span>
                            <!-- svelte-ignore a11y_autofocus -->
                            <input
                                type="text"
                                bind:value={line}
                                autofocus
                                aria-label="Arguments for {c.edit.command}"
                                autocomplete="off"
                                autocapitalize="off"
                                spellcheck="false"
                                onkeydown={(e) => {
                                    if (e.key === 'Enter' && !e.isComposing && answerable) c.answer(true);
                                    if (e.key === 'Escape') c.answer(false);
                                }}
                            />
                        </label>
                        <p>You can change the command. It runs exactly as written here.</p>
                    {:else}
                        <pre>{c.detail}</pre>
                    {/if}
                    {#if c.typeToConfirm}
                        <label class="type-to-confirm">
                            <span>Type <strong>{c.typeToConfirm}</strong> to confirm:</span>
                            <!-- svelte-ignore a11y_autofocus -->
                            <input
                                type="text"
                                bind:value={typed}
                                autofocus
                                autocomplete="off"
                                spellcheck="false"
                                onkeydown={(e) => {
                                    if (e.key === 'Enter' && typed === c.typeToConfirm) c.answer(true);
                                    if (e.key === 'Escape') c.answer(false);
                                }}
                            />
                        </label>
                    {/if}
                    <div class="buttons">
                        <button class="cancel" onclick={() => c.answer(false)}>Cancel</button>
                        <button
                            class="apply"
                            class:danger={c.danger}
                            disabled={!answerable}
                            onclick={() => c.answer(true)}>{c.apply}</button
                        >
                    </div>
                </div>
            </div>
        {/if}
    {/if}
</div>

<style>
    .host {
        position: relative;
        display: flex;
        flex: 1 1 auto;
        min-height: 0;
        height: 100%;
    }

    /* Fills the host, and is where the app's zoom is undone; the frame in it
       is scaled back up from its top-left corner. See `zoom` above. */
    .viewport {
        position: absolute;
        inset: 0;
        overflow: hidden;
    }

    iframe {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        border: 0;
        background: var(--bg);
        transform-origin: 0 0;
    }

    /* In a detail view: as tall as the page says, framed like the panels
       around it. Its confirmation covers the window rather than the frame,
       which may be too short to hold it. */
    .host.section {
        flex: 0 0 auto;
        border: 1px solid var(--border);
        border-radius: var(--radius);
        overflow: hidden;
    }

    .host.section iframe {
        background: var(--bg-raised);
    }

    .gone {
        display: flex;
        align-items: flex-start;
        gap: 12px;
        max-width: 60ch;
        margin: 40px auto;
    }

    .gone :global(svg) {
        flex: 0 0 auto;
        margin-top: 4px;
        color: var(--warn);
    }

    .gone h1 {
        margin: 0 0 8px;
        font-size: 17px;
        font-weight: 600;
    }

    .gone p {
        margin: 0;
        color: var(--text-dim);
        line-height: 1.7;
    }

    /* The whole window, whatever frame asked: see toBody. The padding keeps
       the dialog off the edges and out from under a phone's notch. */
    .scrim {
        position: fixed;
        inset: 0;
        z-index: 1000;
        display: flex;
        align-items: center;
        justify-content: center;
        box-sizing: border-box;
        padding: max(16px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right))
            max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
        background: color-mix(in srgb, var(--bg) 60%, transparent);
    }

    /* As tall as the window allows and no taller: a long command scrolls
       inside it, and the buttons stay reachable on a small screen. */
    .dialog {
        box-sizing: border-box;
        width: min(560px, 100%);
        max-height: 100%;
        overflow: auto;
        padding: 18px 20px;
        border-radius: var(--radius);
        background: var(--bg-panel);
        border: 1px solid var(--border);
        box-shadow: 0 12px 40px rgb(0 0 0 / 35%);
    }

    .dialog h2 {
        margin: 0 0 8px;
        font-size: 15px;
        font-weight: 600;
    }

    .dialog p {
        margin: 0 0 10px;
        color: var(--text-dim);
        font-size: 12.5px;
    }

    .dialog pre {
        max-height: 40vh;
        overflow: auto;
        margin: 0 0 14px;
        padding: 10px 12px;
        border-radius: var(--radius-sm);
        background: var(--bg);
        border: 1px solid var(--border-soft);
        font-size: 12px;
    }

    .command {
        display: flex;
        align-items: center;
        gap: 8px;
        margin: 0 0 8px;
        padding: 0 12px;
        border-radius: var(--radius-sm);
        background: var(--bg);
        border: 1px solid var(--border);
        font-family: var(--font-mono, monospace);
        font-size: 12.5px;
    }

    .command:focus-within {
        border-color: var(--accent);
    }

    .program {
        color: var(--text-dim);
    }

    .command input {
        flex: 1 1 auto;
        min-width: 0;
        padding: 9px 0;
        border: 0;
        outline: none;
        background: none;
        color: var(--text);
        font: inherit;
    }

    .buttons {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: 8px;
    }

    .buttons button {
        padding: 6px 14px;
        border-radius: var(--radius-sm);
        font-size: 12.5px;
    }

    .cancel {
        color: var(--text-dim);
        background: var(--bg-raised);
    }

    .cancel:hover {
        color: var(--text);
    }

    .apply {
        color: var(--accent-text);
        background: var(--accent);
    }

    .apply.danger {
        color: #fff;
        background: var(--error);
    }

    .apply:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }

    .type-to-confirm {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin: 0 0 14px;
        font-size: 12.5px;
        color: var(--text-dim);
    }

    .type-to-confirm input {
        padding: 6px 8px;
        border-radius: var(--radius-sm);
        border: 1px solid var(--border);
        background: var(--bg);
        color: var(--text);
        font-family: var(--font-mono, monospace);
        font-size: 12.5px;
    }
</style>

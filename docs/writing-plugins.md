# Writing a plugin

This is the path from an empty folder to a plugin other people install from the
app. It points into [the plugin reference](plugins.md) for the details; read
this first, and that when you need a field or a call spelled out.

A plugin gives something that runs *in a cluster* — an operator, a product, a
set of conventions — a place of its own in K8s Dockside's sidebar. It never
needs a fork of the app, and nothing in it is built on the user's machine.

- [Pick a route](#pick-a-route)
- [1. The manifest](#1-the-manifest)
- [2. Try it in the app](#2-try-it-in-the-app)
- [3. Pages of your own, in plain JavaScript](#3-pages-of-your-own-in-plain-javascript)
- [4. The bridge: the app's API](#4-the-bridge-the-apps-api)
- [5. TypeScript, or a framework](#5-typescript-or-a-framework)
- [6. What a page may and may not do](#6-what-a-page-may-and-may-not-do)
- [Credit](#credit)
- [Publish it](#publish-it)
- [Get listed in the app](#get-listed-in-the-app)
- [Examples to copy](#examples-to-copy)

## Pick a route

| Route | What you write | Good for |
| --- | --- | --- |
| **JSON only** | one `plugin.json` | Giving an operator's custom resources their own rows in the sidebar, live counts on an overview, Prometheus charts, buttons on objects. No code, so nothing to review and nothing to break. |
| **JSON + pages in plain JavaScript** | `plugin.json` and a `ui/` folder of HTML and JS | Anything better drawn than listed: a map, a timeline, a score, a form that creates objects. |
| **JSON + pages in TypeScript or a framework** | the same, built from `src/` into `ui/` | The same, when the pages grow: types for every bridge call, tests, Svelte, Preact, Vue, Lit… |

Every route starts with the manifest, and a plugin can move from one to the next
without starting again.

## 1. The manifest

**Settings → Plugins → Write a starter plugin** drops a working file in the
plugins folder. Or start from this:

```json
{
    "$schema": "https://raw.githubusercontent.com/k8sdockside/k8sdockside/main/docs/plugin.schema.json",
    "id": "acme",
    "name": "Acme Mesh",
    "version": "1.0.0",
    "minAppVersion": "0.0.15",
    "tagline": "service mesh",
    "category": "networking",
    "icon": "share",
    "author": "Acme Inc",
    "links": [{ "label": "acme.io", "url": "https://acme.io" }],
    "description": "One or two sentences on what this is and what to look at first.",
    "requires": [{ "kind": "crd:meshes.acme.io", "label": "Meshes" }],
    "views": [{ "id": "meshes", "label": "Meshes", "icon": "share", "kind": "crd:meshes.acme.io" }],
    "cards": [
        {
            "label": "Meshes",
            "kind": "crd:meshes.acme.io",
            "groupBy": "status.conditions[Ready]",
            "tones": { "True": "ok", "False": "error", "Unknown": "warn" }
        }
    ]
}
```

- **`id`** is permanent: it is in every tab a user opens on the plugin.
- **Kinds** are the app's names — `pods`, `deployments`, `nodes`, … — or
  `crd:<plural>.<group>` for a custom resource. `requires` is what the overview
  checks the cluster for; mark the ones that may be missing `"optional": true`.
- **`$schema`** makes your editor check every field as you type.
- Every field is in [the reference](plugins.md#writing-one); charts, buttons on
  objects and panels in detail views each have a section of their own there.

## 2. Try it in the app

1. Put the file — or its folder — in the plugins folder: **Settings → Plugins**
   shows where it is, with a button to open it. A folder elsewhere works too:
   **Watch another folder**.
2. Press **Reload**. The plugin appears under the cluster's **Plugins** in the
   sidebar, with its overview first.
3. Anything wrong is listed under **Settings → Plugins → Would not load**, one
   reason per line — a misspelt field comes with the one it was probably meant
   to be.

The same checks run outside the app, which is what CI uses:

```sh
go run github.com/k8sdockside/k8sdockside/cmd/plugincheck@main .
```

A page you change is picked up when you reopen its tab; the manifest when you
press **Reload**.

## 3. Pages of your own, in plain JavaScript

Declare a view of type `custom` (or an overview of your own) and put its page in
`ui/` beside the manifest:

```
acme/
├── plugin.json
└── ui/
    ├── index.html
    └── app.js
```

```json
{
    "id": "acme",
    "name": "Acme Mesh",
    "requires": [{ "kind": "crd:meshes.acme.io" }],
    "ui": { "kinds": ["pods"] },
    "overview": { "entry": "index.html" },
    "views": [{ "id": "meshes", "label": "Meshes", "kind": "crd:meshes.acme.io" }]
}
```

```html
<!doctype html>
<html>
    <head>
        <meta charset="utf-8" />
        <!-- The bridge. The app serves it, always at this path. -->
        <script src="/plugin-ui/_sdk/k8sdockside.js"></script>
    </head>
    <body>
        <h1 id="title">Meshes</h1>
        <ul id="list"></ul>
        <script src="app.js"></script>
    </body>
</html>
```

```js
// app.js -- a classic script, not type="module".
k8sdockside.ready().then(async (ctx) => {
    const meshes = await k8sdockside.list({ kind: 'crd:meshes.acme.io' });
    const list = document.getElementById('list');
    for (const mesh of meshes) {
        const item = document.createElement('li');
        // Cluster data goes on the page as text, never as HTML.
        item.textContent = `${mesh.metadata.namespace}/${mesh.metadata.name}`;
        item.onclick = () => k8sdockside.open({ kind: 'crd:meshes.acme.io', namespace: mesh.metadata.namespace, name: mesh.metadata.name });
        list.appendChild(item);
    }
});
```

The page gets the app's colours as CSS variables — `var(--bg)`, `var(--text)`,
`var(--accent)`, `var(--ok)`, `var(--warn)`, `var(--error)`, `var(--chart-1)` …
— and they follow the user's theme, so it looks like the app without trying.

A page can also be a **panel in an object's detail view** (`sections`), with the
object handed to it — see [Panels on an object](plugins.md#panels-on-an-object).

## 4. The bridge: the app's API

Everything a page learns about the cluster, and everything it changes, goes
through `window.k8sdockside`. Each call is a promise; a failure rejects with an
`Error` carrying a sentence you can show as it is.

| For | Calls |
| --- | --- |
| Where the page is | `ready()` — the cluster, the view, the kinds it may read, whether it may write, the theme, and what the manifest says about the plugin |
| Reading | `list({ kind, namespace?, selector? })`, `get({ kind, namespace, name })`, `watch(query, onItems)`, `namespaces()`, `object()` in a panel |
| The overview | `summary()` — whether the cluster has what `requires` names; `charts({ minutes })` — the plugin's Prometheus charts as numbers |
| Changing | `patch({ kind, namespace, name, patch })`, `create({ kind, namespace, object })`, `run(actionId, ref)`, `runAll(actionId, refs)` — the user sees each one and confirms it (`runAll` asks once, naming every object) |
| Moving around the app | `open(ref)`, `openView(id)`, `edit(ref)`, `logs(ref)`, `openUrl(url)` |
| Staying in step | `on('theme', fn)`, `on('datetime', fn)`, `resize(height)` in a panel |
| Dates and times | `format.date(when)`, `format.time(when)`, `format.dateTime(when)`, `format.age(when)`, `format.moment(when)` — written the way the user chose in **Settings → Dates and times**, as the app writes them (0.1.10 and newer; check it exists) |
| Registries | `registry.lookup({ image })` — the tags an image's registry lists and what its tag points at now, asked by the app for an image the cluster runs (0.0.25 and newer; needs `"ui": { "registries": true }`) |
| Releases on GitHub | `releases('owner/repo')` — a public repository's releases, newest first, asked by the app; `stale` when GitHub could not be asked just now (0.1.33 and newer; needs `"ui": { "releases": [{ "github": "owner/repo" }] }`; check it exists, and fall back on a table of your own — the user can switch it off) |
| Services in the cluster | `services.get({ service, path, query })`, `services.json(...)` — a GET to a Service the manifest declares, made by the app through the API server (0.0.27 and newer; needs `"ui": { "services": [...] }`) |
| Command line tools | `tools.status(id)`, `tools.exec(id, args)`, `tools.json(id, args)`, `tools.extract(id, args)` (0.1.33 and newer), `tools.run({ tool, args })`, `tools.console({ tool })`, `tools.external(id, args)`, `tools.chooseFile(id, file)` — a CLI on the user's machine, run by the app with the files the user chose for the cluster (0.1.23 and newer, desktop only; needs `"ui": { "tools": [...] }` — see below) |
| Remembering | `storage.get(key)`, `storage.set(key, value)`, `storage.remove(key)`, `storage.keys()` — kept by the app per plugin and per cluster, across restarts (0.0.19 and newer; check it exists) |

Every call, with what it takes and returns, is in
[Views of its own](plugins.md#views-of-its-own) and
[Panels on an object](plugins.md#panels-on-an-object). The TypeScript
declarations — the most precise description there is — are
[`internal/plugins/sdk/k8sdockside.d.ts`](../internal/plugins/sdk/k8sdockside.d.ts),
published as [`@k8sdockside/plugin-sdk`](../packages/plugin-sdk/README.md);
they are useful from plain JavaScript too, as your editor's hints.

## 5. TypeScript, or a framework

Copy [k8sdockside/image-inventory](https://github.com/k8sdockside/image-inventory):
an overview, a view and a panel over core kinds, built with esbuild, with
tests, a build that checks `ui/` is up to date, and CI that runs `plugincheck`.
It depends on [`@k8sdockside/plugin-sdk`](../packages/plugin-sdk/README.md),
which brings the bridge's types (its `tsconfig.json` extends the SDK's), the
`k8sdockside-plugin build | watch | check` command, and DOM helpers that put
cluster data on the page as text. When the bridge grows, `npm update` brings
the new types.

Any tool that ends up as static files works — Svelte, Preact, Vue, Lit, plain
DOM. Three things differ from building an ordinary web page:

1. **Include the bridge** before your own script:
   `<script src="/plugin-ui/_sdk/k8sdockside.js"></script>`.
2. **Bundle to a classic script**, not an ES module: the page's frame has an
   opaque origin, where a module is a cross-origin load. With esbuild,
   `--bundle --format=iife`. With Vite, `build.rollupOptions.output` set to
   `{ format: 'iife', inlineDynamicImports: true }`, `modulePreload: false`,
   `base: './'`, and `type="module"` / `crossorigin` taken out of the built HTML.
3. **No network**: bundle fonts and images, or inline them.

**Commit what the build produces.** Installing clones the repository and reads
`plugin.json` and `ui/` as they are — nothing is built on the user's machine.

## 6. What a page may and may not do

The page runs in `<iframe sandbox="allow-scripts">` with a
Content-Security-Policy that repeats it. It:

- reads **only the kinds the plugin declares** (`requires`, `views`, `cards`,
  `ui.kinds` …), and **never Secrets**;
- changes nothing without the user seeing the change and pressing **Apply**,
  and only when the manifest says `"ui": { "write": true }`;
- sees **only the cluster of its tab**;
- has **no network**: `fetch`, XHR and websockets are refused. With
  `"ui": { "registries": true }` the app asks image registries on its behalf
  — anonymously, and only about images the tab's cluster runs. With
  `"ui": { "releases": [{ "github": "owner/repo" }] }` the app asks GitHub
  for those repositories' release lists, and no others. With
  `"ui": { "services": [...] }` the app makes GET requests for it to the
  Services declared there, under the paths declared there, and nowhere else.

- runs **no programs** of its own. With `"ui": { "tools": [...] }` the app
  runs a command line tool for it -- see below.

### Command line tools

Some products are not managed through the Kubernetes API: a machine OS with
its own API, a storage system with its own CLI. The tool that speaks to them
is already on the user's machine, set up with their credentials file. A
manifest can declare it:

```json
"ui": {
    "tools": [{
        "id": "talosctl",
        "command": "talosctl",
        "version": ["version", "--client", "--short"],
        "files": [{ "id": "config", "label": "talosconfig", "flag": "--talosconfig", "env": "TALOSCONFIG", "default": "~/.talos/config" }],
        "read": ["get machinestatus **", "logs * **"],
        "run": ["reboot **"],
        "interactive": ["dashboard **"]
    }]
}
```

- `command` is a program's name, found on PATH or where package managers put
  it -- never a path.
- `files` are chosen by the user per cluster (`tools.chooseFile`) and passed by
  the app with `flag` and/or `env` on every command. A page may not pass those
  flags itself.
- A pattern is words: a literal word, `*` for one argument that is not a flag,
  and `**`, last only, for whatever follows. It must begin with a literal, so
  no pattern allows every command.
- `read` commands run when the page asks (`tools.exec`), and their output comes
  back. Allow only commands that look: a `**` after a command that has
  sub-actions (`service **`) would let a page stop a service.
- A `read` entry may instead be an **extraction** (0.1.33 and newer), for a
  command whose output holds secrets next to the one thing a page needs. The
  app runs it, parses the output itself, and hands the page only the named
  fields -- never the output, and never stderr. See below.
- `run` commands (`tools.run`) are shown to the user as the exact command line,
  files included, and run in a console in the dock only if they say yes.
  A run that writes or reads a file of the user's -- a backup, a snapshot --
  gives `path: { mode: 'save' | 'open', title?, name? }` and puts `{path}` in
  its arguments (0.1.35 and newer): the app asks for the file in a dialog
  first, puts the path where `{path}` is, then asks to run it as before. The
  page sees the path only in the command `tools.run` resolves with.
  With `editable: true` (0.3.1 and newer) the user may change the arguments in
  that dialog -- another user name or port for `ssh`, say. A changed command
  runs exactly as written, outside the patterns: it is the user's own, as in the
  console, and still runs nothing but the tool. The page is told `edited: true`,
  not what was written. It is ignored together with `confirm`.
- `interactive` commands (`tools.external`) are full-screen ones -- a
  dashboard, a TUI. They run in a tool console in the dock, behind a real
  pseudo-terminal, unless the user has set *Settings → Terminal → Open shells*
  to their own terminal, in which case they open there.
- `tools.console` opens the tool's console in the dock: the user types the
  tool's commands, with the files and the page's `defaults` added. It is not a
  shell -- no pipes, no variables -- and runs nothing but the tool. Each
  command runs in a pseudo-terminal, so it sees a terminal of the dock's size
  and gets every key typed while it runs, Ctrl-C included.

Every command is a process with its arguments, never a shell line. The plugin's
card in Settings lists every pattern before any page runs one.

#### Reading only named fields: extractions

Talos keeps the installer image a machine was installed from in its machine
config, next to the cluster's certificates and tokens. A page that needs the
image should not be handed the config. An extraction is a `read` entry that is
an object rather than a pattern:

```json
"read": [
    "get machinestatus **",
    {
        "command": "get machineconfig **",
        "extract": {
            "format": "yaml-documents",
            "output": ["-o", "yaml"],
            "fields": ["machine.install.image"]
        }
    }
]
```

```js
const found = await k8sdockside.tools.extract('talosctl', ['get', 'machineconfig', '--nodes', '10.0.0.2']);
// [{ node: '10.0.0.2', fields: { 'machine.install.image': 'factory.talos.dev/nocloud-installer/…:v1.13.0' } }]
```

The guarantee: **the app parses the output itself, and the page only ever
receives the named fields' values** -- each a string, a number or true/false.

- `format` is how the output is read. `yaml-documents`: one or more YAML
  documents, each a resource with a `spec` (what `talosctl get … -o yaml`
  prints, one per machine). A `spec` that is a mapping is used as it is; one
  that is text is parsed as YAML documents in turn, as a Talos machine config
  is. Each field is looked for in those documents, and the first that has it
  wins. The answer is one `{ node, fields, error? }` per resource. A field that
  is not there is left out of `fields`.
- `fields` are dotted names -- letters, digits, `_` and `-`, at most 8 deep,
  at most 16 of them. A field that leads to a mapping or a list is not handed
  back: `error` says so, and the other fields still are.
- `output` are arguments the app adds after the page's own, to fix the format
  the tool prints. The page may not give those flags itself, nor `--`; coming
  last, they are the tool's last word on the format. Without them a page could
  ask for a format -- a template, say -- that dresses the secrets up as one of
  the fields.
- A command that fails with nothing to read is refused with its exit code
  alone: stderr is not passed on.
- A command an extraction matches may be run **no other way**: not by
  `tools.exec`, not by `tools.run`, not as an `interactive` one. The manifest
  is refused if any plain `read`, `run` or `interactive` pattern could match
  the same command -- `get **` or `get *` next to `get machineconfig **`, say --
  and at run time an extraction wins over every other list anyway.
- The app matches words, not the tool's meaning: it cannot know that
  `talosctl get mc` is the same as `get machineconfig`. Do not allow a
  command's aliases in plain patterns; the card lists every pattern, so a user
  can see if a plugin does.
- `k8sdockside.tools.extract` is absent on an app older than 0.1.33: test for
  it, and fall back.

The plugin's card says, for each extraction, which fields of which command its
pages read. The console in the dock is the user's own: what they type there
runs as they type it.

The plugin's card in Settings says how many kinds its pages read, whether
they may ask to change them, whether they ask registries, which GitHub
repositories' releases they ask for, and which services they call, before
anyone opens one. Keep `ui.kinds` to what
you use: it is the first thing a careful user reads.

## Credit

Put your name on it:

```json
"author": "Acme Inc",
"authorUrl": "https://acme.example",
"links": [
    { "label": "Source", "url": "https://github.com/acme/k8sdockside-mesh" },
    { "label": "acme.io", "url": "https://acme.io" }
]
```

The app credits the author wherever it shows the plugin: on its card in
**Settings → Plugins**, on the generated overview, and on a line it draws
itself under an overview page of the plugin's own — outside the page's frame,
so it is there however the page is drawn. The name links to `authorUrl`.
`author` is at most 80 characters; `authorUrl` is `http(s)` only, needs
`author`, and is read by K8s Dockside 0.0.19 and newer — set `minAppVersion` to
`0.0.19` if you use it, so an older app says it is too old rather than
refusing an unknown field.

Next to the author, a badge says where the plugin stands:

| Badge | Means |
| --- | --- |
| **Built in** | Ships with the app. |
| **Official** | Kept alongside the app by its author, and installed from the repository the app's list names. The app checks the repository an installed plugin was cloned from, not its id, so no plugin can take the badge by taking a name. |
| **Community** | Everyone else — which is most plugins, and is not a warning. It is checked when it loads and its pages are sandboxed like every other plugin's; it simply has not been reviewed by the project. |

A pack's `author` and `authorUrl` are given to the plugins in it that name no
author of their own.

## Publish it

A plugin in a repository of its own installs with **Settings → Plugins → From a
repository**, and updates with the card's **Update from repository** button.

1. **Layout**: `plugin.json` at the root, `ui/` beside it. `package.json`,
   `tsconfig.json` and the like at the root are skipped, not read as plugins.
2. **CI**: run the app's checks on every push. With GitHub Actions:

   ```yaml
   name: check
   on: [push, pull_request]
   permissions:
       contents: read
   jobs:
       plugin:
           runs-on: ubuntu-latest
           steps:
               - uses: actions/checkout@v7
               - uses: actions/setup-go@v7
                 with:
                     go-version: stable
               - run: go run github.com/k8sdockside/k8sdockside/cmd/plugincheck@main .
   ```

   A TypeScript plugin also type-checks, tests and checks `ui/` matches a fresh
   build first — the example's `npm run check`.
3. **Versions**: bump `version` when you change the plugin; set
   `minAppVersion` to the first app release with everything you use, and the
   check tells an older app's user to update rather than listing field errors.
   `plugincheck -app 0.0.15 .` checks as that release would.
4. **Say what it reads**: the README is where someone decides whether to trust
   it. Name the kinds it reads, whether it writes, and what it writes.

Anyone can install it from its address now. Getting it onto the app's own list
is the next step.

## Get listed in the app

**Settings → Plugins → Available** offers the plugins in
[`internal/plugins/known.json`](../internal/plugins/known.json) with one
**Install** button each, and the sidebar suggests one for any cluster running
what it is about. The list is compiled into the app, and apps from 0.1.19 on
also read the copy on this repository's `main` branch every few hours, so
getting on it is a pull request to this repository adding an entry:

```json
{
    "id": "acme",
    "name": "Acme Mesh",
    "tagline": "service mesh",
    "category": "networking",
    "icon": "share",
    "description": "What it shows, in two sentences: what to look at first, and what it adds to objects.",
    "repo": "https://github.com/acme/k8sdockside-mesh.git",
    "author": "Acme Inc",
    "authorUrl": "https://acme.example",
    "detect": ["crd:meshes.acme.io"],
    "links": [
        { "label": "acme.io", "url": "https://acme.io" },
        { "label": "Source", "url": "https://github.com/acme/k8sdockside-mesh" }
    ]
}
```

| Field | |
| --- | --- |
| `id` | The plugin's own id, exactly as in its `plugin.json`. |
| `category` | What it is about, from the list in [the manifest reference](plugins.md#writing-one). Every entry on the list names one: it is what Settings filters by, and a plugin filed under `other` is one nobody finds by looking for what it does. |
| `repo` | A public `https://` git address; installing clones it. |
| `author`, `authorUrl` | Required and optional, as in the manifest. Everyone on the list is credited. |
| `detect` | Kinds whose presence means the product runs in a cluster, so the sidebar can suggest the plugin there. Leave it out for a plugin that works on any cluster. |
| `detectWorkloads` | For a product that installs no custom resources at all: objects whose presence gives it away, as `[{ "kind", "namespace", "selector", "field", "values" }]` — Flannel is found by its DaemonSet, `{ "kind": "daemonsets", "selector": "app=flannel" }`. Any one of them matching is enough. Each needs a `selector`, a `field`, or both; `namespace` is optional (every namespace without it). A `field` recognises an object by what it says rather than how it is labelled: a field path as in `cards`, or one ending in a `{key}` lookup for a key with dots in it. An object matches when the field holds one of `values`, or, with none given, anything but nothing or zero — `{ "kind": "nodes", "field": "status.capacity{nvidia.com/gpu}" }` is a node with NVIDIA GPUs, and `{ "kind": "resourceslices", "field": "spec.driver", "values": ["gpu.nvidia.com"] }` a DRA driver publishing them. The field form needs K8s Dockside 0.1.14 or newer. Unlike `detect`, which is answered from definitions the app has already read, each of these is a real query, so keep them few and narrow. |
| `links` | At least one: what it is about, and its source. |
| `official` | Leave it out. It is for plugins kept alongside the app by its author. |

What the pull request needs:

- [ ] The repository is public, and `plugincheck` passes in its CI.
- [ ] Its README says what it shows, what it reads and whether it writes.
- [ ] It does something for a real product or a common need, and is not a
      duplicate of a built-in or of another plugin on the list.
- [ ] The entry has a tagline, a category, a description, an author and a link
      — the app's own test, `go test ./internal/plugins/`, fails without them.
- [ ] A row for it in the table under
      [The plugins the app knows of](plugins.md#the-plugins-the-app-knows-of).

Once it is merged it reaches apps from 0.1.19 on within about six hours, and
older apps with their next release. Give the entry a `minAppVersion` when the
plugin has one, so an older app does not offer an install that would not load.
From then on your plugin is
yours: updates are pushed to your repository and reach users through **Update
from repository**, with no change needed here unless its address moves.

## Examples to copy

| Plugin | Shows how to |
| --- | --- |
| [k8sdockside/image-inventory](https://github.com/k8sdockside/image-inventory) | TypeScript with esbuild, tests and CI: an overview, a view and a panel over core kinds, a patch. The one to copy. |
| [k8sdockside/optimization](https://github.com/k8sdockside/optimization) | TypeScript: rules with tests, a score, Prometheus data through `charts()`, `create` and `patch`. |
| [k8sdockside/vitistack](https://github.com/k8sdockside/vitistack) | TypeScript: an SVG node graph with a layout of its own, several views that hand each other an object through `storage`, panels on its own kinds and on another plugin's, actions, and `patch` behind buttons. |
| [k8sdockside/metallb](https://github.com/k8sdockside/metallb) | Plain JavaScript: an overview of its own, views and panels. |
| [k8sdockside/certmanager](https://github.com/k8sdockside/certmanager) | Plain JavaScript: panels on built-in kinds (Ingresses, Gateways), charts on objects. |
| [`internal/plugins/builtin/`](../internal/plugins/builtin/) | The built-ins, in the same format: `argocd.json` and `flux.json` have actions, an overview, a view and panels of their own; `prometheus.json` has every kind of chart. |

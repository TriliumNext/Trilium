---
name: developing-plugins
description: >-
  Use when working on Trilium's plugin system or on a plugin: the plugin package format
  (`.triliumplugin`, `manifest.json`, `index.js`) and its JSON schema, installing a plugin
  (`installPlugin()`, the hidden `_plugins` note, `GET /api/plugins`, `POST /etapi/plugins`), the
  client loader (`apps/client/src/services/plugins.ts`, `loadPlugins()`, `getPluginNoteType()`),
  the `plugin` note type and its type widget (`Plugin.tsx`), the "unsupported" screen shown for a
  note no plugin displays or whose type is unknown, the plugin SDK and its `trilium-plugin`
  command (`packages/plugin-sdk`: `lint`, `build`, `dev` with its own Trilium instance), the
  example plugins, or a plugin kept in a repository of its own (such as
  `../trilium-plugin-music-sheet`). Covers the decisions already taken (in-page execution with an
  API shaped for a later iframe, storage as notes, routing by MIME type), the traps already hit,
  how to test each layer, and what is not built yet (lazy loading, access to note content,
  permissions, uninstall, an install screen, publishing the SDK). Also load it before adding a
  capability to the plugin API or a field to the manifest.
---

# Developing plugins

A **plugin** is frontend code, written and built outside Trilium, that an instance installs and
runs. The system is young and lives on the `feat/plugins` branch. It aims to stay the smallest
thing that works, so check "Not built yet" before assuming a feature exists, and prefer extending
one of the pieces below over adding a new one.

## Decisions that are settled

- **A plugin is frontend only.** It has no backend code. It reaches data through the plugin API.
- **Plugin code runs in the page, and the API is shaped for an iframe.** Every API member must be
  async and take and return serializable values, so that it can move behind `postMessage` later
  without plugins changing. Until then a plugin is as trusted as a script note. Never hand a
  plugin a live object (`FNote`, a component, `froca`).
- **An installed plugin is a note.** `installPlugin()` writes the note `_plugin_<id>` under the
  hidden `_plugins` note: the manifest is the content, every other file of the package is an
  attachment. It therefore syncs and needs no storage of its own in standalone or mobile.
- **A plugin note type is the note type `plugin` plus a MIME type.** The MIME type says which
  plugin displays the note. Plugins cannot add a `NoteType` of their own.
- **The manifest declares, the script implements.** Titles, icons and MIME types are in the
  manifest, so menus never need plugin code.
- **Trilium provides the UI runtime.** A plugin imports Preact, the hooks and JSX from
  `@triliumnext/plugin-sdk/ui`, never from `preact`. The build leaves that module out of the
  bundle and the app supplies it, so a plugin carries no framework and a Preact upgrade is handled
  in one place. Other apps with in-page plugins (Grafana, the WordPress block editor) do the same.
- **Safe mode loads no plugin.** `getInstalledPlugins()` returns nothing under `TRILIUM_SAFE_MODE`.

## The pieces

| Piece | File | Role |
|---|---|---|
| Manifest and API types | `packages/commons/src/lib/plugin_manifest.ts` | `PluginManifest`, `parsePluginManifest()`, `PluginModule`, `PluginNoteType`, the ID, MIME and icon patterns. Must stay free of imports: the CLI runs it directly in Node |
| UI runtime | `packages/commons/src/lib/plugin_ui.ts` | What `@triliumnext/plugin-sdk/ui` exports: a chosen part of Preact, the hooks, `componentNoteType()`. Every export is plugin API. Not in the commons index, which the backend loads |
| JSON schema | `packages/plugin-sdk/manifest.schema.json` | Editor validation of `manifest.json`. A spec in commons fails when it and `parsePluginManifest()` disagree |
| Install and list | `packages/trilium-core/src/services/plugins.ts` | `installPlugin(zip)`, `getInstalledPlugins()` |
| Routes | `packages/trilium-core/src/routes/index.ts`, `apps/server/src/etapi/plugins.ts` | `GET /api/plugins` (core, all runtimes), `POST /etapi/plugins` (server only, no caller at present) |
| Client loader | `apps/client/src/services/plugins.ts` | `loadPlugins()`, `getPluginNoteType(mime)`, `pluginNoteTypeMappings` |
| Type widgets | `apps/client/src/widgets/type_widgets/Plugin.tsx` | `Plugin` mounts the note type, `Unsupported` is the placeholder |
| Routing | `getExtendedWidgetType()` in `apps/client/src/widgets/NoteDetail.tsx` | Picks `plugin` or `unsupported` |
| CLI | `packages/plugin-sdk/src/` | `cli.ts` (`lint`, `build`, starts `dev`), `bundle.ts` (esbuild and zip), `dev.ts` (the dev instance) |
| What a plugin imports | `packages/plugin-sdk/src/`, `tsconfig.plugin.json` | `index.ts` (types), `ui.ts` and `jsx-runtime.ts` (types of the UI runtime), the `tsconfig` a plugin extends |
| Examples | `packages/plugin-sdk/examples/` | `hello-world` logs at startup, `hello-note-type` is a note type |

## Package and manifest

A `.triliumplugin` file is a zip with `manifest.json` and `index.js` at its root. `index.js` is
one bundled ES module: `build` inlines every npm dependency of the plugin into it.

```json
{
    "$schema": "./node_modules/@triliumnext/plugin-sdk/manifest.schema.json",
    "id": "music_sheet",
    "name": "Music Sheet",
    "version": "0.0.1",
    "apiVersion": 1,
    "noteTypes": [ { "mime": "text/vnd.abc", "title": "Music Sheet", "icon": "bx-music" } ]
}
```

- `id` allows only lowercase letters, digits and underscores, because it becomes part of a note
  ID. `hello-world` is invalid, `hello_world` is valid.
- `parsePluginManifest()` drops unknown keys, which also keeps `$schema` out of the package. The
  schema rejects them, so the editor is stricter than the server.
- **A new manifest field is three edits**: the type and the check in `plugin_manifest.ts`, the
  schema, and the sync assertions in `plugin_manifest.spec.ts`.

## A note type

The entry script exports `noteTypes`, keyed by the MIME type the manifest lists. The usual form
is a component (`src/index.tsx`):

```tsx
import { componentNoteType, useState } from "@triliumnext/plugin-sdk/ui";

function MusicSheet() {
    return <p>Music sheet goes here</p>;
}

export const noteTypes = {
    "text/vnd.abc": componentNoteType(MusicSheet)
};
```

- The contract underneath is `PluginNoteType.mount(element)`, which a plugin can also implement
  by hand with plain DOM. `mount()` receives an empty element that belongs to one note. The
  function it returns runs before the element leaves the document, so `Plugin.tsx` uses a layout
  effect. `componentNoteType()` renders the component there and unmounts it on release.
- A MIME type the manifest lists and the script does not export is logged to the console and
  skipped. It raises no toast and the plugin's other note types still register.
- Plugin note types appear as a group of their own in the menus that create a note. They are
  `static`, so the note type switcher does not offer them: switching would hand the content of
  another type to the plugin.
- A `plugin` note stores its content as text (`STRING_NOTE_TYPES`).

## The UI runtime

- `loadPlugins()` sets `globalThis.__triliumPluginRuntime` (`PLUGIN_RUNTIME_GLOBAL`) to
  `{ ui, jsxRuntime }` before it imports a plugin, and only when a plugin is installed, so a
  session without plugins loads none of it at startup.
- `bundle.ts` compiles JSX with `jsxImportSource: "@triliumnext/plugin-sdk/ui"` and resolves
  that module and its `jsx-runtime` to a stub that reads the global. A built `index.js` that
  contains Preact means the plugin imported `preact` directly.
- To expose something new to plugins, export it from `plugin_ui.ts`. The SDK's `ui.ts`
  re-exports that file for types and the client passes the same module at run time, so the two
  cannot drift. Removing or changing an export breaks installed plugins: that needs a new
  `PLUGIN_API_VERSION`.
- Host components (`Button`, `FormTextBox`) are not exposed yet. A plugin gets the app's look
  through the theme's CSS variables and classes, which apply because it runs in the page.

## The unsupported screen

`getExtendedWidgetType()` resolves to `unsupported` in two cases, each with its own message:

- a `plugin` note whose MIME type no loaded plugin provides;
- a note whose type this version does not know, as a newer version can sync one in.

The consistency checks no longer turn a note of unknown type into a file note. Do not add that
back: the rewrite would sync and destroy the note on the instance that understands it. Only the
note view handles an unknown type so far; the tree icon, search, export and shared pages are not
audited. The sync version has not been bumped for the `plugin` type.

## The CLI and dev mode

```bash
pnpm --filter @triliumnext/plugin-sdk example:dev            # hello-world
pnpm --filter @triliumnext/plugin-sdk example:note-type:dev  # hello-note-type
node packages/plugin-sdk/src/cli.ts <lint|build|dev> <plugin directory>
```

- `lint` validates the manifest. If the plugin has a `tsconfig.json`, it also typechecks with
  the plugin's own `typescript` dependency and fails when that is missing. The in-repo examples
  have no `tsconfig.json`; `pnpm typecheck` covers them through the SDK's.
- `build` writes `dist/<id>-<version>.triliumplugin`.
- `dev` starts a Trilium instance of its own, in-process from the server sources, modelled on
  `apps/script-deployer/src/dev.ts`. It needs no ETAPI token and no login
  (`TRILIUM_GENERAL_NOAUTHENTICATION`). The first run creates an empty database in `.trilium-dev`
  inside the plugin directory. Each rebuild calls `installPlugin()` directly, then
  `ws.reloadFrontend()`. The port is `TRILIUM_PORT`, 37843 by default.
- `lint` and `build` run under Node's type stripping alone. The server sources need tsx, so `dev`
  starts `dev.ts` in a child process with the tsx loader.
- A change to core or server code needs the dev instance restarted. Client code is served by
  Vite and needs only a page reload.

## A plugin in its own repository

`../trilium-plugin-music-sheet` is the reference. Its `package.json` depends on the SDK through
`"@triliumnext/plugin-sdk": "link:../Notes/packages/plugin-sdk"`, which provides the
`trilium-plugin` command, the API types and the schema path. Its `tsconfig.json` extends
`@triliumnext/plugin-sdk/tsconfig.plugin.json`, which sets up JSX, and it has `typescript` as a
dev dependency. `pnpm dev`, `pnpm build` and `pnpm lint` then work there. A library is added with `pnpm add` and an `import`; the build
inlines it. The link ties the repository to that relative path until the SDK is published.

## Traps already hit

- **Never import `note_types.ts` from the startup path.** That module translates its titles when
  it loads. `plugins.ts` is imported by `app_startup.ts`, before the locale is ready, and a value
  import from it left every built-in note type title empty. `plugins.ts` imports only types from
  it, and `note_types.ts` reads `pluginNoteTypeMappings`.
- **The client's startup requests are gated.** A new request or module at startup fails
  `pnpm dev:check-startup` until it is accepted with `--update` (`measure-startup-requests` skill).
- **The entry script is imported from a blob URL.** Its text comes from the attachment blob
  route, which is answered in-page in standalone and mobile. The attachment download routes do not
  serve a content type a module import accepts.
- **Check for the dev database before the server opens it.** Opening creates `document.db`, so a
  later existence check never sees a first run.
- **Forward signals to the dev child.** Without it, terminating the CLI left the server running
  and the next run failed on a busy port.
- **`_plugins` exists only after `checkHiddenSubtree()`.** A core spec that installs a plugin
  calls it in `beforeAll`.
- **Do not kill dev servers by pattern.** `pkill -f` and `pgrep -f` match the shell that runs
  them, and the user often has a dev instance of their own running. Use a port of your own
  (`TRILIUM_PORT`) for a test run and let `timeout` end it.
- **The internal API needs a CSRF token**, so `curl` can read `GET /api/plugins` on a dev
  instance but cannot create a note there.

## Testing

| Layer | Spec | Run |
|---|---|---|
| UI runtime | `packages/commons/src/lib/plugin_ui.spec.ts` | `pnpm --filter @triliumnext/commons test plugin_ui --run` |
| Manifest and schema | `packages/commons/src/lib/plugin_manifest.spec.ts` | `pnpm --filter @triliumnext/commons test plugin_manifest --run` |
| Install and list | `packages/trilium-core/src/services/plugins.spec.ts` | `pnpm --filter server test plugins.spec` and `pnpm --filter standalone test plugins.spec` |
| ETAPI install | `apps/server/spec/etapi/install-plugin.spec.ts` | `pnpm --filter server test install-plugin` |
| Loader and mappings | `apps/client/src/services/plugins.spec.ts` | `pnpm --filter client test services/plugins.spec` |
| Widgets | `apps/client/src/widgets/type_widgets/Plugin.spec.tsx` | `pnpm --filter client test type_widgets/Plugin.spec` |
| Routing | `apps/client/src/widgets/NoteDetail.spec.ts` | `pnpm --filter client test widgets/NoteDetail.spec` |

The loader takes the import function as a parameter, because happy-dom cannot import a blob URL.
The CLI has no specs: run `lint`, `build` and a short `dev` on an example instead, then read
`GET /api/plugins` on the dev instance. What a plugin renders is checked by the user in the
browser.

## Not built yet

- **Lazy loading.** Every plugin's script is imported at startup. The plan: import a plugin the
  first time a note of one of its MIME types is displayed, and keep startup loading only for a
  plugin that declares no note types. This is needed before a plugin bundles a large library.
- **Access to the note.** `mount()` gets only the element. The plan is a second argument with
  async `getContent()`, `setContent(text)` (through the debounced save the built-in editors use)
  and `onContentChange(callback)`, offered to a component as hooks from the UI runtime.
- **Styles.** No convention for a plugin stylesheet. Add one (`style.css` in the package) when a
  plugin first needs it.
- **Permissions.** Designed, not implemented: a note type plugin reaches only the note it
  displays, and anything wider is a named permission in the manifest shown at install.
  Enforcement needs the iframe.
- **Uninstall and an install screen.** A plugin is installed only by `dev`, or by ETAPI.
- **Publishing the SDK.** It is private, runs as TypeScript and depends on the server sources for
  `dev`. A published SDK needs a bundling step, another way to get a server, and a stable path or
  URL for the schema.
- **User Guide and changelog.** Nothing is documented for users yet.

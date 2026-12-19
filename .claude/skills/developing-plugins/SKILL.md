---
name: developing-plugins
description: >-
  Use when working on Trilium's plugin system or on a plugin: the plugin package format
  (`.triliumplugin`, `manifest.json`, `index.js`) and its JSON schema, installing a plugin
  (`installPlugin()`, the hidden `_plugins` note, `GET /api/plugins`, `POST /etapi/plugins`), the
  client loader (`apps/client/src/plugins/plugins.ts`, `loadPlugins()`, `canDisplayPluginNote()`),
  the `plugin` note type and its type widget (`Plugin.tsx`), the "unsupported" screen shown for a
  note no plugin displays or whose type is unknown, the plugin SDK and its `trilium-plugin`
  command (`packages/plugin-sdk`: `lint`, `build`, `dev` with its own Trilium instance), the
  example plugins, or a plugin kept in a repository of its own (such as
  `../trilium-plugin-music-sheet`), or the UI runtime that plugins import as
  `@triliumnext/plugin-sdk/ui` (`plugin_ui.ts` in commons, `frame/plugin_frame.tsx` in the client:
  Preact, `useNote()`, `SvgSplitEditor`), the plugin settings (_Options → Plugins_: install after
  a confirmation of the manifest, disable, remove), enabling plugins (`config.ini`, the desktop's
  Security switch), or the permissions of a plugin. Covers the decisions already taken (plugins
  run only in sandboxed frames, never in the page, storage as notes, routing by MIME type, Trilium
  provides Preact), the traps already hit, how to test each layer, and what is not built yet (more
  host components and permissions, approval of a plugin that arrives by sync, publishing the SDK).
  Also load it before exposing a hook or component to plugins or adding a field to the manifest.
---

# Developing plugins

A **plugin** is frontend code, written and built outside Trilium, that an instance installs and
runs. The system is young and lives on the `feat/plugins` branch. It aims to stay the smallest
thing that works, so check "Not built yet" before assuming a feature exists, and prefer extending
one of the pieces below over adding a new one.

## Decisions that are settled

- **A plugin is frontend only.** It has no backend code.
- **Plugin code runs only in sandboxed frames, never in the page.** A frame has no origin and
  no network, and reaches the one note it displays through messages; see "Sandboxed plugins".
  The tier that ran a plugin in the page, with the trust of a script note, was removed, with
  the `sandbox` field of the manifest: do not add a way back, such as an import of a plugin
  script by the page. A plugin without a note type therefore has nothing to run, which `lint`
  and the loader warn about. The API is still unstable: prefer hooks and props that are data,
  and do not add a member that only works in the host's realm. Do not build a sandbox inside the page's own
  realm: Figma and Grafana each withdrew theirs.
- **Plugins are inert unless the instance enables them.** `[Security] pluginsEnabled` in
  `config.ini` (or `TRILIUM_SECURITY_PLUGINS_ENABLED`) is `false` by default. Without it
  `arePluginsEnabled()` is `false`: `getInstalledPlugins()` lists none, `installPlugin()` throws
  a `ForbiddenError` (403 `PLUGINS_DISABLED` over ETAPI) and `getPluginNoteTypeIcon()` returns
  nothing. Every reader of the plugin notes goes through one of those three; a new one must too.
  The flag is `CoreConfig.Security.pluginsEnabled`. A server reads it from `config.ini`; the
  desktop and standalone (with mobile) also from their `security.json`, as backend scripting and
  the SQL console are, never from an option, which a script could write. It is a
  `SecurityToggleName`, changed from _Options → Security_ through `setPluginsEnabled()` of the
  shared `SecurityToggleApi`: on the desktop behind an OS confirmation, applied by `main.ts` at
  launch; in standalone behind the browser's `confirm()` of `security_gate.ts`, written by the
  worker that holds the OPFS file and read by `toCoreConfig()` on the next load. The client reads it as the read-only option
  `pluginsEnabled`. The dev and test instance of the SDK sets the environment variable.
- **A note type is a component, and there is one way to write one.** Do not add a second kind of
  note type (a `mount()` callback and a `renderSvg()` callback both existed and were removed).
  A plugin that needs more gets a new hook or component in the UI runtime.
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
  in one place. Grafana and the WordPress block editor do the same for their plugins.
- **Safe mode loads no plugin.** `getInstalledPlugins()` returns nothing under `TRILIUM_SAFE_MODE`.
  `listPlugins()` still lists them, so the settings can disable or remove the plugin at fault.
- **A disabled plugin is a `#disabled` label on its note** (`PLUGIN_DISABLED_LABEL`): it syncs and
  survives a reinstall. `getInstalledPlugins()` and the note type cache skip it, so nothing of it
  runs. A cache of what plugins declare keys on `getPluginNotesVersion()`, which includes the label.
  Removal deletes the plugin note; plugin options stay, for a reinstall.

## The pieces

The client's own plugin code is in `apps/client/src/plugins/`: the loader, the UI runtime and the
page's end of the frames. `frame/` under it holds what is built into the scripts of the frames,
which must import nothing from outside that folder but commons and Preact. The type widgets
(`Plugin.tsx`, `PluginFrame.tsx`) stay in `widgets/type_widgets/` with the others.

| Piece | File | Role |
|---|---|---|
| Manifest and API types | `packages/commons/src/lib/plugin_manifest.ts` | `PluginManifest`, `parsePluginManifest()`, `PLUGIN_RUNTIME_GLOBAL`, the ID, MIME and icon patterns. Must stay free of imports: the CLI runs it directly in Node |
| UI runtime, declared | `packages/commons/src/lib/plugin_ui.ts` | What `@triliumnext/plugin-sdk/ui` exports, as plugins see it: a chosen part of Preact and the hooks (real), `useNote()`, `useNoteContent()`, `useNotePreview()`, `useColorScheme()`, `useLanguage()`, `useThemeColors()`, `useThemeFont()`, `useResource()`, `useLoadingSpinner()`, `downloadFile()`, `printDocument()`, `ImageViewer` and `SvgSplitEditor` (`declare` only), `PluginModule`, `PluginNoteType`. Not in the commons index, which the backend loads |
| UI runtime, implemented | `apps/client/src/plugins/frame/plugin_frame.tsx` | `frameUi`, the object plugins receive in their frame |
| Host hooks | `apps/client/src/plugins/plugin_host.tsx` | What the page does for a frame: `useNoteContent()`, `useNotePreview()`, `useResource()`, `usePluginOptions()`, `useLanguage()`, and `PluginNoteContext`, through which they reach the note |
| JSON schema | `packages/plugin-sdk/manifest.schema.json` | Editor validation of `manifest.json`. A spec in commons fails when it and `parsePluginManifest()` disagree |
| Install and list | `packages/trilium-core/src/services/plugins.ts` | `installPlugin(zip)`, `getInstalledPlugins()`; for the settings `listPlugins()`, `setPluginDisabled()`, `removePlugin()` |
| Routes | `packages/trilium-core/src/routes/index.ts`, `routes/api/plugins.ts`, `apps/server/src/etapi/plugins.ts` | `GET /api/plugins` (the loader), `GET /api/plugins/management`, `POST /api/plugins` (upload), `PATCH`/`DELETE /api/plugins/:pluginId` (core, all runtimes); `POST /etapi/plugins` (server only) |
| Settings page | `apps/client/src/widgets/type_widgets/options/plugins.tsx` | _Options → Plugins_ (`_optionsPlugins`): list, install, disable, remove, then offers a reload. `plugin_install_dialog.tsx` shows all of the manifest of the chosen package for confirmation before uploading it; a field added to the manifest belongs there too. `readPluginPackageManifest()` (`plugins/plugin_package.ts`) reads only the zip's central directory and `manifest.json`, with `DecompressionStream("deflate-raw")` and no zip library, then `parsePluginManifest()` |
| Client loader | `apps/client/src/plugins/plugins.ts` | `whenPluginsListed()` reads the plugins and their note types from the manifests, `canDisplayPluginNote(mime)` answers the routing, `loadPluginScript()` reads the text of a script for a frame, `pluginNoteTypeMappings` feeds the menus and `getPluginNoteTypeIcon()` the note icons |
| Type widgets | `apps/client/src/widgets/type_widgets/Plugin.tsx` | `Plugin` renders `PluginFrame` inside `PluginNoteContext`; `Unsupported` is the placeholder |
| Sandbox, page side | `apps/client/src/widgets/type_widgets/PluginFrame.tsx` | Creates the frame of a note and bridges the host hooks to it over a message port |
| Sandbox, shared | `apps/client/src/plugins/plugin_sandbox.ts` | `buildFrameDocument()` writes the document and policy of every plugin frame; `getPluginHighlighter()` and `usePluginHighlighting()` run a `highlight` script in a frame of its own |
| Sandbox, frame side | `apps/client/src/plugins/frame/plugin_frame.tsx` | The UI runtime as a sandboxed plugin gets it, in the frame that displays a note: the same hooks over the port. `plugin_highlight_frame.ts` is the script of a highlighter frame (only `tokenize()`, no Preact), and `plugin_frame_start.ts` is what both start with. Each is built into one script by the `plugin-frame` Vite plugin (`virtual:plugin-frame`) |
| Routing | `getExtendedWidgetType()` in `apps/client/src/widgets/NoteDetail.tsx` | Picks `plugin` or `unsupported` |
| CLI | `packages/plugin-sdk/src/` | `cli.ts` (`lint`, `build`, starts `dev` and `test`), `bundle.ts` (esbuild and zip), `dev.ts` (the dev and test instance) |
| Test toolkit | `packages/plugin-sdk/src/test/` | `index.ts` is `@triliumnext/plugin-sdk/test`: Playwright's `test` and `expect` with the `trilium` fixture. `playwright.config.ts` is the configuration `trilium-plugin test` runs with |
| What a plugin imports | `packages/plugin-sdk/src/`, `tsconfig.plugin.json` | `index.ts` (types), `ui.ts` and `jsx-runtime.ts` (types of the UI runtime), the `tsconfig` a plugin extends |
| Examples | `packages/plugin-sdk/examples/` | `hello-note-type` is a note type |

## Package and manifest

A `.triliumplugin` file is a zip with `manifest.json` and `index.js` at its root. `index.js` is
one bundled ES module: `build` inlines every npm dependency of the plugin into it. A script that
the manifest names beyond it (see "Scripts of a note type") is a bundle of its own in the package.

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

- **Read-only.** `"readOnly": true` on a manifest note type says that its notes honour `#readOnly`.
  `isPluginNoteTypeReadOnlyCapable(mime)` (client `plugins.ts`) reads it, and both gates ask it:
  `NoteContext.isReadOnlyIfKnown()`, which shows the badge and the menu entry that unlock the
  note, and `useEffectiveReadOnly()`, which the host editors (`SvgSplitEditor`, `SplitEditor`,
  `useNoteContent()`) read. Without it a plugin note is always editable and ignores the label,
  as a lock that a note type ignores, or a lock with no badge to open it, are both worse. Auto
  read-only by size does not apply to plugin notes. The field is optional so installed plugins
  keep loading; `lint` warns about a note type that leaves it out (`getPluginManifestWarnings()`
  in `plugin_manifest.ts`, which the CLI prints without failing).
- **Full width.** `"fullWidth": true` on a manifest note type makes its notes take the full width
  of the content, as canvas and Mermaid notes do, instead of the `maxContentWidth` set for text.
  `isPluginNoteTypeFullWidth(mime)` (client `plugins.ts`) reads it for `isAlwaysFullWidthByType()`
  in `note_wrapper.ts`. The commons `isFullWidthNoteType()`, which shared pages and attachments
  read, knows no manifest, so a shared plugin note keeps the width of text. Leaving it out is
  not worth a lint warning: the note just keeps the width of text.
- **File extensions.** `"extensions": [ "drawio", "dio" ]` on a manifest note type (lowercase, no
  dot, one segment: `PLUGIN_EXTENSION_PATTERN`) routes a file to that note type on import and
  names the file of one of its notes with the first entry. Core reads it through
  `getPluginNoteTypeOfFile()` and `getPluginNoteTypeExtension()` (core `plugins.ts`, cached with
  the icons). `importSingleFileAs()` checks it after Trilium's own formats and before the code,
  image and file fallbacks, and drops only that extension from the title. `mapByNoteType()`
  (single export), `BNote.getFileName()` (downloads), revision downloads and `mapExtension()`
  (ZIP export) name the file with it; `formatDownloadTitle()` takes it as `typeExtension`, as
  `utils/index.ts` must not import `plugins.ts`. Two plugins that list one extension: the first
  plugin note under `_plugins` wins. `.drawio.svg` keeps `.svg` as its extension, so it stays an
  image. Without the plugin, or with plugins disabled, the file imports as a file note and is not
  converted later.
- `id` allows only lowercase letters, digits and underscores, because it becomes part of a note
  ID. `hello-world` is invalid, `hello_world` is valid.
- `parsePluginManifest()` drops unknown keys, which also keeps `$schema` out of the package. The
  schema rejects them, so the editor is stricter than the server.
- **Permissions.** `"permissions": [ "downloads", "network" ]` lists what a plugin may do beyond
  displaying its notes (`PLUGIN_PERMISSIONS`, `hasPluginPermission()`). The page checks it, never
  the frame: a frame can claim anything. An unknown permission fails the manifest, so a plugin
  written for a newer Trilium is refused rather than run without what it relies on.
  - `downloads`: the page saves the files the frame hands over (`downloadPluginFile()`).
  - `network`: online instead of offline. `buildFrameDocument(…, { network })` adds `https:` to
    `connect-src`, `img-src`, `media-src`, `frame-src` and `font-src` of the note frame, and
    `getPluginResourcePolicy(…, { network })` (server, from `isPluginOnline()`) the same to the
    resource pages. `script-src` never names a remote source, so the code that runs is always the
    package's. The highlighter and print frames stay offline whatever the manifest says: they are
    handed note content. Any HTTPS host, not a list: a list of hosts would be the next step.
  A permission is granted by installing the plugin, with no consent per permission. The install
  dialog shows `network` as an entry of its own ("Needs internet access" or "Works offline",
  `InternetAccess`) and lists the others with an icon and a title in the form "Can save files"
  (`PERMISSIONS` in `plugin_install_dialog.tsx`, which a new permission needs an entry in).
- **A new manifest field is three edits**: the type and the check in `plugin_manifest.ts`, the
  schema, and the sync assertions in `plugin_manifest.spec.ts`.

## A note type

The entry script exports `noteTypes`: a component for each MIME type the manifest lists
(`src/index.tsx`). The component takes no props and reaches the note through the UI runtime:

```tsx
import type { PluginModule } from "@triliumnext/plugin-sdk";
import { SvgSplitEditor, useNote } from "@triliumnext/plugin-sdk/ui";

function MusicSheet() {
    const note = useNote();
    return <SvgSplitEditor renderSvg={(abc) => drawSheet(abc)} />;
}

export const noteTypes: PluginModule["noteTypes"] = {
    "text/vnd.abc": MusicSheet
};
```

- The component is rendered in the frame of the plugin, by `plugin_frame.tsx`. One that throws
  shows its message in place of the note (`failed`), for that note only.
- **The frame stays from one note to the next** of the same MIME type, as a built-in type
  widget does, so an editor in an iframe (draw.io) does not load again. State that belongs to
  one note must follow `useNote()`; `useNoteContent()` already does.
  End-to-end specs switch notes through `treeNote()`: `openNote()` changes the URL, and the
  note then shows in a second note view, next to the first, which stays mounted.
- A MIME type the manifest lists and the script does not export fails in the frame, and the
  note shows that message.
- Plugin note types appear as a group of their own in the menus that create a note. They are
  `static`, so the note type switcher does not offer them: switching would hand the content of
  another type to the plugin.
- A `plugin` note stores its content as text (`STRING_NOTE_TYPES`) and counts as content-backed
  (`BLOB_BACKED_TYPES`), so a note whose content has not synced shows the download placeholder
  and not an empty editor.

## The UI runtime

A plugin imports Preact, the hooks, JSX and Trilium's own hooks and components from
`@triliumnext/plugin-sdk/ui`, never from `preact`. The build leaves that module out of the
bundle and the app supplies it, as Grafana and the WordPress block editor do for their plugins.

- The frame sets `globalThis.__triliumPluginRuntime` (`PLUGIN_RUNTIME_GLOBAL`) to
  `{ ui, jsxRuntime }` before it imports the entry script. The page never sets it.
- `bundle.ts` compiles JSX with `jsxImportSource: "@triliumnext/plugin-sdk/ui"` and resolves
  that module and its `jsx-runtime` to a stub that reads the global. A built `index.js` that
  contains Preact means the plugin imported `preact` directly, or was built by a stale `dev`.
- **To expose a hook or component**: declare it in commons `plugin_ui.ts` with `export declare`
  and the props a plugin passes, then implement it in `frame/plugin_frame.tsx` and add it to
  `frameUi`, with a host hook in `plugin_host.tsx` and a `state` message when it needs something of
  the page. That object is typed as the commons module, so a missing or mismatched member
  fails `pnpm typecheck`. This is the pattern of `script_api_preact.ts`.
- A member that needs the note reads `PluginNoteContext`, which holds the `TypeWidgetProps` of
  the note. The plugin passes only its own props; `SvgSplitEditor` takes `renderSvg`,
  `placeholder` and `samples` and gets the note, its context and its parent component from there.
- `samples` is a list of `{ name, content }` shown as buttons under an empty note. It is the
  `samples` prop of `SplitEditor` itself, which Mermaid passes its sample diagrams to, so both
  go through one path. The plugin supplies the names as plain text: plugins have no
  translations yet.
- The source of a split editor is colored by the `highlight` script of the note type, not by a
  prop: see "Scripts of a note type". A Lezer grammar or an editor extension from a plugin is
  not supported, as CodeMirror must stay a single instance.
- **A split editor shows a picture, and nothing live.** `renderSvg(content)` returns SVG markup,
  which Trilium shows as an image (`pictureAsImage` of the internal `SvgSplitEditor`: an `<img>`
  with a `blob:` address in the page's own zoom and pan viewer) and saves as the preview of the
  note. An image runs nothing, takes no click and loads
  nothing, so the picture needs a `viewBox`, no fixed size, system fonts or text as paths, and
  embedded images. A library that measures (abcjs) draws into an element that it adds to the
  document and removes, then serializes the `<svg>`.
  - `liveSvg` is a picture shown in place of the one drawn, while the plugin gives it: the
    same picture with what is true only now. It is never saved, exported or printed, and is
    colored and shown as an image like the other. It is how a plugin changes its preview
    after the draw, with no member of the API that knows what the change means: the music
    sheet keeps the `<svg>` that abcjs drew, in no document, colors the notes that sound in it
    and serializes it on each note. A color must be a value: a picture knows no variable of
    the theme. Each change sends the whole picture and replaces the image, so it suits a few
    changes per second; how that feels on a long score is not measured. Rejected for being
    specific to one plugin: a list of rectangles for the page to draw over the picture.
  - The frame of a split editor is off screen, where a browser can hold back
    `requestAnimationFrame`. abcjs times its marks with it and falls back to a timer.
  - `renderPreview(element, content)`, which drew live elements into the preview, was removed:
    it put the preview in the frame of the plugin, which then needed its own zoom, pan, buttons
    and keyboard, and it cost the music sheet only the click on a note and the marking of the
    notes that play. A note type that needs a live surface draws the whole note (draw.io).
- `previewActions` is a list of `{ icon, title, onClick, active?, disabled? }` that the wrapper
  renders as `OverlayControlButton`s before the zoom buttons, through the `previewControls` slot
  of the internal `SvgSplitEditor`. The plugin describes its buttons as data and never draws a
  button over the content itself. They show only while a picture is drawn.
- `useNote()` returns a `PluginNote`: `noteId`, `title`, `type` and `mime`, which is all that
  a frame is told. In the page it is the live `FNote`, but do not widen the type: a member added
  there must be one that the page can send.
- `Button` takes `text`, `onClick`, `primary` and `disabled`. A plugin uses it in place of
  Bootstrap classes, which mean nothing in a frame.
- `useNoteContent({ onContentChange, getContent })` is for a note type that draws its own
  editor instead of `SvgSplitEditor`. It wraps `useEditorSpacedUpdate()`, so the save
  indicator, conflicts, revisions and the save on leaving work as in a built-in type widget.
  `onContentChange` receives the content once it loads and each version saved elsewhere, never
  the editor's own save. `getContent()` returns `{ content, preview? }` or `undefined`, and can
  be async; `preview` is SVG markup saved as `NOTE_TYPE_IMAGE_ATTACHMENTS.plugin` in the same
  save, so the note gets the preview that `SvgSplitEditor` would give it. It returns
  `{ scheduleSave(), readOnly }`; `scheduleSave()` does nothing on a read-only note.
  `readOnly` follows `#readOnly` and the badge that unlocks the note for the view, where the
  manifest marks the note type `readOnly` (see "Read-only").
- The draw.io sample loads with `{ action: "load", xml, autosave: 1, readOnly }` (again on a
  change from elsewhere, and when `readOnly` changes) and keeps the XML of each `autosave`
  message as the content. The picture comes from `{ action: "export", format: "svg", asText:
  true }` at save time, matched to its answer by an ID echoed in `message`, with a timeout after
  which the note saves without one. **The XML of an `export` is always compressed** (draw.io
  passes `compressed` on that path, whatever `compressXml` says), so it is never saved as the
  content; the `autosave` XML is plain and readable by search and revisions.
- `useNotePreview()` returns `{ status, url }` for the picture the note saved
  (`plugin-export.svg`): `checking`, `missing` or `saved`. `url` carries the blob ID, so it
  changes with the picture, and the hook reads the attachments again on `entitiesReloaded`.
  `ImageViewer` is the viewer of image notes (`react/ImageViewer.tsx`) with only `src` and
  `alt`, loaded on demand for its zoom library and given `ZOOM_PAN_HINTS`, without the keys
  that move between the images of a folder. The draw.io sample shows the preview in it, under a
  strip with the download button, where the editor is `missing` or `unsupported`; a note
  without a preview keeps the centered offer.
- `useLanguage()` is the display language of Trilium as a BCP 47 tag (`toLanguageTag()` of the
  locale ID: `cn` is `zh-CN`, `pt_br` is `pt-BR`), so a plugin never learns Trilium's IDs.
  A change of language reloads the client, so it is fixed for a page. The draw.io sample passes
  it as `lang` (`zh-tw` and `pt-br` keep their region, other tags only the language) **only
  while the user has not picked a language in the editor**: `lang` wins over the `language`
  in the editor's `.drawio-config` (same origin, so readable from the plugin), which would make
  the Language menu useless, and with `lang` set the menu checks it instead of "Automatic".
- `useColorScheme()` is the host hook of the same name: `"light"` or `"dark"`, the theme of the
  app in effect, and it renders the component again on a change. A plugin that embeds another
  app passes it on. The draw.io sample puts `dark=1` or `dark=0` in the frame URL for the theme
  at load (`dark=0` holds against a dark system) and sends a later change as the message
  `{ action: "invokeAction", actionName: "darkMode" | "lightMode" }`, which keeps the diagram.
  `invokeAction` is documented; the two action names are from the source of draw.io.
- `useThemeColors()` is a curated set of the theme's colors (`ThemeColors`: background, panel,
  popup, text, muted text, border, hover, selected, field, focus), never the app's own variable
  names, which differ between the legacy and the Next theme and would become plugin API.
  `readThemeColors()` in `PluginFrame.tsx` reads each from the first property of
  `THEME_COLOR_PROPERTIES` that the theme declares and resolves it through an element of the page
  to a plain color, so no `var()`, `hsl(var(--custom-color-hue) …)` or `light-dark()` reaches a
  document where it would mean something else. Popups take the modal background, as the menus of
  the Next theme are translucent over a blur. It is sent before `colorScheme`, so a plugin that
  reacts to the scheme reads the new colors. The draw.io sample posts them to the editor as CSS
  that sets the custom properties of `grapheditor.css` (light and `--dark-` alike) under
  `:root:root`, as `{ trilium: "theme", css }`, an object that draw.io's own message handler,
  which parses JSON text, ignores; the listener that applies it is added to `PreConfig.js` by
  `vendor/build.ts`. It goes after the `configure` action: until then the `configure=1` listener
  parses every message and logs "Error in configure message" for the object. The fixture's `themeColor(property)` reads a resolved color of the page.
- `useThemeFont()` is the interface font: the computed `font-family` list and size of `body`,
  with the files of the families that the app loads itself (`readInterfaceFont()` in
  `custom_fonts.ts`). A family's files come from the `@font-face` rules of the app's stylesheets
  (the theme's Inter, Montserrat in the legacy themes) or, for `trilium-font-<noteId>`, from the
  user's font note that the options name (`registeredFonts`); a family installed on the device
  has none, and a file is fetched once per address. `PluginFrame` reads it again on
  `onFontChange()` (`font.ts`: `applyFontCss()` and `applyCustomFontsFromOptions()` call
  `notifyFontChange()`), on a change of color scheme and of the `theme` option, and sends it
  without files until they have loaded. A sandboxed document cannot fetch Trilium's files, but
  `new FontFace(family, buffer)` fetches nothing, so it passes any policy. The draw.io sample adds
  the family to its theme CSS for `.geEditor` and `--sm-font` (never the diagram) and posts the
  files with it; `PreConfig.js` registers them. The fixture's `interfaceFontFamily()` reads the
  family of the page.
- `downloadFile({ name, mime, data })` saves a file to the device, for a plugin whose manifest
  asks for `downloads`. Neither frame can download (`allow-downloads` is in no sandbox, nor in
  the policy of a resource): the frame sends `downloadFile` and the page saves it with
  `downloadPluginFile()` (`plugin_host.tsx`), which checks the permission, keeps the last part of
  the name, falls back to `application/octet-stream` for a MIME type it does not accept, caps
  the size at `MAX_PLUGIN_DOWNLOAD_SIZE` and answers `fileDownloaded` with why it refused. It
  goes through a `data:` URL (`utils.triggerDownload()`), as the click was in the frame and the
  page has no user activation. The draw.io sample passes `exportProtocol: 1` with `load`, so the
  exports of its File menu arrive as `export` messages with a `filename` and no `requestId`,
  binary formats as a base64 `data:` URL and text formats as text. Before, the editor saved them
  itself: Firefox turned the `blob:null` link into a navigation of the editor frame, which the
  `frame-src` of the plugin frame refused. `probeSandbox()` reports a download that a frame
  starts itself as `download`.
- `printDocument({ pages, pageSize })` prints pages that the plugin laid out itself, for an editor
  that has a print dialog of its own (draw.io). Neither frame can print (`allow-modals` is in no
  sandbox), so the frame sends `printDocument` and the page answers `documentPrinted`.
  `printPluginDocument()` (`plugins/plugin_document_print.ts`, imported on demand) checks the
  document (1 to `MAX_PRINTED_PAGES` pages of HTML, each edge from 1 px to 5 m), sanitizes each
  page with `sanitizePrintedHtml()` and mounts them in a `.plugin-printed-document` of the app
  window, hidden on screen, one box of `pageSize` per page, with an `@page` rule that Trilium
  writes from the numbers. No CSS of the plugin reaches the page: a sheet's layout must be in
  `style` attributes. It is printed as a live print (`services/live_print.ts`): the print preview
  with `documentPageSize` on Electron (pages of that size as a PDF, fitted to the paper on a
  printer), `printLiveInBrowser()` elsewhere. The element carries `LIVE_PRINT_TEMPORARY_ATTR`,
  so `endLivePrint()` removes it, and the preview dialog drops one that arrives while it is open.
  It needs no permission. The draw.io sample patches `mxPrintPreview` in `PreConfig.js`
  (`PRINT` in `vendor/build.ts`): `window.open()` during `open()` returns a stand-in window
  around a document without a browsing context, as a frame made by a sandboxed page has an
  opaque origin of its own and cannot be written to, and the stand-in sends one page per sheet
  with the stylesheet's border and shadow rule written into the sheet. Preview and Print both
  print. The fixture's `printedPages` and `printedPageSizes()` check it.
- `useLoadingSpinner(isLoading)` shows the note as loading with the spinner of every note type,
  not one of the plugin. `NoteFrame` publishes `typeWidgetLoading: { noteId, isLoading }` on the
  note context, which `NoteDetailLoadingOverlay` reads next to `contentLoad` (its delay, stall
  message and retry), from its mount until the frame posts `rendered` and for as long as the
  plugin asks. `rendered` is sent by an effect of `NoteTypeBoundary`, which runs after the effects
  of the components of the plugin, so a `loading` asked for in the first render comes first.
  Without it, a cold open showed the overlay for the content, a blank note while the frame
  started, and the overlay again. Do not re-assert `contentLoad` instead: the overlay starts to
  hide each time `useNoteBlob()` reports `loaded`. The frame is hidden with `visibility: hidden`
  (`.plugin-note-frame.loading`), so it keeps its layout and loads. The frame counts the
  components that ask; a hidden widget, a failure or an unmount ends the loading. The draw.io
  sample calls it until the editor posts its first `load` event, which also hides the splash of
  draw.io, and passes no `spin=1`.
- Every export is plugin API. Removing or changing one breaks installed plugins and needs a new
  `PLUGIN_API_VERSION`.
- `SvgSplitEditor` is the editor of Mermaid notes. It brings its toolbar buttons with it (see
  "Toolbar actions"). Export as SVG or PNG and copy image are still gated on the note type in
  `NoteActions.tsx` and are not offered for a plugin note.
- **The picture is the note's preview.** `SvgSplitEditor` saves it as the attachment
  `NOTE_TYPE_IMAGE_ATTACHMENTS.plugin` (`plugin-export.svg`), the table that the image routes,
  export, import and shared pages read. `GET /api/images/<noteId>` and its share twin serve it,
  and `getRenderedContent()` shows it wherever a note is previewed (note lists, tooltips,
  included notes). A plugin note without it, as a note type that does not use the editor has
  none, answers 404 and shows its icon. Plugin notes are not in `PREVIEWED_TYPES`, which is
  read synchronously, so an embed box of one starts compact.
- **A shared plugin note is that picture**, in the pan and zoom viewer of images and mind maps
  (`getContent()` in `share/content_renderer.ts`, `SHARE_HOSTED_NOTE_TYPES`, `SHARE_NOTE_VIEWS`
  in the share theme). A plugin note without the attachment says it cannot be displayed. The
  plugin does not run on a shared page: nothing serves its script to a visitor, and
  `SvgSplitEditor` has no mode without an editing session. Running it there also means plugin
  code in every visitor's browser on the share's origin.
- **A picture drawn in `currentColor` is black wherever it is shown as an image**, since an
  image has no surrounding text color. `followsColorScheme` on `SvgSplitEditor` (the host one
  and the plugin one) adds a style to the picture that sets the color from the color scheme;
  `themeCurrentColor()` writes it with `svg:root`, which matches only in an SVG document, so the
  preview pane is unaffected. It is opt-in: Mermaid bakes its theme in at draw time and uses
  `currentColor` for some strokes, so turning it on there needs its previews checked in both
  themes. Canvas (`followColorScheme()` in `canvas/persistence.ts`) and handwriting
  (`ink_thumbnail.ts`) use the same mechanism with a filter instead, as they have fixed colors.

## Sandboxed plugins

Every plugin runs in a frame without an origin. The draw.io sample is the reference for a note
type that draws the whole note, and the music sheet for a split editor.

- **Two frames, one of them inert.** `PluginFrame` renders `<iframe sandbox="allow-scripts"
  srcdoc>`. That document runs nothing: it holds a `Content-Security-Policy`
  and a second `srcdoc` frame, which inherits the policy and runs the plugin. The outer frame
  exists because only the policy of a parent stops a frame from loading another page in its own
  place, with the note in the address. Measured from the plugin frame: no storage, no cookie, no
  access to the page, and `fetch`, an image, a frame and a navigation of itself or of the top are
  all refused.
- **The policy** is `default-src 'none'`, inline and `blob:` scripts, inline styles, `blob:` and
  `data:` images, and `frame-src`, `connect-src` and `media-src` limited to the resource URLs of
  the plugin, so its own files are all that it can frame, read or play. A request to those URLs
  reaches only the server of Trilium, which serves a file or a 404. The `network` permission adds
  `https:` to those directives, to `img-src` and as `font-src` (see "Permissions").
- **The plugin bundle reads its runtime from a global.** The frame sets `__triliumPluginRuntime`
  to its implementation, then imports the script from a `blob:` URL made of the text that the
  page sent (`loadPluginScript()`). Nothing in the page imports a script of a plugin, and
  `canDisplayPluginNote()` answers the routing from the manifests.
- **The page keeps the note.** `PluginFrame` calls the host hooks of `plugin_host.tsx` (`useNoteContent()`,
  `useNotePreview()`, `useResource()`) and sends their values as `state` messages; the frame
  never asks for a note by ID. Saving stays in the page: the spaced update asks the frame for
  `getContent()` by message and gives up after 30 seconds, saving nothing.
- **The protocol is internal.** `HostMessage`, `FrameMessage` and `FrameState` are declared in
  `plugin_frame.tsx` and can change freely, since both ends ship with Trilium. The plugin API is
  still the exports of `plugin_ui.ts`.
- **The runtime is written into the frame as text.** A frame without an origin cannot load
  modules from the app, in particular in standalone and mobile, where no server sets CORS
  headers. The `plugin-frame` Vite plugin (client and standalone configs) builds
  `plugin_frame.tsx` with Preact into one script and exports it as a string. That file must
  import nothing of the app. A spec mocks `virtual:plugin-frame`.
- **What the frame gets in place of an address.** The saved picture needs the session, so the
  page fetches it and sends the `Blob`; `useNotePreview().url` is a `blob:` URL there. The theme
  is sent as the custom properties that the app's stylesheets declare, read at `body`
  (`readThemeVariables()`, without `--ck-*`), with the font. The frame cannot load a web font, so
  the page sends the files of the interface font with `themeFont` and the frame registers them
  from their bytes (`registerFontFaces()`); see `useThemeFont()`.
- **Host components are reimplemented, not shared.** `Button` and `ImageViewer` are plain
  elements in the frame (no zoom and pan yet).
- **A split editor keeps its frame off screen.** A note type whose manifest entry sets
  `"editor": "split"` gets the page's own `SvgSplitEditor` (`SplitEditorFrame` in
  `PluginFrame.tsx`), and its frame only draws: `.plugin-frame-stage` places it off screen with
  a size, as `display: none` would leave it without a layout to measure in. The manifest says
  so because the page lays the note out before the plugin loads. The source editor, the
  samples, the preview with its zoom, the error card and the saving are the page's. The
  frame's `SvgSplitEditor` renders nothing: it sends `placeholder`, `samples`,
  `followsColorScheme` and the `previewActions` as a `splitEditor` message, and answers each
  `draw` message with the markup of `renderSvg` as `drawn`. The music sheet sample runs this way.
  - Draws are sent once the frame is connected, in every display mode, so the saved picture
    follows the source in source mode too. The latest content waits for the connection.
  - A failure of the plugin shows in place of the editor (`Frame.failure`), as the frame is
    not seen.
  - The page colors the picture (`themeCurrentColor()`) in its `renderSvg`, not through the
    `followsColorScheme` prop: the code editor keeps the `onContentChanged` that it was first
    given, which is from before the frame's options arrived.
  - The frame of the note does not color the source: that is the `highlight` script, in a
    frame of its own.
  - `previewActions` are drawn by the page, before the zoom buttons, as `OverlayControlButton`s: the
    frame sends `icon`, `title`, `active` and `disabled` with the `splitEditor` message, and the
    page builds each button from those four alone (an icon must match `PLUGIN_ICON_PATTERN`).
    A click goes back as `previewAction` with the title, and the frame calls the `onClick` of
    the action that has it.
  - **A frame can start sound without a click in it.** The click on a button of the plugin
    happens in the page, so the frame gets no user activation from it. Both frames carry
    `allow="autoplay"` (`FRAME_ALLOW`), which lets the frame start audio once the user has
    clicked anywhere in the page. Without it the play button of the music sheet stays on
    "loading" (run red that way). A highlighter frame is not given it.
  - **The music sheet ships its sounds** as the bundled resource `soundfont`: the 88 piano
    notes of FluidR3_GM (CC BY 3.0, 1.9 MiB), built by its `vendor/build.ts` from a pinned
    commit of the soundfont that abcjs would download, into an archive whose SHA-256
    `vendor/soundfont.json` records. It passes `useResource("soundfont").url` as the
    `soundFontUrl` of abcjs, and the play button is disabled where the resource is not
    `installed` (standalone, mobile). A tune that names another instrument stays silent.
- **A resource is served as a sandboxed page too.** `GET /api/plugins/:pluginId/resources/:resourceId/:key/:root/<path>`
  sends `Content-Security-Policy: sandbox …` with the files of the resource as the only source
  (plus `https:` for all but scripts and styles, for a plugin with `network`),
  drops `X-Frame-Options`, and allows cross-origin use, since every request of a page without
  an origin is cross-origin. The route checks no session, which such a frame does not send:
  `key` is an HMAC of the session secret over the plugin, the resource, its SHA-256 and the
  root (`getPluginResourceKey()`), which `GET /api/plugins/:pluginId/resources/:resourceId?root=`
  gives to a logged-in client.
- **`root` is the address of the app as the client sees it** (`getAppRoot()` in `plugin_host.tsx`),
  in base64url in the URL. A policy source with a path needs the host, and behind a proxy the
  server knows neither the host nor the path prefix that the browser uses, so the client says.
  The key covers it because the plugin builds the URL of the page that it frames: with a root
  of its choice, the policy of that page would name a server of its choice. Do not go back to
  `'self'`, which is the whole server, or to the `Host` header, which a proxy can rewrite. A frame inside a sandboxed frame inherits the sandbox, so the plugin
  cannot loosen it. Post to such a frame with the target `"*"`: an origin never matches.
- **A plugin that fails** posts `failed`, and the page shows the message in place of the frame
  for that note. A frame that fires `load` twice went elsewhere and is removed.
- **Not done**: anything to run for a plugin without note types, approval of a plugin that
  arrives by sync, and any check on a browser other than Chromium, on the desktop app or in
  standalone.

## Scripts of a note type

A note type can name scripts beyond the entry script, each for one thing that it does. Each is
built into a file of its own, loaded only where it is needed, and run in a frame that is given
only what that thing needs: `highlight`, and `print` (see "Printing"). The view is meant to
follow, after which `index.js` has no role left for a note type.

- **The manifest names the source file**: `"highlight": "src/highlight.ts"` on a note type, a
  relative path with no segment that starts with a dot. `getPluginScriptFile()` gives its name
  in the package, the same path ending in `.js`, so the manifest is the same before and after
  the build. A name that would be `index.js` is refused. `getPluginScriptSources()` lists them.
- **Build**: `bundle.ts` gives esbuild one entry point per script, with an `outdir` that nothing
  is written to, and zips each output under its path. Nothing is shared between scripts
  (no `splitting`): each is loaded alone, as text. The entry points are read when the build
  starts, so a watching build fails with a message when the manifest then names a new script.
- **Install and list**: `installPlugin()` refuses a package that lacks a script of its manifest.
  `InstalledPlugin.scriptAttachmentIds` maps each name in the package to its attachment, and
  `loadPluginScript(plugin, file)` reads its text once.
- **`highlight`** exports a `SyntaxTokenizer` as its default: `{ startState?, token(stream,
  state) }` returning a style name (`SyntaxTokenStyle`) per token, the shape of CodeMirror's
  stream parser. It must not import `@triliumnext/plugin-sdk/ui`: the frame sets no runtime
  global for it, so the import fails. Types come from `@triliumnext/plugin-sdk`.
- **It runs in a frame of its own**, not in the one that displays the note. `getPluginHighlighter(mime)`
  creates one hidden frame per plugin and script (`iframe.plugin-highlighter-frame` in `body`,
  `sandbox="allow-scripts"`, the document of `buildFrameDocument()` with no resource), which
  serves every editor of the page and is kept. Its first message is
  `{ type: "init", script }`: no note, no theme, no resources, no options.
- **Each kind of frame has a script of its own.** The `plugin-frame` Vite plugin builds one per
  entry of `PLUGIN_FRAME_ENTRIES`: `virtual:plugin-frame` (22.7 KB minified, with Preact) and
  `virtual:plugin-highlight-frame` (1.9 KB) and `virtual:plugin-print-frame`. A new kind of
  script gets a source file and an entry there, not a branch in an existing one, so that what one kind needs (a zoom
  library for the view) is not loaded by the others.
- `usePluginHighlighting(editor, mime)` is what `SplitEditorFrame` calls. It sends the whole source on each change,
  `tokenize()` in `plugin_frame_tokens.ts` walks it with a token stream of its own, and the
  tokens of the latest request go to `CodeMirror.setTokenRanges()`
  (`packages/codemirror/src/token_ranges.ts`). That field maps its decorations through edits,
  so text keeps its colors until the next answer, and gives each style the class of the theme
  through the same name-to-tag pairs as `StreamLanguage`. A source over
  `MAX_HIGHLIGHTED_LENGTH` is not colored.
- A script that fails to load is logged once and the source stays plain. A tokenizer that
  never returns blocks its frame, and nothing times it out yet.
- Rejected: a `highlight` prop on `SvgSplitEditor` (it tied the colors to the frame that draws,
  which had to stay mounted while hidden, and loaded the whole plugin to color a source), a
  tokenizer run in the page (`CodeMirror.setStreamLanguage()`, removed), and a grammar as data (it runs the plugin's regular expressions in the page).

## Toolbar actions

The note toolbar (`NoteActionsCustom.tsx`) decides most buttons from the note type, which says
nothing about a plugin note. A widget that shows the note can publish its own instead:

- `usePublishedNoteActions(noteContext, id, actions)` (`hooks/note_context.ts`) stores `actions`
  under `id` in the `noteActions` context data, and `PublishedNoteActions` renders every
  publisher's entry in the toolbar. Memoize `actions`, and build them from `NoteAction`, which is
  a button on desktop and a menu row on mobile.
- `SplitEditor` is the first publisher: `SplitEditorActions` holds the display mode switcher
  and, unless the editor fixes its orientation (`forceOrientation`), the split orientation
  button. Mermaid, Markdown, icon pack and plugin notes all get them this way, with no type
  check. `withoutNoteActions` opts an editor out, as the SQL console does.
- Publish only while the widget is the visible one for the note the context shows
  (`isVisible`, `noteContext.noteId === note.noteId`): a type widget stays mounted, hidden,
  after the note's type changes.
- The buttons of a lazily loaded widget appear once it has mounted, later than the
  type-gated ones. Moving the other built-in actions onto this channel is a separate cleanup,
  to be done type by type.
- Plugins cannot publish actions of their own yet: the hook is not in the UI runtime.

## Printing

Printing belongs to the note type, not to a component it happens to use. The manifest declares
it and a script of its own implements it (see "Scripts of a note type"):

- A note type is printable, which enables the print and PDF entry of the note menu
  (`isPluginNoteTypePrintable()`, read by `NoteActions.tsx`), when its manifest entry names a
  `print` script or sets `"printable": true`. Both are known without running the plugin.
- **`"print": "src/print.ts"`** names a script whose default export is a `PluginNotePrinter`:
  `({ content, width }) => html`, sync or async. `printPluginNote()` in
  `plugins/plugin_print.ts` runs it for the print page in a frame of its own
  (`plugin_print_frame.ts`, `sandbox="allow-scripts"`, no resource, no `allow`). The frame is `width` CSS pixels wide (the `clientWidth` of the print container),
  off the page and not seen, so the script can measure in an element that it adds to the
  document. It is given the content and nothing else, and is removed once it answers, as a
  fixed element would print on every page. A throw, or no answer in `PRINT_TIMEOUT`, becomes
  the print error report.
- **The HTML goes into the print page, so `sanitizePrintedHtml()` is a security boundary.** The
  print page has Trilium's origin and the user's session. A DOMPurify instance of its own
  (HTML and SVG profiles) removes what runs; `FORBIDDEN_TAGS` removes `<style>`, forms, frames
  and media; and a hook keeps `href`, `xlink:href` and `src` only as `#id` or, on an image, a
  `data:` raster image, and drops any other attribute whose value could name an address in CSS
  (`url()` of anything but `#id`, `image-set()`, an escape). A relative address is refused
  too: it would be a request to Trilium with the session. DOMPurify also removes `<use>`.
  `<foreignObject>` stays, with `foreignobject` as an HTML integration point (DOMPurify's
  `HTML_INTEGRATION_POINTS`), so the HTML labels of draw.io print; what is inside it is
  sanitized as the rest.
  Loosen none of it without a case in `plugin_print.spec.ts`, which runs under jsdom, as
  DOMPurify does not work under happy-dom.
- What stays: text, tables, `class`, `data-*`, `style` attributes (so `break-inside: avoid`)
  and inline SVG. Content that runs over a page is several elements (abcjs: `oneSvgPerLine`
  with `responsive: "resize"`, and `break-inside: avoid` on each line; the sample returns the
  `innerHTML` of the element that abcjs drew into, not that element, which is an inline block).
- **With `printable` alone the saved picture is printed**, through `getRenderedContent()`, with
  no plugin code. That is one image, which a page break can cut.
- The print page loads no theme, so `currentColor` is black there.
- A plugin note inside a printed collection shows its saved picture, not what `print` draws.
- The scripts of a package share no code, so the music sheet carries abcjs twice (`index.js`
  and `src/print.js`, about 0.5 MB each).
- Rejected: the `print` export of the entry script, which drew into an element of the print
  page (plugin code in the page); pictures only (a list of
  SVG shown as images needs no sanitizer, but fits a note type of pictures and no other); and
  a first version that mounted the note type component on the print page.

## Resources

A resource is a zip archive of files that a plugin serves to itself, such as an editor it
embeds. It comes in one of two forms, which the plugin reads the same way:

- **Bundled** (`{ id, file }`, `PluginBundledResourceManifest`): the archive is in the plugin
  package. `file` is its path in the plugin directory and its name in the package (a relative
  path to a `.zip`, no segment starting with a dot). `trilium-plugin build` adds it, stored
  without compressing it again, and watches it in `dev`; `installPlugin()` keeps it as an
  attachment of the plugin note, so it syncs with the plugin. The server reads it through
  `getPluginFile()` in core into memory (`yauzl.fromBufferPromise`), and the key of its files is
  derived from the `version` that `getPluginFile()` gives (blob IDs) instead of a SHA-256. It is
  never registered with the resource manager and is `installed` once the attachment is there. The
  draw.io sample builds its archive reproducibly with `vendor/build.ts` and bundles it.
- **A file over `PLUGIN_FILE_PART_SIZE` (8 MiB) is stored in parts**, attachments titled
  `<file>.part<n>of<count>`, as the mobile app pulls no blob over
  `MOBILE_SYNC_MAX_BLOB_CONTENT_SIZE` (20 MiB) and gets an empty stub instead. The draw.io
  archive is four. `getPluginFile()` joins them, and its `version` is their blob IDs in order; it
  returns `null` while a part is missing or a sync stub, so a half-synced archive is never
  opened. The manifest and the plugin know nothing of it. Scripts are never split, as the client
  reads each as one attachment by ID: `installPlugin()` refuses a script over the part size.
- **Downloaded**: too large for the package, fetched by Trilium's resource manager
  (`apps/server/src/services/resources.ts`, the one that downloads the transcription models)
  when the user agrees to. The rest of this section is about this form unless it says otherwise.

- **Manifest**: a downloaded resource is `{ id, title, description, license, work, author,
  homepage, url, size, sha256 }` (`PluginDownloadedResourceManifest`), one zip archive at an
  `https:` URL. `isBundledResource()` tells the two forms apart. `license` must be
  an SPDX ID that `LICENSES` in `resources.ts` has a notice for; a resource with another one is
  logged and not offered.
- **Not synced, not in the database.** A resource is downloaded on each device into the data
  directory, verified against its SHA-256, and listed under Options with the other resources.
- **Registration**: `syncPluginResources()` (`apps/server/src/services/plugin_resources.ts`)
  registers the resources of the installed plugins as `plugin.<plugin-id>.<resource-id>`
  (`getPluginResourceId()`, with hyphens for underscores) and forgets the ones a plugin dropped.
  Nothing announces an install, so the resource routes call it first; it returns at once while
  the plugin notes are unchanged.
- **Serving**: `GET /api/plugins/:pluginId/resources/:resourceId/:key/:root/<path>` streams one
  file out of the archive, which is never unpacked (`findPluginResourceFile()`, yauzl, the
  archive kept open). `key` changes with the archive (its SHA-256, or the blobs of a bundled
  one), so the answer is cached for good (see
  "Sandboxed plugins" for what else it is). There is no directory index: ask for `index.html`
  by name.
- **Plugin side**: `useResource(id)` returns `{ status, url, size, download() }`. `status` is
  `checking`, `unsupported`, `missing` or `installed`; `url` is the root of the archive, on
  Trilium's origin; `download()` opens the host's download dialog (`requireResources()`).
- **Server and desktop only**, bundled resources included: the route and its key live in
  `apps/server`, so standalone and mobile report `unsupported` and a plugin needs a fallback
  there. Serving a bundled archive from core is the next step, and needs a key that core can make.
- The files run as sandboxed pages, without the origin of Trilium or the session of the user,
  like the plugin itself.
- `plugin_host.tsx` imports the dialog service on demand: it pulls in the keyboard shortcuts,
  which must not load with the UI runtime.
- A test run keeps resources in `.trilium-test-resources` of the plugin, across runs.
- The draw.io sample never loads the editor from another server: Trilium works offline, and a
  remote editor is contacted before the user agreed to anything and is a second, unpinned
  version. It bundles the editor, so it loads `<url>index.html` at once on the server and
  desktop; the button that calls `download()` only shows for a downloaded resource. It does not pass `stealth=1`: measured on v32.7.10, the
  editor served from the resource asks no other server for anything, at load or for shape
  search, Mermaid, PNG and PDF export, and stealth only hides menu entries, among them
  Insert > Template, which works from the local copy.
  The entries of the Help menu that lead to the website of draw.io are hidden through the
  configuration that the editor asks for with `configure=1`: `hideMenuItems` for the named
  actions, and a `css` rule for the search of the online help, which has no name.
  Where the status is `unsupported` it says that the note cannot be edited there.
- The dialog's main button is Download, or Verify when the archive is already in place and only
  its hash is checked, as after a copy by hand. `acceptResourceDownload()` of the test fixture
  clicks either.

## When a plugin loads

- `whenPluginsListed()` makes one request at startup, `GET /api/plugins`, and fills
  `pluginNoteTypeMappings` from the manifests. The note type menus and `FNote.getIcon()` read
  that list synchronously, so the tree (`note_tree.ts`) and the tabs (`app_startup.ts`) wait
  for it before their first render. A new consumer that renders note icons at startup must wait
  for it too, or it shows the default `bx-extension` icon until its next refresh.
- **A plugin note shows the icon of its manifest entry.** `FNote.getIcon()` passes it to
  `getNoteIcon()` as `pluginIcon`, which ranks it after an `#iconClass` label and the workspace
  icon. On the server, `BNote.getIcon()` and `SNote.getIcon()` pass the same icon, which
  `getPluginNoteTypeIcon()` in core `plugins.ts` reads from the manifests, so shared pages and
  exports show it too. A note whose plugin is not installed falls back to `bx-extension`.
- **Nothing of a plugin is read until one of its notes is displayed**, when `PluginFrame` reads
  its entry script for the frame. A plugin can therefore bundle a large library at no cost to
  startup. Each script is read once per page load.
- **A plugin without note types runs nothing.** The loader logs a warning for it, and
  `getPluginManifestWarnings()` says so in `lint`.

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
pnpm --filter @triliumnext/plugin-sdk example:dev            # hello-note-type
node packages/plugin-sdk/src/cli.ts <lint|build|dev> <plugin directory>
```

- `lint` validates the manifest. If the plugin has a `tsconfig.json`, it also typechecks with
  the plugin's own `typescript` dependency and fails when that is missing. The in-repo examples
  have no `tsconfig.json`; `pnpm typecheck` covers them through the SDK's.
- `build` writes `dist/<id>-<version>.triliumplugin`.
- `dev` starts a Trilium instance of its own, in-process from the server sources. It needs no ETAPI token and no login
  (`TRILIUM_GENERAL_NOAUTHENTICATION`). The first run creates an empty database in `.trilium-dev`
  inside the plugin directory. Each rebuild calls `installPlugin()` directly, then
  `ws.reloadFrontend()`. The port is `TRILIUM_PORT`, or else the first free port from 37843,
  which the CLI picks before it starts `dev.ts`.
- `lint` and `build` run under Node's type stripping alone. The server sources need tsx, so `dev`
  starts `dev.ts` in a child process with the tsx loader.
- A change to core or server code needs the dev instance restarted. Client code is served by
  Vite and needs only a page reload.

## End-to-end tests of a plugin

A plugin is tested in a real browser against a real Trilium, because what breaks is the seam
with the host (the bundle, the loader, the print page) and because a drawing library needs real
layout: abcjs calls `getBBox()`, which happy-dom does not implement. There is no mocked UI
runtime for component tests, on purpose: it would mock the part that changes.

```bash
pnpm test                      # in the plugin repository: trilium-plugin test
pnpm test . print --headed     # arguments after the directory go to Playwright
CHROME_BIN=$(which chromium) pnpm test   # NixOS, where Playwright's own browsers cannot run
```

- `trilium-plugin test` starts `dev.ts` with `TRILIUM_PLUGIN_TEST`: an empty database in
  `.trilium-test/<port>` on every run, the plugin built once as `build` makes it (minified, no watch),
  port `TRILIUM_PORT` or 37844. The CLI waits until `GET /api/plugins` lists the plugin, since
  the instance listens before it installs, and refuses to start when the port is in use, as the instance of another run would answer in
  its place (set `TRILIUM_PORT` to run two at once). It then runs Playwright on the specs in `e2e/` with
  `src/test/playwright.config.ts`, and stops the instance. The instance logs to
  `test-output/server.log`; the report and traces of failed specs are in `test-output/` too.
- A spec imports `test` and `expect` from `@triliumnext/plugin-sdk/test` and takes the
  `trilium` fixture (`Trilium` in `src/test/index.ts`). **The fixture owns Trilium's selectors**;
  a spec that needs a new part of the app gets a member there, not a selector of its own.
  - `createNote({ content, mime, title })` goes through ETAPI, which needs no token on an
    instance without authentication. `openNote()`, `treeNote()`, `noteIcon`.
  - Split editor: `source`, `preview` (the image), `previewPicture()` (its SVG markup, as a
    spec cannot look inside an image), `previewControls`, `typeSource()`, `sample(name)`,
    `previewAction(title)`, `savedPicture()` (polls the image route until the picture is saved).
  - `savedContent()` reads the content through ETAPI, for a spec of saving.
  - Sandbox: `pluginFrame` is the document that a sandboxed plugin draws in, and
    `probeSandbox()` tries from it what a plugin must not reach (storage, cookie, the page, and
    a request by `fetch`, image, frame, new window or navigation), returning `{ origin, reached }`.
    Every sandboxed plugin asserts `{ origin: "null", reached: [] }` in a spec of its own
    (`drawio/e2e/sandbox.spec.ts`). It is the only check of the isolation itself: a change to
    `FRAME_SANDBOX` or to the policy of `buildFrameDocument()` must be run against it. Playwright
    reports a request that the policy refused, with the failure `csp`; the probe leaves those out.
    `highlighterFrame` is the document of the `highlight` script, to pass to `probeSandbox()`.
  - `noteSplit` is the pane of the open note, with the class `full-content-width` for a full-width note.
  - `addLabel()` gives a note a label through ETAPI; `readOnlyBadge` is the read-only or
    temporarily-editable badge by the title.
  - Printing: `openPrintMenuItem()`, `openPrintPage()` (sets the viewport to the printable
    width of the paper and waits for `window._noteReady`; throws on a print error), `printout`,
    `countPrintedPages()` (prints to PDF) and `countPagesWithoutCuts(blocks)`.
- **A page break is not in the DOM.** To check that nothing is cut, compare the pages of the
  PDF with `countPagesWithoutCuts()`, which packs the given blocks onto pages from their
  positions. A box that cannot break (the inline block of abcjs) moves whole to the next page
  and gives one page more.
- From one print page to the next only the URL fragment changes, which loads nothing and
  leaves the old `_noteReady`; `openPrintPage()` goes through `about:blank` for that reason.
- The specs share one instance and one set of open tabs, so they run in one worker. Each spec
  creates the notes it needs.
- The plugin's `tsconfig.json` includes `e2e`, so `lint` typechecks the specs.
- `../trilium-plugin-music-sheet/music-sheet/e2e` is the reference. Its playback spec checks that
  the tune reaches the playing state and that each sound came from Trilium, not that it is heard.
- The examples in `packages/plugin-sdk/examples` have no specs yet.

## A plugin in its own repository

`../trilium-plugin-music-sheet` is the reference: a pnpm workspace with one plugin per directory
(`music-sheet`, `drawio`), each run from its own directory. A plugin's `package.json` depends on the SDK through
`"@triliumnext/plugin-sdk": "link:../../Notes/packages/plugin-sdk"`, which provides the
`trilium-plugin` command, the API types and the schema path. Its `tsconfig.json` extends
`@triliumnext/plugin-sdk/tsconfig.plugin.json`, which sets up JSX, and it has `typescript` as a
dev dependency. `pnpm dev`, `pnpm build`, `pnpm lint` and `pnpm test` then work there. A library is added with `pnpm add` and an `import`; the build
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
- **A running `dev` keeps the SDK it started with.** It rebuilds on a change to the plugin's
  sources, not to `packages/plugin-sdk` or to core. A `dev` started before the UI runtime
  existed bundled real Preact into the plugin (190 KB instead of 3 KB). Restart `dev` after an
  SDK change before judging a bundle.
- **Check for the dev database before the server opens it.** Opening creates `document.db`, so a
  later existence check never sees a first run.
- **Forward signals to the dev child.** Without it, terminating the CLI left the server running
  and the next run failed on a busy port.
- **`_plugins` exists only after `checkHiddenSubtree()`.** A core spec that installs a plugin
  calls it in `beforeAll`.
- **A spec that installs or lists a plugin enables plugins first.** The spec setups start core
  without a config, so the flag is `false`: set `pluginsEnabled` on core's config (`config` from
  `./config.js` in core, `getConfig()` in a server spec, as the server's own `config` object is
  not the one core reads there) and put the old value back afterwards.
- **Do not kill dev servers by pattern.** `pkill -f` and `pgrep -f` match the shell that runs
  them, and the user often has a dev instance of their own running. Use a port of your own
  (`TRILIUM_PORT`) for a test run and let `timeout` end it.
- **The internal API needs a CSRF token**, so `curl` can read `GET /api/plugins` on a dev
  instance but cannot create a note there.

## Testing

| Layer | Spec | Run |
|---|---|---|
| Manifest and schema | `packages/commons/src/lib/plugin_manifest.spec.ts` | `pnpm --filter @triliumnext/commons test plugin_manifest --run` |
| Install, list, disable, remove | `packages/trilium-core/src/services/plugins.spec.ts` | `pnpm --filter server test plugins.spec` and `pnpm --filter standalone test plugins.spec` |
| Settings page and install dialog | `apps/client/src/widgets/type_widgets/options/plugins.spec.tsx` | `pnpm --filter client test options/plugins.spec` |
| Reading the manifest of a package | `apps/client/src/plugins/plugin_package.spec.ts` | `pnpm --filter client test plugins/plugin_package.spec` |
| Enabling plugins on the desktop | `apps/desktop/src/services/security_settings.spec.ts`, `options/security.spec.tsx` | `pnpm --filter desktop test security_settings`, `pnpm --filter client test options/security.spec` |
| ETAPI install | `apps/server/spec/etapi/install-plugin.spec.ts` | `pnpm --filter server test install-plugin` |
| Loader and mappings | `apps/client/src/plugins/plugins.spec.ts` | `pnpm --filter client test plugins/plugins.spec` |
| Host hooks, sandbox, printing | `apps/client/src/plugins/*.spec.ts(x)` | `pnpm --filter client test src/plugins/` |
| Print page | `apps/client/src/print.spec.tsx` | `pnpm --filter client test src/print.spec` |
| Type widget and frame bridge | `apps/client/src/widgets/type_widgets/Plugin.spec.tsx` | `pnpm --filter client test type_widgets/Plugin.spec` |
| Routing | `apps/client/src/widgets/NoteDetail.spec.ts` | `pnpm --filter client test widgets/NoteDetail.spec` |

No client spec runs a script of a plugin: happy-dom runs no frame, so the specs stand in for the
window of a frame and read what the page posts to it.
The CLI has no specs: run `lint`, `build` and a short `dev` on an example instead, then read
`GET /api/plugins` on the dev instance. What a plugin renders is covered by the plugin's own
end-to-end specs (see "End-to-end tests of a plugin"), which also exercise the client side of
the plugin system against a real instance.

## Not built yet

- **More of the host.** The UI runtime has `useNote()`, `useNoteContent()`, `useNotePreview()`,
  `useColorScheme()`, `useLanguage()`, `useThemeColors()`, `useThemeFont()`, `useResource()`, `useLoadingSpinner()`, `downloadFile()`, `printDocument()`, `ImageViewer` and `SvgSplitEditor` only. Form
  controls, dialogs and the other hooks of the script API are added as plugins need them.
- **Styles.** No convention for a plugin stylesheet. Add one (`style.css` in the package) when a
  plugin first needs it.
- **Enabling plugins by default.** Every plugin is sandboxed, but `pluginsEnabled` is still
  `false`: the sandbox is checked in Chromium only, and a plugin that arrives by sync runs
  without approval.
- **More permissions.** `downloads` and `network` exist. `network` opens every HTTPS host;
  limiting it to the hosts a manifest names would be the next step, applied the same way.
- **Resources in standalone and mobile.** Plugins can be enabled there, but the route that serves
  resource files is in `apps/server`, so `useResource()` reports `unsupported`: the draw.io
  editor cannot load and the music sheet has no sounds. Serving bundled archives from core (or the
  service worker) needs a key that core can make.
- **Approval of a plugin that arrives by sync.** The install dialog shows the manifest only to the
  user who installs; on every other synchronized device the plugin runs with its permissions
  without being shown. Approval belongs to the device (a local record of the approved ID and
  version), not to a label on the plugin note, which would sync. It is also what enabling plugins
  by default waits for.
- **Publishing the SDK.** It is private, runs as TypeScript and depends on the server sources for
  `dev`. A published SDK needs a bundling step, another way to get a server, and a stable path or
  URL for the schema.
- **User Guide and changelog.** `Advanced Usage/Plugins.md` covers enabling plugins (`config.ini`
  and the desktop's switch), managing them from _Options → Plugins_ and what the sandbox lets them
  reach, and must follow any change to those. Writing a plugin is
  not documented for users, and there is no changelog entry yet.

# Draw.io

A Trilium note type that edits diagrams with [draw.io](https://www.drawio.com/).

The note holds the diagram as draw.io XML (`application/vnd.jgraph.mxfile`), so search and the revisions of the note can read it. The editor fills the whole width of the note and saves every change on its own.

## Features

- **The full draw.io editor**, in its embed mode, with its shapes, templates and stencils.
- **Works offline.** The editor ships with the plugin and is never loaded from another server. A device downloads it once, with *Download the editor...*, the first time it opens a diagram.
- **A preview without the editor.** Each save also stores an SVG picture of the diagram. A device that does not have the editor, or cannot download it, shows that picture instead.
- **Follows Trilium.** The editor takes the colors and the interface font of Trilium (your own font too) and switches between light and dark with Trilium, without reloading, and starts in the language of Trilium until a language is picked in its own *Language* menu.
- **Settings that follow you.** What the editor keeps in its settings (such as the theme picked in *Extras > Theme* and the language) is saved as a synced option of the plugin, so it is the same on each device.
- **Exports from the editor.** *File > Export as* saves PNG, SVG and the other formats of draw.io to the device. The plugin hands each file to Trilium, which saves it, so the manifest asks for the `downloads` permission.
- **Printing and PDF**, from the menu of the note or from the print dialog of the editor (see [Printing](#printing)).
- **Read-only notes stay read-only.** The editor opens in view mode, and a change made anyway is undone and never saved.

## Printing

A diagram prints in two ways. Both end in the print preview of Trilium in the desktop app, where the diagram can also be saved as a PDF, and in the print dialog of the browser elsewhere:

| | *Print* in the menu of the note (and *Export as PDF* in the desktop app) | *File > Print...* in the editor |
| --- | --- | --- |
| What prints | The picture that the note saved with its last change: the page of the diagram that was shown then | The pages picked in the dialog of draw.io: the current one, a range or all of them |
| Layout | One picture, on the paper and with the margins picked when printing | One sheet per page, on the paper picked in the dialog of draw.io, with its options: *Page View*, *Crop*, *Fit to* a number of sheets, the border, the zoom, the grid and the shadows |
| Needs the editor | No: it also prints on a device that does not have the editor | Yes: the diagram must be open in it |

Use the menu of the note for a quick print of what the diagram looks like, and the print dialog of the editor for a diagram of several pages, or one to print on more than one sheet.

*Preview* in the dialog of draw.io prints as *Print* does, as the print dialog it ends in shows a preview of its own. Printed from the editor, fonts that a diagram loads from the web come out in a fallback font.

## Installing

Plugins are experimental. Trilium only installs and runs them when `pluginsEnabled=true` is set in the `[Security]` section of its `config.ini`.

Build the plugin (see below), then install `dist/drawio-<version>.triliumplugin` through ETAPI:

```sh
curl -X POST "http://localhost:8080/etapi/plugins" \
     -H "Authorization: <your ETAPI token>" \
     -H "Content-Type: application/octet-stream" \
     --data-binary @dist/drawio-0.0.1.triliumplugin
```

Installing a package with the same ID replaces the one installed.

## Moving from the trilium-drawio widget

The [trilium-drawio](https://github.com/SiriusXT/trilium-drawio) widget keeps each diagram as an SVG image note, with the diagram inside the SVG. [migration/convert-trilium-drawio.js](migration/convert-trilium-drawio.js) turns those notes into Draw.io notes:

- The note stays where it is, with its links, clones and attributes. Only its type changes, and the `.drawio.svg` that the widget adds to titles is dropped.
- The SVG becomes the preview of the note, so images of the diagram in text notes and on shared pages show the same picture as before.
- A revision of each note holds it as it was. Restoring that revision turns it back into an SVG image.

To run it:

1. Install the plugin. The widget can stay until the end: it only acts on SVG images, so it leaves the converted notes alone.
2. Allow backend scripts: set `backendScriptingEnabled=true` in the `[Security]` section of `config.ini` and restart Trilium. The desktop app has this in *Options > Security* instead. Turn it off again once the diagrams are converted.
3. Create a note of type *JS backend*, paste the script into it and run it. It lists the notes it would convert, without changing them.
4. Change `const DRY_RUN = true;` to `false` and run it again.

A protected note is converted only while the protected session is open, and the script lists those it skipped. A diagram that draw.io saved compressed stays compressed until it is next edited in the plugin, so search cannot read it until then.

## Development

The plugin is built with `@triliumnext/plugin-sdk`, which `package.json` links from a checkout of the [Trilium repository](https://github.com/TriliumNext/Trilium) at `../../Notes`. Install the dependencies from the root of this repository with `pnpm install`.

| Command | What it does |
| --- | --- |
| `pnpm vendor` | Builds `vendor/dist/drawio.zip`, the editor that the plugin ships. |
| `pnpm dev` | Starts a Trilium instance of its own, with no login, that holds the plugin and reinstalls it on every change. Its data is in `.trilium-dev`. |
| `pnpm build` | Writes `dist/drawio-<version>.triliumplugin`. |
| `pnpm lint` | Checks the manifest and the types. |
| `pnpm test` | Runs the Playwright specs in `e2e/` against a fresh Trilium instance. |

Each of them except `lint` builds the editor first.

### The editor

`vendor/build.ts` makes the editor from `draw.war`, the web application that draw.io publishes, at the version and SHA-256 recorded in `vendor/drawio.json`. The download is kept in `vendor/.cache`.

It keeps only what the embedded editor loads: it drops the Java server, the bundles and pages for other hosts, the unminified sources, the source maps and the service worker, and the translations of the languages that Trilium does not have. It adds to `js/PreConfig.js` the list of the languages kept and a stand-in for `localStorage`, which the sandboxed page of the editor does not have, and which passes each setting to the plugin.

The archive is reproducible, and its SHA-256 is checked on every build. To move to another release of draw.io, change `version`, `url` and `sha256` in `vendor/drawio.json`, then run:

```sh
node vendor/build.ts --update
```

which records the SHA-256 of the new archive. The build stops if the WAR has a file that no rule of `vendor/build.ts` covers, so that a new release cannot add one unnoticed.

## Licenses

The code of draw.io is under the Apache License 2.0, in [vendor/LICENSE.txt](vendor/LICENSE.txt). Some of the files of the editor are under other terms, in license files that the archive keeps next to them:

- **The icon sets and stencil libraries** (`shapes/`, `stencils/`, `img/`) may not be used in Atlassian products, or distributed for use with them, without written permission. Diagrams made with them are not restricted.
- **The diagram templates** (`templates/`) are under the Creative Commons Attribution 4.0 license.
- **The third-party libraries** that draw.io bundles are under their own licenses, such as libavoid, under the GNU LGPL 2.1.

The archive that the plugin ships holds all of these, the Apache License in `LICENSE.txt`, and a `TRILIUM-NOTICE.txt` that says the same and lists the changes made to the editor.

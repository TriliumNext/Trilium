# Music Sheet

A Trilium note type that displays sheet music written in [ABC notation](https://abcnotation.com/), drawn with [abcjs](https://www.abcjs.net/).

The note holds the ABC source as text (`text/vnd.abc`). It opens in a split view: the source on one side, the sheet on the other, drawn again as you type.

```abc
X: 1
T: Twinkle, Twinkle, Little Star
M: 4/4
L: 1/4
K: C
"C"C C G G|"F"A A "C"G2|"F"F F "C"E E|"G7"D D "C"C2|
w: Twin-kle, twin-kle, lit-tle star, how I won-der what you are.
```

## Features

- **A live preview** of the first tune of the note, which follows the light or dark theme of Trilium.
- **Syntax highlighting** of the source: information fields, comments, chord symbols, decorations, bar lines, pitches and durations.
- **Playback.** The *Play* button plays the tune on a piano and marks each note on the sheet as it sounds. The sounds ship with the plugin, so nothing is downloaded from another server, and playback works offline.
- **Printing.** The sheet is drawn again for the width of the paper, one line of music at a time, so a page never breaks in the middle of a line.
- **Samples.** An empty note offers a few tunes in the public domain to start from, each showing a part of the notation: repeats and ornaments, lyrics and chord symbols, ties and dynamics.
- **A picture of the sheet** is saved with the note, so it shows as a preview wherever Trilium shows one.

## Installing

Plugins are experimental. Trilium only installs and runs them when `pluginsEnabled=true` is set in the `[Security]` section of its `config.ini`.

Build the plugin (see below), then install `dist/music_sheet-<version>.triliumplugin` through ETAPI:

```sh
curl -X POST "http://localhost:8080/etapi/plugins" \
     -H "Authorization: <your ETAPI token>" \
     -H "Content-Type: application/octet-stream" \
     --data-binary @dist/music_sheet-0.0.1.triliumplugin
```

Installing a package with the same ID replaces the one installed.

## Development

The plugin is built with `@triliumnext/plugin-sdk`, which `package.json` links from a checkout of the [Trilium repository](https://github.com/TriliumNext/Trilium) at `../../Notes`. Install the dependencies from the root of this repository with `pnpm install`.

| Command | What it does |
| --- | --- |
| `pnpm vendor` | Builds `vendor/dist/soundfont.zip`, the sounds that the plugin ships. |
| `pnpm dev` | Starts a Trilium instance of its own, with no login, that holds the plugin and reinstalls it on every change. Its data is in `.trilium-dev`. |
| `pnpm build` | Writes `dist/music_sheet-<version>.triliumplugin`. |
| `pnpm lint` | Checks the manifest and the types. |
| `pnpm test` | Runs the Playwright specs in `e2e/` against a fresh Trilium instance. |

Each of them except `lint` builds the sounds first.

### Source

| File | What it does |
| --- | --- |
| [src/index.tsx](src/index.tsx) | The note type: the split editor, the preview and the *Play* button. |
| [src/playback.ts](src/playback.ts) | Plays a tune with the synthesizer of abcjs and reports the notes that sound. |
| [src/highlight.ts](src/highlight.ts) | The syntax highlighting of ABC notation. |
| [src/print.ts](src/print.ts) | Draws the sheet for paper. |
| [src/samples.ts](src/samples.ts) | The tunes offered under an empty note. |

### The sounds

`vendor/build.ts` builds an archive of one MP3 per key of the piano, A0 to C8, from the FluidR3_GM soundfont as pre-rendered for MIDI.js in [midi-js-soundfonts](https://github.com/paulrosen/midi-js-soundfonts), the soundfont that abcjs downloads by default. The commit and the instruments are recorded in `vendor/soundfont.json`, and the downloads are kept in `vendor/.cache`.

The archive is reproducible, and its SHA-256 is checked on every build. To change the commit or add an instrument, edit `vendor/soundfont.json`, then run:

```sh
node vendor/build.ts --update
```

which records the SHA-256 of the new archive. The plugin only plays the piano for now: a tune that asks for another instrument through `%%MIDI program` will not find its sounds.

## Licenses

abcjs is under the MIT license. The sounds are generated from FluidR3_GM.sf2, by Frank Wen, under the [Creative Commons Attribution 3.0](https://creativecommons.org/licenses/by/3.0/us/) license; the archive that the plugin ships holds a `TRILIUM-NOTICE.txt` that says so.

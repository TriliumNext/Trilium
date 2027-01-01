# Other note types
Web views, render notes and note maps are notes without any content: their data is in their [attributes](../Attributes.md). Plugins, icon packs, fonts and themes are notes that extend Trilium itself.

## Web views

A web view shows a page of the web inside Trilium. Its `type` is `webView`, and its `mime` and its content are empty. The address is in the label `webViewSrc`, for example `https://example.org/`:

*   The value is a complete address that starts with `http://` or `https://`. With any other value, Trilium shows a form in which the user can enter an address. A [shared page](../Built-in%20notes.md?bookmark=shared-notes) also accepts a path on the same site, which starts with a single `/`.
*   `#disabled:webViewSrc` is an address that Trilium doesn't open until the user agrees, for example after an import: see [Disabled attributes](../Attributes.md?bookmark=disabled-attributes). When a note has both labels, Trilium doesn't open the page either, but a shared page still shows the address of `#webViewSrc`. To turn an address off, rename the label, and don't keep the old one.
*   Nothing of the web page is stored. To preserve the page, a program has to download it from the address.
*   A web view that an AI assistant created can have its address, or HTML, in the content, and no label. Trilium then shows the form. A reader takes the address from the content.

## Render notes

A render note shows what another note produces: HTML, or the output of a script. Its `type` is `render`, and its `mime` and its content are empty. The relation `~renderNote` points to the other note. This is an example from Trilium's demo document:

| Note | `type` | `mime` | Data |
| --- | --- | --- | --- |
| `74tS0zk1lhki`, _Most edited notes_ | `render` | Empty | `~renderNote=qUIfWg2kmDCg` |
| `qUIfWg2kmDCg`, _template_ | `code` | `text/html` | An empty HTML table with a heading |
| `lx8gUZZf1ZLz`, _js_, a child of _template_ | `code` | `application/javascript;env=frontend` | A script that fills the table |

The target can be anywhere in the tree. It is one of these notes:

| Target | What the render note shows |
| --- | --- |
| A note of the type `code` or `file` with `text/html` | The HTML of its child notes with `text/html`, then its own HTML. The [child notes](Code%20notes.md?bookmark=child-notes-as-modules) with frontend scripts run together with it. |
| A note of the type `code` or `file` with a [frontend script](Code%20notes.md?bookmark=mime-types-of-scripts) in JavaScript | What the script draws in the render note |
| A code note with `text/jsx` | The component in its `export default` |

*   A render note can have several `~renderNote` relations. Trilium shows the targets one below the other. The relation with the earliest `utcDateModified` comes first, and the `position` has no influence.
*   Without a `~renderNote`, the note is empty. With a `~disabled:renderNote`, Trilium runs nothing, even when there is a `~renderNote` too. It shows a button with which the user can turn the relation on.
*   The output isn't stored. A reader can show the source of the target, but it can't produce the output without running the code, which often needs a running Trilium.
*   The code has access to all notes. A program that copies a render note from an untrusted source writes the relation as [`~disabled:renderNote`](../Attributes.md?bookmark=disabled-attributes).

## Note maps

A note map draws notes and the connections between them as a graph. Its `type` is `noteMap`, and its `mime` and its content are empty. Trilium computes the map each time, so the positions of the notes on it aren't stored. What the map shows depends on labels, for example `#mapRootNoteId=AB0HxONkHZCK` and `#mapType=tree`:

| Label | Value | Without the label |
| --- | --- | --- |
| `mapRootNoteId` | The ID of the note at which the map starts, or `hoisted` for the note that the user has [hoisted](../Attribute%20reference.md?bookmark=opening-a-note). When this note doesn't exist, Trilium draws no map. | The parent of the note map. When there are several, it is the one through which the user opened the map. |
| `mapType` | `link`: the relations between all the notes below the root. `rootLinks`: the notes that a relation connects with the root, directly or through other notes. `tree`: the notes below the root with their branches. | `link`. Any other value means `link` too. |
| `mapDepth` | Only for `rootLinks`: how many relations away from the root a note can be, from `1` to `5` | `2`. Any other number, or text, means `2` too. Trilium reads only the digits at the start of the value, so `3.7` means `3`. |
| `mapIncludeRelation` | The name of a relation. The map shows only the relations that such a label names. | All relations |
| `mapExcludeRelation` | The name of a relation that the map leaves out | None |
| `mapShowAllNotes` | A [flag](../Attributes.md?bookmark=values): Trilium draws a map with more than 4,000 notes without asking. | It asks the user first. |

*   `mapIncludeRelation` and `mapExcludeRelation` have one name each. For several relations, add several labels. A value such as `author,editor` is a name with a comma, which no relation has.
*   The relations `template`, `inherit` and `relationMapLink` are never on a map.
*   When the root is a [saved search](Saved%20searches.md), a map of the type `link` shows its results.
*   The flag `#excludeFromNoteMap` keeps a note out of the maps, unless a map starts at it. A map of the type `link` or `tree` that starts at a note with this flag also shows all other notes with the flag.
*   Maps of the types `link` and `tree` leave out archived notes with everything below them, unless the map starts at an archived note. They also leave out all notes that are only under `_hidden`, unless the map starts there.
*   Maps of the types `link` and `rootLinks` don't draw an `~imageLink` from a note to one of its own children. A map of the type `tree` leaves out an image note without children when the only `~imageLink` to it comes from its parent.
*   A map of the type `rootLinks` doesn't follow the relations `image` and `ancestor`.

The built-in note `_globalNoteMap` is the map of all notes that Trilium offers in its launch bar. It has the label `#mapRootNoteId=hoisted`.

## Plugins

A plugin adds a type of notes to Trilium. The database has two kinds of notes for it: the installed plugin itself, and the notes that the user creates with it.

### Installed plugins

| Part | Value |
| --- | --- |
| `noteId` | `_plugin_` and the ID of the plugin, for example `_plugin_svg_demo` |
| Parent | The [built-in note](../Built-in%20notes.md?bookmark=the-notes) `_plugins` |
| `type`, `mime` | `code`, `application/json` |
| `title` | The name of the plugin |
| Content | The _manifest_, a JSON object that describes the plugin |
| Attachments | All other files of the plugin |

This is a complete manifest. Trilium writes it with an indentation of four spaces:

```json
{
    "id": "svg_demo",
    "name": "SVG demo",
    "version": "1.0.0",
    "apiVersion": 1,
    "noteTypes": [
        {
            "mime": "application/x-svg-demo",
            "title": "SVG demo",
            "icon": "bx-shape-circle",
            "editor": "split"
        }
    ]
}
```

The table marks the fields that are required. All others are optional, and an unknown field has no effect:

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | String | Required. 3 to 64 lowercase letters, digits and `_`, starting with a letter |
| `name`, `version` | String | Required, not empty |
| `apiVersion` | Number | Required, always `1` |
| `noteTypes` | Array | The types of notes that the plugin shows |
| `noteTypes[].mime` | String | Required. The MIME type of the notes, in lowercase. Each type of a plugin has a different one. |
| `noteTypes[].title` | String | Required. The name that the user sees |
| `noteTypes[].icon` | String | The name of an icon of the built-in [pack](#icon-packs) `bx`, such as `bx-shape-circle`, without the prefix `bx` and the space before it |
| `noteTypes[].extensions` | Array of strings | The extensions of files with this format, in lowercase and without the dot. A download gets the first one. |
| `noteTypes[].printable`, `noteTypes[].readOnly`, `noteTypes[].fullWidth` | Boolean | Whether the user can print a note, whether Trilium applies the label `readOnly` to it, and whether it uses the full width of the window |
| `noteTypes[].editor` | String | `split`: Trilium shows the text of the note beside the picture that the plugin draws of it. |
| `noteTypes[].highlight`, `noteTypes[].print` | String | The paths of two more scripts, which color the text and print the note, for example `src/highlight.ts`. They end with `.js`, `.jsx`, `.ts` or `.tsx`. |
| `resources` | Array | ZIP files with data that the plugin needs, as described after the table |
| `permissions` | Array of strings | `downloads`, when the plugin can give files to the user |

*   **Resources.** Each entry has an `id` of its own, with 1 to 64 lowercase letters, digits and `_`, starting with a letter. When it also has a `file`, the ZIP file is an attachment, and `file` is its path. Otherwise, Trilium downloads the file, which is then not in the database. An entry without a `file` needs all of these fields: `title`, `description`, `license`, `work`, `author`, `url`, `homepage`, `size` and `sha256`. `work`, `author` and `homepage` name the work in the ZIP file, its author and its page on the web. The addresses in `url` and `homepage` start with `https://` and have a `/` after the host. The `size` is an integer, the number of bytes, and the `sha256` is 64 lowercase hexadecimal digits.
*   **Paths.** The paths in `highlight`, `print` and `file` consist of letters, digits, `_`, `-`, `.` and `/`. No part of a path starts with a dot. When their extension is replaced by `.js`, the paths in `highlight` and `print` of one note type must still be different, and neither of them can be `index.js`, which is the program of the plugin. The path in `file` ends with `.zip`.
*   **Values.** One wrong value makes the whole plugin invalid. A MIME type has lowercase letters, digits, `.`, `+` and `-`, with one `/` and without parameters. Both of its parts start with a letter or a digit. `extensions` has at least one entry, and each entry has only lowercase letters and digits. No entry of `extensions` or `permissions` occurs twice, and `downloads` is the only permission. A resource has either a `file` or a `url`, not both. Leave out a field without a value instead of writing `null`.

The files of the plugin are attachments with the role `file`:

*   The `title` is the path of the file inside the plugin, such as `assets/data.zip`.
*   `index.js` is the program of the plugin, and it is required. A script that the manifest names has the extension `.js` here, so `src/highlight.ts` is the attachment `src/highlight.js`. The `mime` of all scripts is `text/javascript`.
*   Other files have their own MIME type, or `application/octet-stream`.
*   A file with more than 8,388,608 bytes is split into parts of this size. The parts have the MIME type `application/octet-stream` and the titles `<path>.part1of3`, `<path>.part2of3` and so on. To get the file, join them in this order. Scripts are never split.

These rules apply to an installed plugin:

*   Trilium ignores a plugin without an `index.js`, and one with a missing or wrong field in its manifest. It shows no message, and changes nothing.
*   Plugins run only when the user allows it in the [configuration of the installation](../Database%20file.md?bookmark=the-data-directory), which isn't in the database. The notes synchronize in any case.
*   The settings that a plugin stores are [options](../Option%20reference.md?bookmark=options-of-plugins) with names such as `plugin:svg_demo:synced:<key>` and `plugin:svg_demo:local:<key>`.
*   To add a plugin, a writer adds the note, its branch `_plugins__plugin_<id>`, and an attachment for each file.

### Notes of plugins

A note of a plugin has the type `plugin`. Its `mime` is one of the MIME types in the manifest, such as `application/x-svg-demo`, and nothing else connects it with the plugin. Its content is always text, in a format that only the plugin defines.

*   When the format is unknown, a reader keeps the content as text. Some plugins also store a [picture of the note](../Note%20types.md?bookmark=pictures-of-notes) with the title `plugin-export.svg`.
*   When no installed plugin has this MIME type, Trilium shows a message instead of the note, and changes nothing.
*   To preserve such notes, keep the plugin as well: its scripts are the only description of the format.

## Icon packs

An icon pack adds icons that the user can give to notes. It is a note with a list of the icons, and it has the font with the pictures as an attachment:

| Part | Value |
| --- | --- |
| `type`, `mime` | `code` or `file`, `application/json` |
| `title` | The name of the pack |
| Label `iconPack` | The prefix of the pack, for example `ic` |
| Content | The list of the icons |
| Attachment | The font, with the role `file` and the MIME type `font/woff2`, `font/woff` or `font/ttf` |

This is the content of a pack with two icons:

```json
{
    "metrics": {"ascent": 0.8, "descent": 0.2},
    "icons": {
        "ic-letter-a": {"glyph": "A", "terms": ["letter a", "first"]},
        "ic-letter-b": {"glyph": "\\0042", "terms": ["letter b"]}
    }
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `icons` | Object | Required. One field for each icon, whose name is the name of the icon |
| `icons.<name>.glyph` | String | Required. The character of the font that has the picture. It is the character itself, or a `\` with the code of the character in 1 to 6 hexadecimal digits. In JSON, the `\` is written as `\\`. |
| `icons.<name>.terms` | Array of strings | The words with which the user finds the icon. The first one is shown as its name. If the field is missing, the user can't choose the icon, but Trilium still shows it on a note that has it. |
| `metrics.ascent`, `metrics.descent` | Number | Optional. The height of the font above and below the baseline, as fractions of the font size, from 0 to 2. Trilium uses them to center the icons, and ignores them when one of the two is missing or invalid. |

> [!WARNING]
> The content must be an object with the object `icons`, and every icon must be an object too. With other valid JSON, such as `{}`, the interface of Trilium doesn't start anymore. A mistake in the JSON syntax only turns off the pack.

*   The prefix and the names of the icons consist of the letters `a` to `z` and `A` to `Z`, digits, `_`, `-` and characters above U+007F. They must not start with a digit, or with `-` and a digit. When a name breaks one of these rules, the icon has no picture. When the prefix does, no icon of the pack has one.
*   Each pack needs a prefix of its own. `bx`, `cke` and `tn-brand` belong to Trilium. When two packs have the same prefix, only one of them works.
*   A pack without a font of these three MIME types has no effect, and neither has a pack that is protected, archived or only under `_hidden`. When there are several fonts, Trilium prefers `font/woff2`, then `font/woff`.
*   A note gets an icon through the label [`iconClass`](../Attribute%20reference.md?bookmark=state-and-look-of-a-note), whose value is the prefix, a space and the name, such as `ic ic-letter-a`. In the content of text notes, an [icon](Text%20notes.md?bookmark=icons) has the prefix and the name as its two classes.
*   To draw an icon, a reader finds the pack with this prefix, takes the character from `glyph`, and shows it in the font of the attachment.

The icons that come with Trilium aren't in the database. The section [Icons](Text%20notes.md?bookmark=icons) says where they come from.

## Fonts and themes

The user can add fonts and styles for the interface. They are ordinary notes, which a label marks:

| Note | `type` and `mime` | Label |
| --- | --- | --- |
| A font | `file`, for example `font/woff2` | `#customFont` with any value |
| A theme | `code`, `text/css` | `#appTheme` with the ID of the theme, for example `#appTheme=sepia` |
| A style sheet that is always active | `code`, `text/css` | `#appCss` with any value |

**Fonts.** The content is the font file. The user sees the title of the note as the name of the font. The [options](../Option%20reference.md?bookmark=look) `mainFontFamily`, `treeFontFamily`, `detailFontFamily` and `monospaceFontFamily` refer to it as `customFont:<noteId>`, for example `customFont:thNmdbNN2NsH`. They count only when the option `overrideThemeFonts` is `true`.

**Themes.** The content is a style sheet for the interface, such as this one:

```css
:root { --main-background-color: #f4ecd8; }
```

*   The option `theme` has the ID of the active theme, which is the value of `#appTheme`. The user sees the title of the note instead.
*   The label must belong to the note itself. Its value must not be empty, and must not be the ID of a built-in theme: `next`, `next-light`, `next-dark`, `auto`, `light`, `dark` or `eink`.
*   `#appThemeBase` names the built-in theme that the style sheet changes: `next`, `next-light` or `next-dark`. Without this label, it is `light`. The style sheet of `next`, `next-light` and `next-dark` comes after the style sheet of the note. A rule for `:root` then has no effect on a variable that the built-in theme sets too, so use a stronger selector, such as `:root:root`.
*   The MIME type must be `text/css`, because browsers don't accept a style sheet with another one.
*   The settings don't offer a theme or a font with the label `archived`, or one that is only under `_hidden`. When it is already chosen, it stays active.
*   The User Guide describes [how to write a theme](https://docs.triliumnotes.org/user-guide/theme-development/creating-custom-theme).

The options for the fonts and the theme belong to [one device](../Options.md?bookmark=synchronized-options), but the notes synchronize.

## Types of the interface

Three types describe parts of the interface. Trilium creates most of these notes itself:

*   **`launcher`** is a button or another element of the [launch bar](../Built-in%20notes.md?bookmark=the-launch-bar). The user can also add launchers. The content is empty, except for a launcher with the flag `#scriptInLauncherContent`, whose content is a script.
*   **`doc`** is a page whose text is a part of Trilium. The label `docName` selects the text, which isn't in the database.
*   **`contentWidget`** is a page of the interface, such as a page of the settings. The ID of the note selects it.

A reader can leave out notes of the types `doc` and `contentWidget`. Some of them have settings in their attributes, for example the [states of tasks](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=task-states). [Built-in notes](../Built-in%20notes.md?bookmark=user-data-in-built-in-notes) lists everything in these notes that belongs to the user.

A writer adds no notes of its own with the types `doc` and `contentWidget`. The only notes of these types that it writes are the built-in notes that a [new database](../Built-in%20notes.md?bookmark=in-a-new-database) needs. For `launcher` notes, see [Launchers](../Built-in%20notes.md?bookmark=launchers).

## Older forms

| Form | What a reader does |
| --- | --- |
| A note of the type `render` with the MIME type `text/html` | It ignores the MIME type. The content is usually empty. A note from before v0.20.1 without a `~renderNote` can have its HTML in the content, which Trilium doesn't show anymore. |
| `web-view` or `note-map` in the column `type` of a revision | It reads them as [`webView` and `noteMap`](../Note%20types.md?bookmark=older-forms). |
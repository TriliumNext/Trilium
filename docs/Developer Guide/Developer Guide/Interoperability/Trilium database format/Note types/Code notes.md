# Code notes
A code note is plain text in a programming language or in another text format. Its `type` is `code`, and its `mime` names the language.

This is the note _Split the trip costs_ of Trilium's demo document. Its MIME type is `text/x-python`:

```python
# Who owes what after the trip
costs = {
    "Flights": 640.00,
    "Car rental": 310.50,
    "Hotel": 482.00,
    "Museum": 54.00,
    "Dinner": 96.40,
}
people = ["Ana", "Ben", "Eve"]


def split(cost, n):
    """Each person's share."""
    return round(cost / n, 2)


total = sum(costs.values())
count = len(people)
share = split(total, count)

for name in people:
    print(f"{name}: {share}")
```

*   The content is the text as the user typed it. It has no wrapper, no header and no metadata, and it can be empty.
*   It is always [text](../Content%20storage.md?bookmark=text-and-binary-content) in UTF-8, whatever the MIME type is. A writer leaves out the byte order mark.
*   Lines end with a line feed, U+000A. A reader must also accept U+000D, alone or before U+000A, because imported text keeps its line endings. The first edit in Trilium replaces all of them with U+000A.
*   Syntax highlighting isn't stored, and neither is a file name. After an import, the title of the note is often the file name, such as `script.js`.
*   Trilium [derives relations](Links%20and%20embeds.md?bookmark=how-the-links-are-found) from the links in [Markdown notes](#markdown-notes) and in [handwriting notes](Handwriting.md), which are code notes too. In all other code notes, an ID or an address is ordinary text.

## MIME types

The MIME type selects the syntax highlighting. Some values also make the note [something other than source code](../Note%20types.md?bookmark=notes-with-a-special-meaning): a Markdown note, a handwriting note, an SQL console, a script or, together with a label, a theme or an icon pack. A few others have a use in Trilium too:

| MIME type | Use |
| --- | --- |
| `text/html` | HTML source code. It isn't a [text note](Text%20notes.md). A [render note](Other%20note%20types.md?bookmark=render-notes) can show it as a page. |
| `application/x-ejs` | A template. [Shared notes](../Built-in%20notes.md?bookmark=shared-notes) can use it for their pages, and Trilium accepts no other MIME type for this. |
| `text/x-trilium-log`, `text/x-trilium-search` | A log of Trilium, or a [search query](Saved%20searches.md?bookmark=the-query). These two only select the syntax highlighting. |

*   A writer must write each MIME type exactly as on this page, including the part after a `;`. `Text/Markdown` isn't a Markdown note. `text/x-sqlite` and `text/x-sqlite; schema=trilium`, with a space, are ordinary source code and not SQL consoles.
*   Trilium compares the MIME types of scripts in JavaScript less strictly. Every MIME type that starts with `application/javascript` and ends with `env=frontend` or `env=backend` is a script, for example `application/javascript; env=backend`. A program that looks for scripts must find these too.
*   Every other value is valid. Trilium shows the text of an unknown MIME type without syntax highlighting, and keeps the value.
*   A writer that doesn't know the language writes `text/plain`.
*   [Known MIME types](#known-mime-types) has the complete list of the languages, with their file extensions. The menus of Trilium offer only the ones in the option `codeNotesMimeTypes`.
*   A diagram isn't a code note. It has [a type of its own](#mermaid-diagrams).

## Markdown notes

A Markdown note is a code note whose content is Markdown. Trilium writes the MIME type `text/x-markdown`. `text/markdown` and `text/x-gfm` mean the same.

Trilium shows the source, the formatted text, or both side by side. Only the source is stored.

### A complete example

Trilium stored this content without a change, as the note `0WRVgcCKeTW9`:

````markdown
## Rome <a data-trilium-block-id="Qw3rTy12AbCd"></a>

We meet at [[joK9gaLppb41]], as [the plan](#root/GmId2z2Ncnba) says. The [travel guide](https://example.com/rome) has a map, and [tickets.txt](#root/0WRVgcCKeTW9?viewMode=attachments&attachmentId=RCVcHEDMDc4J) has the time.

![The way from the station](api/attachments/c9fQIvaeo3HE/image/map.svg)

> [!TIP] Tickets
> Book them online.

- [x] Book the flights
- [/] Pack the ==small== bag

The way takes $t = s / v$ hours.[^1]

[^1]: Without the breaks.

```python
t = 120 / 60
```

=== "Morning"

    The Colosseum

=== "Evening"

    The Trevi Fountain

<figure class="include-note" data-note-id="kQBdFsz1EAWx" data-box-size="full"></figure>
````

The note has two attachments: `map.svg` with the role `image`, and `tickets.txt` with the role `file`. Trilium derived four relations from the content: `~internalLink=GmId2z2Ncnba`, `~internalLink=0WRVgcCKeTW9`, `~internalLink=joK9gaLppb41` and `~includeNoteLink=kQBdFsz1EAWx`.

### Syntax

The dialect is [CommonMark](https://spec.commonmark.org) with the tables, the strikethrough, the tasks and the automatic links of [GitHub Flavored Markdown](https://github.github.com/gfm/). Programs often differ in these points:

*   A single line break inside a paragraph counts as a space. Two spaces or a `\` at the end of the line make a line break.
*   `#` and a space start a heading. The title of the note is its `title`, not the first heading of the text. Trilium shows Markdown formatting and links in a heading of level 1 as plain text, so `# **Rome**` shows the asterisks. Write plain text in such a heading.
*   In the note itself, Trilium shows every heading at its own level. This is different in three cases: in a preview such as the tooltip of a link, on a [shared page](../Built-in%20notes.md?bookmark=shared-notes), and in a conversion to a text note. In these cases, Trilium leaves out the first `#` heading if its text is exactly the title and it has no block ID. If the text still has a heading of level 1 after that, Trilium moves the headings of the levels 1 to 5 one level down: `#` becomes `##`. A heading of level 6 stays at level 6.
*   `~~text~~` is strikethrough. A single `~` is an ordinary character.
*   In a table, `\|` is a `|` that belongs to the text, even in inline code. A line break in a cell is `<br>`.
*   Addresses such as `https://example.com` and `www.example.com`, and e-mail addresses, become links without any markup.
*   An address can't have a space, except between `<` and `>`. A writer writes `%20`.

Trilium extends Markdown with the syntax in this table. In a program that doesn't support it, the text stays readable, except for `[[<noteId>]]`. A converter replaces this form with the title of the note.

| Syntax | Meaning | Rules |
| --- | --- | --- |
| `[[<noteId>]]` | A link that shows the title of the note | [Links, images and embeds](#links-images-and-embeds) |
| `==text==` | Highlighted text, with the background color `#e5e64d` | No space directly after the first `==` or before the second one, and no empty line between them |
| `$a + b$`, `$$a + b$$` | A formula in the text, and a formula on a line of its own | [Formulas](#formulas) |
| `- [/] text` | A task with a state | [Tasks](#tasks) |
| `> [!NOTE]` | An admonition | [Admonitions](#admonitions) |
| `=== "Title"` | A tab | [Tabs](#tabs) |
| `<aside>` | An aside | [Asides](#asides) |
| `[^1]` | A footnote | [Footnotes](#footnotes) |
| A code block with the name `mermaid` | A [diagram](#mermaid-diagrams) | [Code blocks](#code-blocks) |
| `<a data-trilium-block-id="Qw3rTy12AbCd"></a>` | A block ID, which links can use as their target | <a class="reference-link" href="../../Markdown%20references.md">Markdown references</a> |

### Links, images and embeds

```markdown
[[joK9gaLppb41]] is on [the plan](#root/GmId2z2Ncnba), and the time is in
[tickets.txt](#root/0WRVgcCKeTW9?viewMode=attachments&attachmentId=RCVcHEDMDc4J).

![The way from the station](api/attachments/c9fQIvaeo3HE/image/map.svg)

![A diagram of another note](api/images/infqTD1QQrc3/Flow)

<figure class="include-note" data-note-id="kQBdFsz1EAWx"></figure>
```

| In the source | Meaning |
| --- | --- |
| `[[<noteId>]]` | A [reference link](Links%20and%20embeds.md?bookmark=reference-links), which shows the current title of the note |
| `[[root/<noteId>/<noteId>]]`, `[[<noteId>?block=<blockId>]]` | The same, with the path of the note or with [parameters](Links%20and%20embeds.md?bookmark=parameters) |
| A link to `#root/<noteId>` | An [internal link](Links%20and%20embeds.md?bookmark=internal-links) with its own text |
| A link to `#root/<noteId>?viewMode=attachments&attachmentId=<attachmentId>` | A [link to an attachment](Links%20and%20embeds.md?bookmark=links-to-attachments) of this note |
| An image with the address `api/attachments/<attachmentId>/image/<name>` | An [image](Links%20and%20embeds.md?bookmark=images) that is an attachment of this note |
| An image with the address `api/images/<noteId>/<name>` | Another note: an image note, or the [stored picture](../Note%20types.md?bookmark=pictures-of-notes) of a canvas, a diagram and so on |
| An image with an address on the web | The picture at this address. Trilium doesn't download it. |
| `<figure class="include-note">` on a line of its own | An [embed](Links%20and%20embeds.md?bookmark=embeds). Its HTML attributes are the same as in a text note. An embed of an attachment also needs a [second mention](Links%20and%20embeds.md?bookmark=mentions-that-keep-an-attachment). |
| `<a id="start"></a>` | An [anchor](Links%20and%20embeds.md?bookmark=anchors-and-block-ids) |

*   Between `[[` and `]]` is always an ID, never a title. `[[The Colosseum]]` shows a link to a note that doesn't exist.
*   This form can't have its own text or a `#`. Trilium doesn't support `[[<noteId>|text]]` and `[[#root/<noteId>]]`. Write an ordinary link to `#root/<noteId>` instead.
*   `![[<noteId>]]` shows a broken picture, although Trilium derives an `~internalLink` from it. Use an image or an embed.
*   In code, and after a `\` as in `\[[`, the brackets are ordinary text. Trilium still derives an `~internalLink` when they have the ID of a note.

### Formulas

A formula is written in TeX, with the [same commands](Text%20notes.md?bookmark=formulas) as in a text note.

*   No white space follows the opening `$` or comes before the closing `$`, and no digit follows the closing `$`. For this reason, `$5 and $6` is ordinary text.
*   Between single `$`, a formula is on one line. Between `$$`, it can have several lines, but no empty line.
*   No formula can contain a `$`, not even as `\$`. Outside of a formula, `\$` is always the character.
*   `\(...\)` and `\[...\]` aren't formulas here, unlike in the HTML of a text note.
*   Trilium looks for formulas before it reads the rest of the Markdown. It skips only fenced code, and inline code on one line between single backticks. Two `$` can therefore damage an address or an indented code block. Write `%24` for a `$` in an address, and put code with a `$` into a fence.
*   In a quote or in an admonition, a formula must be on one line. Otherwise, the `>` at the start of the next line becomes a part of it.
*   When the text of a line starts with a formula, even in a list item or in a quote, Trilium shows the rest of this line without its formatting. Start such a line with a word.

The last two rules describe what the user sees in Trilium. A reader can show the formula and the rest of the line as the Markdown means them.

### Tasks

```markdown
- [x] Book the flights
- [/] Pack the bag
    - [ ] Passports
```

| Syntax | [State](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=task-states) |
| --- | --- |
| `- [ ] text` | None |
| `- [x] text`, `- [X] text` | Done |
| `- [/] text` | Doing |
| `- [?] text` | Maybe |
| `- [-] text` | Canceled |

*   The marker of the list can be `-`, `*` or `+`. In a numbered list, only the states None and Done work.
*   A writer puts a space and some text after the `]`. Without them, `[ ]` and `[x]` are ordinary text, but Trilium still reads `[/]`, `[?]` and `[-]` as tasks. With another character between the brackets, the item is ordinary text.
*   A user can define other states with [symbols of their own](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=task-states). Trilium reads these symbols when it converts the Markdown into a text note. In the Markdown note itself, it shows them as text. A reader can find their meaning in the label `markdownSymbol` of the [notes that define the states](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=defining-a-state).

### Admonitions

```markdown
> [!WARNING] Opening hours
> The museum is closed on Mondays.
```

*   The types are `NOTE`, `TIP`, `IMPORTANT`, `CAUTION` and `WARNING`, in uppercase or lowercase. A quote with any other word stays a quote.
*   The type, such as `[!WARNING]`, is the first text of the quote. Text after it on the same line is a title, which Trilium shows as a bold first paragraph. A `+` or a `-` directly after the `]` has no effect.
*   A writer leaves out spaces at the end of the first line. With two of them, the next line becomes a part of the title.
*   An admonition can contain all blocks, including other admonitions.

### Tabs

```markdown
=== "Rome"

    Three days

=== "Florence"

    Two days
```

*   The title is in double quotes. It can have formatting, formulas and links.
*   The lines of the panel are indented by four spaces or by a tab. The panel ends at the first line with text that isn't indented.
*   Tabs that follow each other are one [block of tabs](Text%20notes.md?bookmark=tabs). `===! "Title"` starts a new block.
*   Tabs can also be in a quote, in the panel of another tab and in a list item. In a list item, the `===` stands exactly below the start of the text of the item.

### Asides

```markdown
<aside>

The queue takes **hours**.

</aside>
```

*   An `<aside>` without attributes is an [aside](Text%20notes.md?bookmark=asides) at the right side, with the text around it, and with the background color `#555555`. This is the usual form.
*   `<aside data-position="center">` has no color and stands between the paragraphs. Trilium doesn't change an aside with any other attribute, so its attributes mean the same as in a text note.
*   The empty line after `<aside>` is required. Without this line, Trilium shows the Markdown inside the aside as plain text, with its markup characters. An empty line after `</aside>` separates the aside from the next paragraph in the same way.

### Footnotes

```markdown
The way takes three hours.[^1] The train is faster.[^train]

[^1]: Without the breaks.
[^train]: It runs every hour,
    also on Sundays.
```

*   The name can be any text without a `]`. The reference and the footnote must have exactly the same name. Trilium shows a number instead of the name, and counts the footnotes in the order of their references.
*   A line that is indented by four spaces belongs to the footnote before it. After an empty line, such lines are more paragraphs of the footnote.
*   A footnote without a reference isn't shown, and a reference without a footnote is ordinary text.

### Code blocks

The word after the fence names the language. [Known MIME types](#known-mime-types) has the names that Trilium knows.

*   The name must be alone and exactly as in the table, in lowercase. With `Python`, `cs`, `text/x-python` or `python title="costs.py"`, Trilium detects the language from the code, as it does without a name.
*   `plaintext` turns the syntax highlighting off.
*   A fence with `mermaid` is a [diagram](#mermaid-diagrams), which Trilium draws.
*   Trilium doesn't show an empty code block.

### HTML

HTML is valid everywhere. All elements of [text notes](Text%20notes.md) work with the same classes and attributes, for example `<details>`, columns, icons and link previews.

*   After an HTML tag that starts a block, Trilium reads Markdown again only after an empty line. Leave an empty line after the opening tag, or after `</summary>`, and another one after the closing tag.
*   When Trilium shows the note, it removes unsafe elements such as `<script>`, `<style>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `<link>`, `<meta>`, `<base>` and `<template>`, event attributes such as `onclick`, and addresses that start with `javascript:`. They stay in the source. Because nothing checks the source, a program that shows the note must remove them itself. Use an HTML sanitizer with a list of allowed elements and attributes, because the list here isn't complete.
*   Comments are hidden.

### Syntax of other programs

Trilium doesn't support the syntax in this table, so a converter must replace it:

| Syntax | What Trilium shows |
| --- | --- |
| Front matter, which is YAML between two `---` lines at the start of the note | A horizontal rule and a heading |
| `![map](map.svg =100x50)` | The same characters, as plain text |
| A size in the alternative text of an image, such as `map\|100` | The picture in its own size, with the alternative text `map\|100` |
| `%% comment %%`, `^name` at the end of a block, `## Heading {#name}`, `:smile:`, `H~2~O`, `x^2^`, `^[footnote]` | The same characters, as plain text |
| A definition list, in which each definition starts with `:` | One paragraph |
| A link to a name that is made from a heading, such as `#day-1` for _Day 1_ | A link that leads nowhere. Write an [anchor or a block ID](Links%20and%20embeds.md?bookmark=anchors-and-block-ids) at the heading. |

### Changing a Markdown note

*   Trilium keeps the source as the user or a program wrote it. When it saves the note, it only replaces the IDs of [attachments of other notes](Links%20and%20embeds.md?bookmark=what-trilium-changes-when-it-saves-a-note) with the IDs of copies that belong to this note.
*   When you change the source, also update the [derived attributes](Links%20and%20embeds.md?bookmark=derived-attributes), and keep the markers with block IDs, because links in other notes depend on them.

## Mermaid diagrams

A diagram is a note of the type `mermaid`. Its content is the source of the diagram in the language of [Mermaid](https://mermaid.js.org). This is the note _Flow_ of the demo document:

```
graph TD
A[Hard] -->|Text| B(Round)
B --> C{Decision}
C -->|One| D[Result 1]
C -->|Two| E[Result 2]
```

*   Only the `type` makes the note a diagram. Its `mime` is `text/mermaid`, `text/vnd.mermaid` or, in older notes, `text/plain`. They mean the same, and a writer writes `text/vnd.mermaid`.
*   The content is text, with the line endings of a code note. An empty diagram has empty content.
*   Nothing checks the source when it is stored. When Mermaid can't read it, Trilium shows the error and keeps the source.
*   Trilium v0.110.0 draws the diagrams with Mermaid 12.4, in the layout `dagre` and the look `classic`. These aren't the defaults of Mermaid 12. The front matter of a source can choose others:
    
    ```
    ---
    config:
      look: handDrawn
    ---
    flowchart LR
        A[Draft] --> B[Review]
    ```
*   The picture of the diagram is an attachment with the title `mermaid-export.svg`: see [Pictures of notes](../Note%20types.md?bookmark=pictures-of-notes). When you change the source, also [mark this picture as deleted](../Deleting%20and%20erasing.md?bookmark=marking-a-row-as-deleted). Trilium then draws a new one when the user opens the note.
*   Trilium derives no attributes from a diagram, even when its source has links.

In a text note, a diagram is a [code block](Text%20notes.md?bookmark=mermaid-diagrams), or a file that the user [attached and embedded](Links%20and%20embeds.md?bookmark=drawings). In a Markdown note, it is a [fence](#code-blocks) with the name `mermaid`.

## SQL consoles

An SQL console is a code note with the MIME type `text/x-sqlite;schema=trilium`. The user runs its content on the database in which the note is. Trilium creates it with this query, followed by four line feeds:

```sql
SELECT title, isDeleted, isProtected FROM notes WHERE noteId = ''
```

*   The title of a new console is `SQL Console - 2026-12-26`, with the date of the device. Its labels are `iconClass`, with the value `bx bx-data`, and `keepCurrentHoisting`.
*   A line that starts with `---` separates two statements. A writer must put nothing else on this line, because Trilium adds the rest of the line to the next statement. Each part between these lines is one statement, and a `;` at its end is optional.
*   The results aren't stored.
*   A new console is [below the built-in note `_sqlConsole`](../Built-in%20notes.md?bookmark=unsaved-searches-and-chats). When the user saves it, Trilium moves it below the [note for saved SQL consoles](../Attribute%20reference.md?bookmark=places-for-new-notes).
*   Trilium runs a console only when the user allows it in the [configuration of the installation](../Database%20file.md?bookmark=the-data-directory), which isn't in the database.

## Scripts

A script is a note with code that Trilium runs. A _frontend_ script runs in the user interface, in a browser or in the window of an app. A _backend_ script runs in the process that works with the database, for example on the server. A reader treats scripts as ordinary code notes.

> [!WARNING]
> A script can read, change and delete all notes. A program that copies notes from somebody else must disable the attributes that start scripts: see [Disabled attributes](../Attributes.md?bookmark=disabled-attributes). The [Attribute reference](../Attribute%20reference.md) marks them with _can be disabled_. The value of a label `#action` can also contain a script, in the [bulk action](Saved%20searches.md?bookmark=bulk-actions) `executeScript`. Don't copy such a label.

### MIME types of scripts

| `mime` | Script |
| --- | --- |
| `application/javascript;env=frontend` | JavaScript for the frontend |
| `application/javascript;env=backend` | JavaScript for the backend |
| `text/jsx` | JavaScript with JSX, for the frontend. Trilium compiles the source each time the script runs. |
| `text/html` | HTML for the frontend: the page of a [render note](Other%20note%20types.md?bookmark=render-notes), or [markup for its script](#child-notes-as-modules) |
| `text/javascript`, `application/x-javascript`, `application/javascript` | JavaScript that isn't written for Trilium. It runs only in the cases of the second item below, as the target of `~shareJs`, and as a [module](#child-notes-as-modules) with the type `file`. |

*   The `type` of a script is usually `code`. A JavaScript note of the type `file` works in the same way: the attributes below start it, and it can be a [module](#child-notes-as-modules) of another script. A [launcher](../Built-in%20notes.md?bookmark=the-launch-bar) can have a script in its own content.
*   Trilium also runs the three MIME types of the last row as frontend scripts: with `#run=frontendStartup`, `#run=mobileStartup` or `#widget`, and as the target of `~renderNote`.
*   Frontend scripts need no permission. Backend scripts run only when the user allows it in the [configuration of the installation](../Database%20file.md?bookmark=the-data-directory), which isn't in the database.

The source of a JavaScript note is the body of a function. It can end with `return`, and it reaches the notes through the variable `api`. A frontend script can use `await` directly in this body, but a backend script can't. A JSX note is an ES module, which imports from `trilium:preact` and `trilium:api`, and has its component in `export default`. The User Guide describes [scripting](https://docs.triliumnotes.org/user-guide/scripts) and the [API of scripts](https://docs.triliumnotes.org/user-guide/scripts/script-api).

### What starts a script

The user can start a code note with JavaScript for the frontend or the backend by hand, but not a JSX note or a script of the type `file`. These attributes also start a script:

| Attribute | On | Trilium runs the script |
| --- | --- | --- |
| `#run=frontendStartup` | A frontend script | When the interface starts in the desktop layout |
| `#run=mobileStartup` | A frontend script | When the interface starts in the mobile layout |
| `#run=backendStartup` | A backend script | Once, 10 seconds after Trilium starts |
| `#run=hourly` | A backend script | Every hour, for the first time one hour after Trilium starts |
| `#run=daily` | A backend script | Every 24 hours, for the first time 24 hours after Trilium starts |
| `#widget` | A frontend script | When the interface starts. The script adds a widget to it. |
| `#customRequestHandler` | A backend script | When a program requests an address below `/custom/` that matches the [value of the label](../Attribute%20reference.md?bookmark=scripts) |
| `#notificationChannel` | A frontend or backend script | When Trilium sends a notification to another service, if the user has turned on this channel |
| `~configWidget` | A script with `#notificationChannel` | When the user opens the settings of this channel. The target is a frontend script. |
| The eleven [relations that start with `runOn`](../Attribute%20reference.md?bookmark=scripts), such as `~runOnNoteCreation` | Any note | When the event in the name happens to the note. The target is a backend script. |
| `~renderNote` | A [render note](Other%20note%20types.md?bookmark=render-notes) | When the user opens the render note. On a shared page, the script also runs in the browser of everybody who opens it, if the script is shared too. |
| `~searchScript` | A [saved search](Saved%20searches.md) | When the search runs |
| `~script` | A [launcher](../Built-in%20notes.md?bookmark=the-launch-bar) | When the user presses this button of the launch bar |
| `#scriptInLauncherContent` | A launcher | When the user presses the button. The script is the content of the launcher itself. |
| `~widget` | A launcher | When the interface starts. The script adds a widget to the launch bar. |
| `~shareJs`, `~shareHtml` | A [shared note](../Built-in%20notes.md?bookmark=shared-notes) | In the browser of everybody who opens the shared page |
| `~shareTemplate` | A shared note | When somebody opens the shared page. The target is a template with the MIME type `application/x-ejs`. It can contain code for the backend, so Trilium uses it only when the user allows backend scripts. |

*   `#widget` and `#notificationChannel` are [flags](../Attributes.md?bookmark=values) that are on with every value, even with `false`. The case of the value of `#run` doesn't matter.
*   **`#runAtHour`** is a number from `0` to `23`. With this label, Trilium runs a backend script with `#run` only in this hour of the local time. A note can have several of these labels, for several hours. Use it only with `#run=hourly`: the daily scripts run at the time of the day at which Trilium was started, so with another hour, they never run. Only the number at the start of the value counts, so `8pm` means 8. When no value starts with an hour, the script never runs.
*   **`#runOnInstance`** is the name of an installation. With this label, Trilium runs a backend script with `#run` only where [`config.ini`](../Database%20file.md?bookmark=the-data-directory) has this `instanceName`. A note can have several of these labels too.
*   The labels `run` and `widget`, and the relations that start with `runOn`, also work when a note [inherits](../Attributes.md?bookmark=inheritance) them. On a note that is only under `_hidden`, `run` and `widget` [have no effect](../Attribute%20reference.md?bookmark=reading-the-tables).
*   The relations that start with `runOn` react only to changes in Trilium. A program that writes to the database doesn't start these scripts.

### Child notes as modules

A script can use the code of its child notes. This backend script has the title _Trip report_, and returns `Total: 950.5`:

```javascript
return `Total: ${sumOfCosts([640, 310.5])}`;
```

Its child note has the title _sumOfCosts_ and the same MIME type, `application/javascript;env=backend`:

```javascript
module.exports = (costs) => costs.reduce((total, cost) => total + cost, 0);
```

This table shows which child notes are modules of the script:

| Child note | Module |
| --- | --- |
| A code note with JavaScript or JSX, if this note and the script are both for the frontend or both for the backend | Yes |
| A note of the type `file` with a MIME type of JavaScript, such as `text/javascript` | Yes, in frontend and in backend scripts |
| A note of the type `code`, `file` or `render` with `text/html` | No. When a [render note](Other%20note%20types.md?bookmark=render-notes) runs the script, Trilium first adds this markup to the page of the render note. All other scripts ignore the markup. |
| Any other note, including a code note with `text/javascript` | No |
| A note that has the label `disableInclusion` itself, with any value. An inherited label doesn't count. | No |

*   The parent uses a module through a variable. Its name is the title of the child note, from which Trilium removes every character except `A-Z`, `a-z`, `0-9` and `_`. For example, `my lib-2.js` gives `mylib2js`, and `résumé` gives `rsum`.
*   Some names stop the whole script with an error: a name that JavaScript doesn't accept, such as `2lib` or `class`, the names `api`, `exports`, `module` and `require`, and a name that two child notes share.
*   `require("<title>")` gives the same module. It needs the title of the child note exactly as it is stored.
*   A module offers its functions through `module.exports` or `exports.<name>`. Trilium runs the code of each module before the code of its parent, even if the parent doesn't use the module.
*   A module can have child notes as modules of its own. It can't use the other child notes of its parent.
*   The titles and the tree are therefore a part of the program: a script can fail after a child note was renamed or moved. A child note that is cloned under several scripts is a module of each of them.

## Labels for the editor

Some labels of a code note, or of a diagram, change how Trilium shows it. They have no effect on the content, so a reader can ignore them. The Attribute reference describes these labels:

*   [Editing](../Attribute%20reference.md?bookmark=editing-and-revisions): `#readOnly`, `#autoReadOnlyDisabled`, `#tabWidth`, `#indentWithTabs` and `#wrapLines`.
*   [Source and preview](../Attribute%20reference.md?bookmark=state-and-look-of-a-note): `#displayMode`, for Markdown notes, diagrams, SQL consoles and icon packs.
*   [The button that runs a script or an SQL console](../Attribute%20reference.md?bookmark=scripts): `#executeButton`, `#executeTitle` and `#executeDescription`.
*   [Snippets](../Attribute%20reference.md?bookmark=templates-and-new-notes), which the user can insert into other notes: `#snippet` and `#snippetDescription`.

## Known MIME types

These are the languages that Trilium knows. The names in a fence are the words that it accepts for a [code block in Markdown](#code-blocks):

| MIME type | Language | Extension | Names in a fence |
| --- | --- | --- | --- |
| `text/plain` | Plain text | `txt` | `plaintext` |
| `text/x-abap` | ABAP (SAP) | `abap` | `abap` |
| `text/apl` | APL | `apl` | `apl` |
| `text/x-ttcn-asn` | ASN.1 | `asn` | `asn.1` |
| `application/x-aspx` | ASP.NET | `aspx` | `aspx`, `asp.net` |
| `text/x-asterisk` | Asterisk | `conf` |  |
| `application/x-bat` | Batch file (DOS) | `bat` | `dos`, `bat`, `batch` |
| `text/x-brainfuck` | Brainfuck | `bf` | `brainfuck` |
| `text/x-csrc` | C | `c` | `c`, `clike` |
| `text/x-csharp` | C# | `cs` | `csharp` |
| `text/x-c++src` | C++ | `cpp` | `cpp` |
| `text/x-clojure` | Clojure | `clj` | `clojure` |
| `text/x-clojurescript` | ClojureScript | `cljs` | `clojurescript`, `cljs` |
| `text/x-gss` | Closure Stylesheets (GSS) | `gss` |  |
| `text/x-cmake` | CMake | `cmake` | `cmake` |
| `text/x-cobol` | Cobol | `cob` | `cobol` |
| `text/coffeescript` | CoffeeScript | `coffee` | `coffeescript` |
| `text/x-common-lisp` | Common Lisp | `lisp` | `lisp` |
| `text/x-cassandra` | CQL | `cql` | `cql` |
| `text/x-crystal` | Crystal | `cr` | `crystal` |
| `text/css` | CSS | `css` | `css` |
| `application/x-cypher-query` | Cypher | `cypher` | `cypher` |
| `text/x-cython` | Cython | `pyx` | `cython`, `pyrex` |
| `text/x-d` | D | `d` | `d` |
| `application/dart` | Dart | `dart` | `dart` |
| `text/x-diff` | diff | `diff` | `diff` |
| `text/x-django` | Django |  | `django` |
| `text/x-dockerfile` | Dockerfile | `dockerfile` | `dockerfile` |
| `application/xml-dtd` | DTD | `dtd` | `dtd` |
| `text/x-dylan` | Dylan | `dylan` | `dylan` |
| `text/x-ebnf` | EBNF | `ebnf` | `ebnf` |
| `text/x-ecl` | ECL | `ecl` | `ecl` |
| `application/edn` | edn | `edn` | `edn` |
| `text/x-eiffel` | Eiffel | `e` | `eiffel` |
| `text/x-elixir` | Elixir | `ex` | `elixir` |
| `text/x-elm` | Elm | `elm` | `elm` |
| `application/x-ejs` | Embedded Javascript | `ejs` | `ejs` |
| `application/x-erb` | Embedded Ruby | `erb` | `erb` |
| `text/x-erlang` | Erlang | `erl` | `erlang` |
| `text/x-esper` | Esper | `epl` |  |
| `text/x-fsharp` | F# | `fs` | `fsharp` |
| `text/x-factor` | Factor | `factor` | `factor` |
| `text/x-fcl` | FCL | `fcl` |  |
| `text/x-forth` | Forth | `fth` | `forth` |
| `text/x-fortran` | Fortran | `f90` | `fortran` |
| `text/x-gas` | Gas | `s` | `gas`, `unix-assembly` |
| `text/x-gdscript` | GDScript (Godot) | `gd` | `gdscript` |
| `text/x-feature` | Gherkin | `feature` | `gherkin` |
| `text/x-gfm` | GitHub Flavored Markdown | `md` | `markdown` |
| `text/x-go` | Go | `go` | `go` |
| `text/x-groovy` | Groovy | `groovy` | `groovy` |
| `text/x-haml` | HAML | `haml` | `haml` |
| `text/x-literate-haskell` | Haskell (Literate) | `lhs` | `literate-haskell`, `lhaskell`, `lhs` |
| `text/x-haskell` | Haskell | `hs` | `haskell` |
| `text/x-haxe` | Haxe | `hx` | `haxe` |
| `text/html` | HTML | `html` | `html` |
| `message/http` | HTTP | `http` | `http` |
| `text/x-hxml` | HXML | `hxml` | `hxml` |
| `text/x-idl` | IDL | `idl` | `idl` |
| `text/x-ini` | INI | `ini` | `ini` |
| `application/x-jsp` | Java Server Pages | `jsp` | `jsp`, `java-server-pages` |
| `text/x-java` | Java | `java` | `java` |
| `text/javascript` | JavaScript | `js` | `javascript`, `js` |
| `application/javascript;env=backend` | JavaScript (Trilium backend) | `js` |  |
| `application/javascript;env=frontend` | JavaScript (Trilium frontend) | `js` |  |
| `text/jinja2` | Jinja2 | `jinja` | `jinja`, `html+jinja` |
| `application/ld+json` | JSON-LD | `jsonld` | `jsonld` |
| `application/json` | JSON | `json` | `json`, `jsonc` |
| `text/jsx` | JSX | `jsx` | `jsx`, `javascriptreact` |
| `text/x-julia` | Julia | `jl` | `julia` |
| `text/x-kotlin` | Kotlin | `kt` | `kotlin` |
| `application/vnd.kdl` | KDL | `kdl` | `kdl` |
| `text/x-latex` | LaTeX | `tex` | `latex` |
| `text/x-less` | LESS | `less` | `less` |
| `text/x-livescript` | LiveScript | `ls` | `livescript` |
| `text/x-lua` | Lua | `lua` | `lua` |
| `text/x-mariadb` | MariaDB SQL | `sql` |  |
| `text/x-markdown` | Markdown | `md` |  |
| `text/x-mathematica` | Mathematica | `wl` | `mathematica` |
| `application/mbox` | mbox | `mbox` | `mbox`, `email`, `eml` |
| `text/x-asm-mips` | MIPS Assembler | `asm` | `mips` |
| `text/mirc` | mIRC | `mrc` | `mirc`, `mrc` |
| `text/x-modelica` | Modelica | `mo` | `modelica` |
| `text/x-mssql` | MS SQL | `sql` | `tsql`, `t-sql` |
| `text/x-mscgen` | mscgen | `msc` | `mscgen` |
| `text/x-msgenny` | msgenny | `msgenny` |  |
| `text/x-mumps` | MUMPS |  | `mumps` |
| `text/x-mysql` | MySQL | `sql` | `mysql` |
| `text/x-nginx-conf` | Nginx | `conf` | `nginx` |
| `text/x-nim` | Nim | `nim` | `nim` |
| `text/x-nix` | Nix | `nix` | `nix` |
| `text/x-nsis` | NSIS | `nsi` | `nsis` |
| `application/n-triples` | NTriples | `nt` |  |
| `text/x-objectivec` | Objective-C | `m` | `objectivec`, `objective-c`, `objc` |
| `text/x-ocaml` | OCaml | `ml` | `ocaml` |
| `text/x-octave` | Octave | `m` | `octave`, `matlab` |
| `text/x-oz` | Oz | `oz` | `oz` |
| `text/x-pascal` | Pascal | `pas` | `delphi` |
| `text/x-pegjs` | PEG.js | `pegjs` | `peg.js` |
| `text/x-perl` | Perl | `pl` | `perl` |
| `application/pgp` | PGP | `asc` |  |
| `text/x-php` | PHP | `php` | `php` |
| `text/x-pig` | Pig | `pig` | `piglatin` |
| `text/x-plsql` | PLSQL | `sql` | `plsql` |
| `text/x-pgsql` | PostgreSQL | `sql` | `pgsql` |
| `application/x-powershell` | PowerShell | `ps1` | `powershell` |
| `text/x-properties` | Properties files | `properties` | `properties` |
| `text/x-protobuf` | ProtoBuf | `proto` | `protobuf` |
| `text/x-pug` | Pug | `pug` | `pug` |
| `text/x-puppet` | Puppet | `pp` | `puppet` |
| `text/x-python` | Python | `py` | `python`, `py` |
| `text/x-q` | Q | `q` | `q` |
| `text/x-rsrc` | R | `r` | `r` |
| `text/x-regex` | RegEx | `txt` | `regex`, `regexp` |
| `text/x-rst` | reStructuredText | `rst` | `restructuredtext`, `rst` |
| `text/x-rpm-changes` | RPM Changes | `changes` |  |
| `text/x-rpm-spec` | RPM Spec | `spec` | `rpm-spec`, `specfile` |
| `text/x-ruby` | Ruby | `rb` | `ruby` |
| `text/x-rustsrc` | Rust | `rs` | `rust` |
| `text/x-sas` | SAS | `sas` | `sas` |
| `text/x-sass` | Sass | `sass` | `sass` |
| `text/x-scala` | Scala | `scala` | `scala` |
| `text/x-scheme` | Scheme | `scm` | `scheme` |
| `text/x-scss` | SCSS | `scss` | `scss` |
| `text/x-sh` | Shell (bash) | `sh` | `sh`, `bash`, `shell`, `shellscript`, `zsh` |
| `application/sieve` | Sieve | `siv` | `sieve` |
| `text/x-slim` | Slim | `slim` | `slim` |
| `text/x-stsrc` | Smalltalk | `st` | `smalltalk` |
| `text/x-smarty` | Smarty | `tpl` | `smarty` |
| `text/x-sml` | SML | `sml` | `sml` |
| `text/x-solr` | Solr |  |  |
| `text/x-soy` | Soy | `soy` | `soy`, `closure-templates` |
| `application/sparql-query` | SPARQL | `rq` | `sparql` |
| `text/x-spreadsheet` | Spreadsheet |  | `excel`, `formula` |
| `text/x-sql` | SQL | `sql` | `sql` |
| `text/x-sqlite;schema=trilium` | SQLite (Trilium) | `sql` |  |
| `text/x-sqlite` | SQLite | `sql` |  |
| `text/x-squirrel` | Squirrel | `nut` | `squirrel` |
| `text/x-stex` | sTeX | `tex` | `tex` |
| `text/x-styl` | Stylus | `styl` | `stylus` |
| `text/x-swift` | Swift | `swift` | `swift` |
| `text/x-systemverilog` | SystemVerilog | `sv` | `systemverilog` |
| `text/x-tcl` | Tcl | `tcl` | `tcl` |
| `text/x-hcl` | Terraform (HCL) | `tf` | `terraform`, `hcl` |
| `text/x-textile` | Textile | `textile` | `textile` |
| `text/x-tiddlywiki` | TiddlyWiki | `tid` |  |
| `text/tiki` | Tiki wiki |  |  |
| `text/x-toml` | TOML | `toml` | `toml` |
| `text/x-tornado` | Tornado |  |  |
| `text/x-trilium-log` | Trilium Log | `log` |  |
| `text/x-trilium-search` | Trilium Search Query |  |  |
| `text/troff` | troff | `roff` | `roff`, `troff`, `groff`, `nroff`, `manpage` |
| `text/x-ttcn-cfg` | TTCN\_CFG | `cfg` |  |
| `text/x-ttcn` | TTCN | `ttcn` | `ttcn`, `ttcn3` |
| `text/turtle` | Turtle | `ttl` | `turtle` |
| `text/x-twig` | Twig | `twig` | `twig` |
| `text/typescript-jsx` | TypeScript-JSX | `tsx` | `tsx`, `typescriptreact` |
| `application/typescript` | TypeScript | `ts` | `typescript`, `ts` |
| `text/x-vb` | VB.NET | `vb` | `vbnet`, `vb` |
| `text/vbscript` | VBScript | `vbs` | `vbscript` |
| `text/velocity` | Velocity | `vm` | `velocity`, `vtl` |
| `text/x-verilog` | Verilog | `v` | `verilog` |
| `text/x-vhdl` | VHDL | `vhd` | `vhdl` |
| `text/x-vue` | Vue.js Component | `vue` | `vue` |
| `text/x-webidl` | Web IDL | `webidl` | `webidl` |
| `text/xml` | XML | `xml` | `xml` |
| `application/xquery` | XQuery | `xq` | `xquery` |
| `text/x-xu` | xu |  |  |
| `text/x-yacas` | Yacas | `ys` |  |
| `text/x-yaml` | YAML | `yaml` | `yaml`, `yml`, `dockercompose` |
| `text/x-z80` | Z80 | `z80` |  |

*   Several languages share an extension, such as `sql`, and an import doesn't always follow this table. For example, Trilium gives an imported `.ts` file the MIME type `text/x-typescript`, which isn't in the table, and shows it without syntax highlighting.
*   The classes of [code blocks](Text%20notes.md?bookmark=languages) in text notes are computed from these MIME types.

## Older forms

A code note with the MIME type `application/json` can be an [AI chat from the versions 0.94 to 0.101](AI%20chats.md?bookmark=the-earlier-ai-chat). Its content has `messages`, but no `version`.
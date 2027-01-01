# Attribute reference
These tables list every attribute name that has a meaning for Trilium. All other names belong to the user. Trilium stores, shows and searches attributes with such names, and a collection can use them for its columns and groups, but the names alone have no effect. The page [Attributes](Attributes.md) describes how attributes are stored and inherited.

## Reading the tables

A name with a `#` is a label, and a name with a `~` is a relation. `template` and `widget` exist in both kinds, with different meanings. Every name can also have one or more of the [prefixes](Attributes.md?bookmark=names) `label:`, `relation:`, `child:` and `disabled:`, as in `#disabled:child:run`. Only the names with the mark _can be translated_ can have the prefix `locale:`.

Some tables have no column _Value_. For such a table, the values, the defaults and all other details are in the sections to which the text before the table or a row links.

In the other tables, these words describe the values:

| Word | Value |
| --- | --- |
| Flag | On or off. It is off when the label is absent or has the value `false`, and on with every other value. Trilium writes an empty value to turn it on. |
| Integer, number | A decimal number, such as `20` or `-1`. A number that isn't an integer has a point, as in `0.5`. |
| Color | A CSS color, such as `#ff8800` or `red`. For `#color`, only the names of colors, the hexadecimal forms, `rgb()`, `hsl()` and `hwb()` work, without a space before or after the value. |
| Date | `2026-12-26` |
| Template text | Text with expressions between `${` and `}`, such as `Log for ${now.format('YYYY-MM-DD')}`. Trilium replaces them with values. The possible expressions are those in [Titles with values](Note%20types/Saved%20searches.md?bookmark=titles-with-values), but with the variables that are listed in the row of the attribute. With any other expression, for example one with an operator, Trilium ignores the whole value. |
| A note, an image note and so on | The value of a relation, which is the ID of a live note. The words name the kind of note that Trilium expects. |

Words in code, such as `loop`, are the exact values. Their case matters, unless the row or the linked page says otherwise. A _default_ applies when the attribute is absent. When Trilium can't use a value, it usually behaves as if the attribute were absent. The tables and the linked pages name the important exceptions.

The column _Meaning_ follows these rules:

*   For a flag, it describes what happens when the flag is on.
*   When a row has several names or values, the cases in its meaning are in the same order.
*   A meaning that starts with _On_, such as _On a card_, names the note that has the attribute.

The last column has these marks:

*   **any value**: this flag is on with every value, even with `false`. To turn it off, remove the label.
*   **own**: only an attribute of the note itself counts. Without this mark, an [inherited](Attributes.md?bookmark=inheritance) one works in the same way.
*   **several**: every attribute with this name counts. Without this mark, only [the first one](Attributes.md?bookmark=several-attributes-with-the-same-name) does.
*   **can be disabled**: Trilium can turn the attribute off with the [prefix `disabled:`](Attributes.md?bookmark=disabled-attributes). A program must do the same when it writes data from an untrusted source. The five attributes that [only the user](Attributes.md?bookmark=disabled-attributes) turns off with this prefix, such as `#template`, don't have the mark.
*   **can be translated**: the label can have [translations](Attributes.md?bookmark=translations) into other languages.
*   **Trilium**: Trilium writes the attribute itself. A program must not add, change or delete it, unless the linked page describes how to write it.

Trilium looks for some labels only on notes in the [visible tree](Built-in%20notes.md): `#run`, `#widget`, `#template`, `#workspaceTemplate`, `#workspace`, `#snippet`, `#textSnippet`, `#aiQuickAction`, `#appCss`, `#appTheme`, `#customFont` and `#iconPack`. On a note that is only under `_hidden`, they have no effect, with two exceptions: `#template` works on the children of `_templates`, which are the [built-in templates](Built-in%20notes.md?bookmark=built-in-templates), and a theme or a font that is already chosen stays active.

## Attributes that a reader needs

Most of these attributes only change how Trilium shows or treats a note. A program that exports the data needs the following attributes:

*   `~template` and `~inherit`, because a note [inherits](Attributes.md?bookmark=inheritance) other attributes through them.
*   The attributes of a [saved search](Note%20types/Saved%20searches.md?bookmark=the-attributes-of-a-search) and of a [note map](Note%20types/Other%20note%20types.md?bookmark=note-maps), `#webViewSrc` of a web view, and `~renderNote` of a render note. These notes have no content of their own.
*   The relations between the notes on a [relation map](Note%20types/Relation%20maps.md?bookmark=the-lines), which are the lines of the map.
*   The labels with which a [collection](Note%20types/Collections.md) chooses and groups its items: `#viewType`, `#includeArchived`, `#maxNestingDepth`, `#board:groupBy` and `#board:showInbox`, and `#status` on the cards of a board. The [definitions](Attributes.md?bookmark=definitions) name its columns.
*   The dates and the states of [events and tasks](#events-and-tasks). The dates can also be in [labels with other names](Calendars%2C%20tasks%20and%20reminders.md?bookmark=labels-with-other-names).
*   The labels of the [journal](#journal), and the positions on a [geo map](#geo-maps), including those on a [map over an image](Note%20types/Collections.md?bookmark=maps-over-an-image).
*   `#archived`, `#language`, `#iconClass` and `#color`, and the [origin](#origin-of-a-note) of the note.
*   `#excludeFromExport`, with which the user keeps a note and everything below it out of exports.

## State and look of a note

| Name | Value | Meaning | Marks |
| --- | --- | --- | --- |
| `#archived` | Flag | The note is archived. Searches, suggestions and collections leave it out, and it raises no reminders. An inheritable label also archives the notes below. | any value |
| `#excludeFromLlm` | Flag | The AI chat and the [MCP server](Option%20reference.md?bookmark=ai-and-transcription) of Trilium can't see the note. |  |
| `#iconClass` | CSS classes, separated by spaces | The icon of the note: the prefix and the name of an [icon](Note%20types/Text%20notes.md?bookmark=icons), such as `bx bx-home`. The icon can also come from an [icon pack](Note%20types/Other%20note%20types.md?bookmark=icon-packs). A class can only have letters, digits, `_`, `-` and characters above U+007F. When one class has any other character, Trilium ignores the whole value. The icon then depends on the type and the other labels of the note, as it does without the label. |  |
| `#color` | Color | The color of the note in the tree, in links, on cards and on maps |  |
| `#cssClass` | CSS classes, separated by spaces | Classes that Trilium adds to the note in the tree and to its page, so that the user's CSS can style it | several |
| `#language` | A [language ID](Option%20reference.md?bookmark=language-ids) | The language of the content. Trilium uses it for the direction of the text, for typed quotation marks, for the spell checking in a browser, for the language of a shared page, and to recognize text in pictures. Without it, the option `defaultContentLanguage` counts. |  |
| `#subtreeHidden` | Flag | The tree doesn't list the children of the note. |  |
| `#hideChildrenOverview` | Flag | The note doesn't list its children below its content, in Trilium and on a shared page. |  |
| `#hidePromotedAttributes` | Flag | The note doesn't show the [fields](Attributes.md?bookmark=fields) for its promoted attributes. |  |
| `#fullContentWidth` | Flag | The content has the full width of the window, in Trilium and on a shared page. |  |
| `#alwaysLight` | Flag | A canvas, spreadsheet or handwriting note keeps its light colors in a dark theme. |  |
| `#displayMode` | `source`, `split`, `preview` | What a note with a source and a preview shows, such as a Mermaid diagram. Without it, a read-only note shows the preview, and any other note shows both. |  |
| `#disabled:canvasLibrary` | Flag | On an [Excalidraw library](Note%20types/Canvas.md?bookmark=library-files), or on the note to which it is attached: the canvases don't offer its shapes. This name has no form without the prefix. | any value, own |
| `#mediaNotesPlayMode` | `loop`, `next` | On the parent of audio and video notes: the player repeats the recording, or continues with the next note. Without it, the player stops at the end. |  |

## Opening a note

The user can _hoist_ a note. The tree then shows only this note and the notes below it. A _workspace_ is a note that is meant for hoisting.

| Name | Value | Meaning | Marks |
| --- | --- | --- | --- |
| `#keyboardShortcut` | One or more of the modifiers `ctrl`, `alt`, `shift` and `meta`, and a key, joined by `+`, such as `ctrl+alt+e`. `F1` to `F19`, `Delete` and `Enter` need no modifier. The case doesn't matter. Some keys have [names](Option%20reference.md?bookmark=keyboard-shortcuts), such as `Space`, `Up` and `Plus`. | Opens the note. On some [launchers](Built-in%20notes.md?bookmark=launchers), it triggers the button. On these launchers, and on an ordinary note with a button in the launch bar, an inherited label works too. | own, several |
| `#keepCurrentHoisting` | Flag | On a note under `_hidden`: when the user opens it and nothing is hoisted, Trilium normally hoists `_hidden`, the launch bar or the settings. With this label, it doesn't. Trilium gives the label to searches, SQL consoles and AI chats. |  |
| `#bookmarkFolder` | Flag | A [bookmark](Built-in%20notes.md?bookmark=bookmarks) of the note opens a menu with the note and its children. The bookmark itself is a branch, not a label. |  |
| `#bookmarkOpenMode` | `currentTab` (default), `newTab`, `newSplit`, `newWindow`, `quickEdit` | Where a click on the bookmark opens the note |  |
| `#workspace` | Flag | The note is a workspace. An inheritable label also turns the notes below into workspaces. | any value |
| `#workspaceIconClass` | Like `#iconClass` | An older label for the icon of a workspace. It is the icon of the note when `#iconClass` is absent. Since v0.110.0, Trilium writes `#iconClass` for a workspace too, and `#iconClass` counts wherever Trilium shows the workspace. Up to v0.109.1, Trilium wrote this label when the user picked an icon for a workspace. It was also the icon of the workspace's tab, even next to an `#iconClass`, and didn't count on a shared page. |  |
| `#workspaceTabBackgroundColor` | Color | The color of the tab while the workspace is hoisted |  |

## Templates and new notes

[Templates](Attributes.md?bookmark=templates) describes how a note gets its content and its attributes from a template.

| Name | Value | Meaning | Marks |
| --- | --- | --- | --- |
| `#template` | Flag | The note is a template, which Trilium offers for new notes. Boards, calendars and reminders leave out a note with this label, even when the label is inherited. | any value, own |
| `#workspaceTemplate` | Flag | The note is a template that Trilium offers only while a note above it is [hoisted](#opening-a-note). | any value, own |
| `~template` | A note | The template of this note. The note inherits all attributes of the target. | several |
| `~inherit` | A note | The note inherits all attributes of the target, without any other effect. | several |
| `#titleTemplate` | Template text | On a parent: the title of new children. The variables are `now` for the current time and `parentNote` for the parent. | can be disabled |
| `#template:titleTemplate` | Template text | On a template or a note above it: the title of the notes that are made from the template, with the same two variables. When the parent has a `#titleTemplate` too, this label counts. | can be disabled |
| `~template:newNoteDefaultParent` | A note | On a template or a note above it: the parent of the notes that are made from the template, unless the user chooses another one. With several, the new note gets a branch below each. | several |
| `#newNotesOnTop` | Flag | On a parent: a new child [comes before the other children](Notes%20and%20branches.md?bookmark=the-order-of-children), instead of after them. |  |
| `#snippet` | Flag | The note is a snippet. The user can insert the content of a text note into other text notes, and the content of a code note into notes with the same MIME type. Trilium offers a snippet with `text/plain` in all code notes, and a Markdown snippet in all Markdown notes. | any value |
| `#snippetDescription` | Text | The description of the snippet, shown beside its title | can be translated |
| `#textSnippet` | Flag | The same as `#snippet`, but only for text notes. The built-in template for text snippets still uses this older name. | any value |
| `#textSnippetDescription` | Text | The description that belongs to `#textSnippet`. When both are present, `#snippetDescription` counts. |  |
| `#aiQuickAction` | Flag | The text or code note is an instruction for the AI assistant of text notes. The title is its name, and the content is the prompt. | any value |
| `#collection` | Flag | On a built-in template: it makes a [collection](Note%20types/Collections.md). | any value, Trilium |
| `#beta` | Flag | On a built-in template or a settings page: Trilium shows a mark for unfinished features. | any value, Trilium |

## Places for new notes

Each of these flags marks a note as the parent for new notes of one kind. Give each label to one note only, or to one note in each workspace, and never make it inheritable.

| Name | Value | Meaning | Marks |
| --- | --- | --- | --- |
| `#inbox` | Flag | New notes without another parent, and what the user shares with Trilium from other apps. Without it, Trilium uses today's [day note](Calendars%2C%20tasks%20and%20reminders.md?bookmark=day-notes), or `root` when there is no journal. | any value, own |
| `#clipperInbox` | Flag | What the Web Clipper, the browser extension of Trilium, saves. Without it, Trilium uses today's day note, or `root` when there is no journal. | any value, own |
| `#searchHome` | Flag | Saved searches. Without it, Trilium uses today's day note. | any value |
| `#sqlConsoleHome` | Flag | Saved SQL consoles. Without it, Trilium uses today's day note. | any value, own |
| `#llmChatHome` | Flag | Saved AI chats. Without it, Trilium uses today's day note. | any value |
| `#workspaceInbox`, `#workspaceSearchHome`, `#workspaceLlmChatHome` | Flag | The same while a workspace is hoisted. Trilium looks for this label inside the workspace, and then for the label without `workspace`. When both are absent, it uses the workspace itself. For the inbox, it uses today's day note instead, if the workspace has a journal of its own. | any value |

## Journal

The journal has a note for each day, below notes for the months and the years: see [Day notes](Calendars%2C%20tasks%20and%20reminders.md?bookmark=day-notes).

| Name | Meaning | Marks |
| --- | --- | --- |
| `#calendarRoot` | The root of the journal | any value, own |
| `#workspaceCalendarRoot` | The root of the journal of a workspace | any value |
| `#dateNote`, `#weekNote`, `#monthNote`, `#quarterNote`, `#yearNote` | The day, week, month, quarter or year to which the note belongs | Trilium |
| `#enableWeekNote`, `#enableQuarterNote` | On the root: the journal also has week notes or quarter notes. | any value |
| `#datePattern`, `#weekPattern`, `#monthPattern`, `#quarterPattern` | On the root: the [titles](Calendars%2C%20tasks%20and%20reminders.md?bookmark=titles-of-new-notes) of new day, week, month and quarter notes | own |
| `#yearPattern` | On the root. It has no effect, because the title of a year note is always the year. | own |
| `~dateTemplate`, `~weekTemplate`, `~monthTemplate`, `~quarterTemplate`, `~yearTemplate` | On the root: the [templates](Calendars%2C%20tasks%20and%20reminders.md?bookmark=templates-for-new-notes) of new day, week, month, quarter and year notes | own |

## Sorting of children

These labels keep the children of a note sorted. The result is in the [positions of the branches](Notes%20and%20branches.md?bookmark=the-order-of-children), so a reader doesn't need them. [Sorted children](Sorted%20children.md) has the values, and the rules for a writer.

| Name | Meaning | Marks |
| --- | --- | --- |
| `#sorted` | On the parent: the [criteria](Sorted%20children.md?bookmark=sort-criteria) by which Trilium keeps the children sorted |  |
| `#sortDirection` | On the parent: the direction of the order |  |
| `#sortFoldersFirst` | On the parent: notes with children come before or after the others. |  |
| `#sortNatural` | On the parent: Trilium compares numbers as numbers, and not as text. |  |
| `#sortLocale` | On the parent: the language for `#sortNatural` |  |
| `#top`, `#bottom` | On a child: it comes before or after all the others. | any value |

## Editing and revisions

| Name | Value | Meaning | Marks |
| --- | --- | --- | --- |
| `#readOnly` | Flag | Trilium opens the note without an editor. This isn't a protection: a program can still change the note. |  |
| `#autoReadOnlyDisabled` | Flag | Trilium doesn't open the note as read-only when it is [longer than the limit](Option%20reference.md?bookmark=window-and-lists). |  |
| `#vimMode` | Flag | The keys of Vim work in this text note. Without the label, the option `textNoteVimModeEnabled` counts. |  |
| `#tabWidth` | Integer | The width of a tab in this code note. Without it, the option `codeNoteTabWidth` counts. |  |
| `#indentWithTabs` | Flag | This code note is indented with tabs. With `false`, it is indented with spaces. Without the label, the option `codeNoteIndentWithTabs` counts. |  |
| `#wrapLines` | Flag | This code note wraps long lines, in Trilium and on a shared page. Without the label, the option `codeLineWrapEnabled` counts. |  |
| `#disableVersioning` | Flag | Trilium creates no revision when the user edits the note. In some other cases, it still does: see [When Trilium creates revisions](Content%20storage.md?bookmark=when-trilium-creates-revisions). |  |
| `#versioningLimit` | Integer | The [limit for the number of revisions](Content%20storage.md?bookmark=when-trilium-creates-revisions) of the note. Without it, the option `revisionSnapshotNumberLimit` counts. |  |

## Saved searches

A note of the type `search` has its query in these labels and relations. The values are in [The attributes of a search](Note%20types/Saved%20searches.md?bookmark=the-attributes-of-a-search).

| Name | Meaning | Marks |
| --- | --- | --- |
| `#searchString` | The query |  |
| `~searchScript` | The [script](Note%20types/Saved%20searches.md?bookmark=scripts-instead-of-a-query) that returns the results instead of the query | can be disabled |
| `~ancestor` | The search finds only this note and the notes below it. |  |
| `#ancestorDepth` | How many levels below the ancestor a result can be |  |
| `#orderBy` | The order of the results |  |
| `#orderDirection` | The direction of this order |  |
| `#limit` | The highest number of results |  |
| `#fastSearch` | The search doesn't look into the content of notes. | any value |
| `#includeArchivedNotes` | The search also finds archived notes. | any value |
| `#debug` | Trilium writes to its log how it understood the query. | any value |
| `#action` | One of the [bulk actions](Note%20types/Saved%20searches.md?bookmark=bulk-actions) that the user can run on the results | several |

## Note maps and relation maps

The first seven names belong to [note maps](Note%20types/Other%20note%20types.md?bookmark=note-maps), and the last two to [relation maps](Note%20types/Relation%20maps.md?bookmark=the-lines).

| Name | Meaning | Marks |
| --- | --- | --- |
| `#mapRootNoteId` | The note at which the map starts |  |
| `#mapType` | What the map shows |  |
| `#mapDepth` | How many relations away from the root a note on the map can be |  |
| `#mapIncludeRelation` | The map shows only relations with this name. | several |
| `#mapExcludeRelation` | The map leaves out relations with this name. | several |
| `#mapShowAllNotes` | Trilium draws a large map without asking the user. |  |
| `#excludeFromNoteMap` | Note maps leave out this note. |  |
| `#displayRelations` | The relation map shows only these relations. |  |
| `#hideRelations` | The relation map shows all relations except these. |  |

## Collections

[Collections](Note%20types/Collections.md) describes these labels, their values and what they do together. Most of them are on the collection. The labels of a single item, such as a card, an event or a slide, are on the item itself.

### All views

The values are in [Views](Note%20types/Collections.md?bookmark=views), [Labels of all views](Note%20types/Collections.md?bookmark=labels-of-all-views) and [Lists and grids](Note%20types/Collections.md?bookmark=lists-and-grids).

| Name | Meaning | Marks |
| --- | --- | --- |
| `#viewType` | How the collection shows its notes |  |
| `#includeArchived` | The view also shows archived notes. |  |
| `#maxNestingDepth` | How many levels below the children the view shows |  |
| `#pageSize` | How many notes are on one page of a list or a grid |  |
| `#expanded` | How many levels of a list are open |  |

### Boards

The values are in [The grouping of a board](Note%20types/Collections.md?bookmark=the-grouping-of-a-board), [Cards](Note%20types/Collections.md?bookmark=cards) and [Labels of a board](Note%20types/Collections.md?bookmark=labels-of-a-board).

| Name | Meaning | Marks |
| --- | --- | --- |
| `#status` | On a card: its column on the board |  |
| `#board:groupBy` | The attribute whose values are the columns of the board |  |
| `#board:showInbox` | The board has a column for the notes without a value. |  |
| `#board:hideAddColumn` | The board doesn't show its button for a new column. |  |
| `#board:columnWidth` | The width of the columns |  |
| `#board:sortColumns` | The order of the cards |  |
| `#board:sortColumnsDescending` | This order is reversed. |  |
| `~board:cardRedirectTo` | On a card: the note that a click opens instead of the card |  |

### Calendars

The values are in [Calendars](Note%20types/Collections.md?bookmark=calendars). Those of the last four rows are in [The title of an event](Calendars%2C%20tasks%20and%20reminders.md?bookmark=the-title-of-an-event) and [Labels with other names](Calendars%2C%20tasks%20and%20reminders.md?bookmark=labels-with-other-names). The other labels of a single event are in [Events](#events).

| Name | Meaning | Marks |
| --- | --- | --- |
| `#calendar:view` | The view of the calendar, such as a week or a month |  |
| `#calendar:initialDate` | The date at which the calendar opens |  |
| `#calendar:hideWeekends` | The calendar leaves out Saturdays and Sundays. |  |
| `#calendar:weekNumbers` | The calendar shows the numbers of the weeks. |  |
| `#calendar:hideRoutineEvents` | Some views leave out the events that repeat on most days of the week. |  |
| `#calendar:slotDuration` | The time that one row of the day or the week stands for |  |
| `#calendar:slotLabelInterval` | The time between two labels of these rows |  |
| `#calendar:title` | On an event: the attribute that has its title |  |
| `#calendar:titleTemplate` | On an event: its title, computed for each date on which it repeats |  |
| `#calendar:displayedAttributes` | On an event: the attributes that it shows below its title |  |
| `#calendar:startDate`, `#calendar:endDate`, `#calendar:startTime`, `#calendar:endTime`, `#calendar:recurrence` | On an event: the name of the label that the calendar reads instead of `#startDate`, `#endDate`, `#startTime`, `#endTime` or `#recurrence` |  |

### Geo maps

The values are in [Places on the map](Note%20types/Collections.md?bookmark=places-on-the-map), [Maps over an image](Note%20types/Collections.md?bookmark=maps-over-an-image) and [Labels of a geo map](Note%20types/Collections.md?bookmark=labels-of-a-geo-map).

| Name | Meaning | Marks |
| --- | --- | --- |
| `#geolocation` | On a note: its position on a world map |  |
| `#geoShape` | On a note: a line, an area or a circle on a world map |  |
| `#mapPosition` | On a note: its position on a map over an image |  |
| `#mapShape` | On a note: a line, an area or a circle on a map over an image |  |
| `~map:image` | The image over which the map is drawn, instead of a world map | can be disabled |
| `#map:imageBounds` | The coordinates of two corners of this image |  |
| `#map:style` | The look of the world map | can be disabled |
| `#map:darkStyle` | The titles on the map are light, for dark tiles or a dark image. |  |
| `#map:scale` | The map shows a scale. |  |
| `#map:hideLabels` | The map doesn't show the titles of the notes. |  |
| `#map:cluster` | The map shows markers that are close together as one. |  |

### Presentations

The values are in [Presentations](Note%20types/Collections.md?bookmark=presentations).

| Name | Meaning | Marks |
| --- | --- | --- |
| `#presentation:theme` | The look of the slides |  |
| `#slide:background` | On a slide: its background |  |

### Task lists

The values are in [Task lists](Note%20types/Collections.md?bookmark=task-lists). The labels of a single task are in [Tasks](#tasks).

| Name | Meaning | Marks |
| --- | --- | --- |
| `#tasks:groupBy` | The groups of the open tasks |  |
| `#tasks:sortBy` | The order of the open tasks in a group |  |

## Events and tasks

The page [Calendars, tasks and reminders](Calendars%2C%20tasks%20and%20reminders.md) describes these labels and their values.

### Events

A note with a `#startDate` is an [event](Calendars%2C%20tasks%20and%20reminders.md?bookmark=events) of the calendar above it.

| Name | Meaning | Marks |
| --- | --- | --- |
| `#startDate`, `#endDate` | The first and the last day |  |
| `#startTime`, `#endTime` | The time of the start and of the end |  |
| `#recurrence` | How the event [repeats](Calendars%2C%20tasks%20and%20reminders.md?bookmark=recurrence) |  |
| `#recurrenceException` | A date that the series [skips](Calendars%2C%20tasks%20and%20reminders.md?bookmark=skipped-and-moved-dates) | several |

### Tasks

The [tasks](Calendars%2C%20tasks%20and%20reminders.md?bookmark=tasks) are the children of a Task List.

| Name | Meaning | Marks |
| --- | --- | --- |
| `#taskState` | The [state](Calendars%2C%20tasks%20and%20reminders.md?bookmark=task-states) of the task |  |
| `#taskCompletedDate` | When the task was completed |  |
| `#dueDate`, `#dueTime` | The day and the time when the task is due |  |
| `#taskPriority` | The priority of the task |  |
| `#taskRecurrence` | How the task [repeats](Calendars%2C%20tasks%20and%20reminders.md?bookmark=repeating-tasks) |  |
| `#taskSeries` | On a repeating task with notifications about its due date, after this date has [moved](Calendars%2C%20tasks%20and%20reminders.md?bookmark=repeating-tasks): the start and the rule from before the first move and from after the last one, so that a notification that the user already answered doesn't come again | own, Trilium |

### Task states

A child of the built-in note `_taskStates` [defines a state](Calendars%2C%20tasks%20and%20reminders.md?bookmark=defining-a-state) for tasks and for the to-do lists of text notes.

| Name | Meaning | Marks |
| --- | --- | --- |
| `#stateId` | The identifier of the state in tasks and to-do items |  |
| `#markdownSymbol` | The character for the state in a Markdown task list |  |
| `#isCompleted` | Whether the state completes a task |  |
| `#isHidden` | Whether Trilium leaves the state out of its menus |  |

### Reminders

[Reminders](Calendars%2C%20tasks%20and%20reminders.md?bookmark=reminders) describes the notifications of events and tasks, and their [options](Calendars%2C%20tasks%20and%20reminders.md?bookmark=options-of-a-reminder). The labels that start with `reminder` belong to events and to reminders with a date of their own, and those that start with `due` to the due dates of tasks.

| Name | Meaning | Marks |
| --- | --- | --- |
| `#reminder`, `#due` | The notifications of the event or task, or a [reminder with its own date](Calendars%2C%20tasks%20and%20reminders.md?bookmark=a-reminder-with-its-own-date) | several, can be disabled |
| `#reminder:notifyBeforeStart`, `#due:notifyBeforeStart` | How long before the start or the due date the notification comes | several, can be disabled |
| `#reminder:notifyBeforeEnd` | How long before the end of the event a notification comes | several, can be disabled |
| `#reminder:priority`, `#due:priority` | The priority of the notification | can be disabled |
| `#reminder:snooze`, `#due:snooze` | The delay that Trilium proposes when the user snoozes the notification | can be disabled |
| `#reminder:askForReschedule`, `#due:askForReschedule` | Trilium asks for a new date when the user dismisses the notification. | can be disabled |
| `#reminder:trackOngoingProgress` | No effect | can be disabled |
| `#reminder:description`, `#due:description` | The text of the notification | can be disabled |
| `#notificationGroup` | The text before the title of the note in its notifications | can be disabled |
| `#reminder:state`, `#reminder:activated`, `#reminder:mark` | What Trilium [records](Calendars%2C%20tasks%20and%20reminders.md?bookmark=writing-a-reminder) about the notifications of the note | several, Trilium |

## Origin of a note

Trilium writes these labels when it creates a note from something else, and shows them to the user. A program that imports notes can use them in the same way. The tags and properties of an imported note become labels that are named after them. Most of these names have no meaning for Trilium.

| Name | Value | Meaning | Marks |
| --- | --- | --- | --- |
| `#originalFileName` | Text | The name of the file from which the content came. It usually has the extension of the file, which the title of the note often lacks. Trilium recognizes an [Excalidraw library](Note%20types/Canvas.md?bookmark=library-files) by it. For a [PDF that was changed in Trilium](Note%20types/Files%20and%20images.md?bookmark=pdf-documents), it is the title of the note. |  |
| `#clipType` | `clippings`, `page`, `note`, `tabs`, `file`, `share` | What the Web Clipper saved. `share` means that the user shared something with Trilium from another app. The Web Clipper adds new content from a page to the note that has the same `#pageUrl` and `#clipType`. |  |
| `#pageUrl` | URL | The address of the saved page |  |
| `#pageDescription`, `#pageAuthor` | Text | The description and the author of the saved page |  |
| `#publishedDate`, `#modifiedDate` | Date | When the saved page was published and last changed |  |
| `#sentFromSender` | Flag | On an image note: another program sent the picture through the API for the app Trilium Sender. Text notes from there don't have the label. |  |
| `#meetingRecording` | Flag | The note has the [transcript](Note%20types/Files%20and%20images.md?bookmark=transcripts) of a meeting. | any value |
| `#oneNotePageId`, `#oneNoteSectionId` | Text | The ID that the page or the section had in OneNote |  |
| `#oneNoteImportFailed` | Flag | The import from OneNote couldn't read this part. |  |
| `~annotates` | A note | On a [handwriting note](Note%20types/Handwriting.md): the note with the PDF file over which the user writes | Trilium |
| `#annotatedAttachment` | An attachment ID | Beside `~annotates`: the PDF file is this attachment of the note. | Trilium |

## Links in the content

Trilium derives these attributes from the content of the note, and updates them when it saves the content: see [Derived attributes](Note%20types/Links%20and%20embeds.md?bookmark=derived-attributes).

| Name | Meaning | Marks |
| --- | --- | --- |
| `~internalLink` | The content has a link to this note. | several, Trilium |
| `~imageLink` | The content shows the picture of this note. | several, Trilium |
| `~includeNoteLink` | The content embeds this note. | several, Trilium |
| `~relationMapLink` | The relation map shows this note. | several, Trilium |
| `#internalBookmark` | The content has an anchor with this name. | several, Trilium |

## Sharing

A note is public when it is below the built-in note `_share`: see [Shared notes](Built-in%20notes.md?bookmark=shared-notes). These attributes change its page. None of them publishes a note.

On a shared page, an [inherited](Attributes.md?bookmark=inheritance) attribute only counts when the note that has it is `_share` or a shared note. This also applies to the attributes of other sections, such as `#fullContentWidth`. The exceptions are `#shareCredentials` and `#shareHiddenFromTree`, and the labels `#viewType`, `#iconClass` and `#subtreeHidden` of a [built-in template](Built-in%20notes.md?bookmark=built-in-templates).

### Shared pages

| Name | Value | Meaning | Marks |
| --- | --- | --- | --- |
| `#shareAlias` | Text | The address of the page is `/share/<alias>`, and `/share/<noteId>` leads to it. The alias must not be the ID of a shared note. When several notes have the same alias, only the label with the earliest `utcDateModified` counts, or with the same date, the one whose `attributeId` comes first. The pages of the other notes keep the address with their ID. | own |
| `#shareCredentials` | `<user>:<password>`, in clear text | Visitors must enter this user name and password. With several, each of them opens the page. The label is usually inheritable, because images and the notes below are separate pages. | several |
| `#shareRoot` | Flag | The address of the page is `/share/`, and `/share/<noteId>` leads to it. Give this label to one note only: with several, the addresses of all of them lead to the same page. | any value, own |
| `#shareIndex` | Flag | On a text or Markdown note that isn't empty: below its content, the page lists all notes whose parent is `_share`. | any value |
| `#shareHiddenFromTree` | Flag | The navigation doesn't list the page, but its address works. |  |
| `#shareExternalLink` | URL | The navigation leads to this address instead of the page, and so does `/share/<noteId>`. |  |
| `#shareRaw` | Flag | The address returns the content alone, without a page around it. | can be disabled |
| `#shareDescription` | Text | The description of the page for search engines and in lists |  |
| `#shareDisallowRobotIndexing` | Flag | The page asks search engines not to list it. | any value |
| `#shareOmitDefaultCss` | Flag | The page doesn't have the built-in styles. |  |
| `~shareCss` | A CSS note | Styles for the page | several |
| `~shareJs` | A JavaScript note | A script that runs in the browser of the visitor | several, can be disabled |
| `~shareHtml` | An HTML note | HTML that Trilium inserts into the page | several, can be disabled |
| `#shareHtmlLocation` | `head:start`, `head:end`, `body:start`, `body:end`, `content:start`, `content:end` (default) | On the target of `~shareHtml`: where the HTML goes. `head`, `body` and `content` alone mean the end. With another value, the HTML doesn't appear. |  |
| `~shareTemplate` | A code note with the MIME type `application/x-ejs` | A template in the language EJS that replaces the built-in page. It runs on the server, and only when the user allows backend scripts. | can be disabled |
| `~shareFavicon` | An image note | The icon of the page in the browser |  |
| `~shareLogo` | An image note | The logo of the page |  |

The targets of these relations must be shared too, because a page can only use shared notes. `#shareHiddenFromTree` keeps them out of the navigation.

### Shared sites

Trilium reads these attributes from the topmost shared note above the page.

| Name | Value | Meaning | Marks |
| --- | --- | --- | --- |
| `#shareRootLink` | URL | The address to which the logo leads. Without it, this is the topmost shared note. |  |
| `#shareLogoWidth`, `#shareLogoHeight` | Numbers above 0, defaults `53` and `40` | The proportions of the logo. Its width on the page doesn't depend on these labels. |  |
| `#shareOpenGraphURL` | URL | The address of the site for previews in other services (`og:url`) |  |
| `#shareOpenGraphDomain` | Text | The domain for these previews (`twitter:domain`) |  |
| `#shareOpenGraphColor` | Color | The color of the site in browsers and previews (`theme-color`) |  |
| `#shareOpenGraphImage` | URL | The image for these previews (`og:image`). A relative address is relative to `#shareOpenGraphURL`. |  |
| `~shareOpenGraphImage` | An image note | The same, as a note. When both are present, the relation counts. |  |

## Scripts

These attributes start [scripts](Note%20types/Code%20notes.md?bookmark=scripts), or change how a script runs.

The values are in [What starts a script](Note%20types/Code%20notes.md?bookmark=what-starts-a-script).

| Name | Meaning | Marks |
| --- | --- | --- |
| `#run` | When Trilium runs the script | several, can be disabled |
| `#runAtHour` | The hour in which Trilium runs the script | several |
| `#runOnInstance` | The installation on which Trilium runs the script | several |
| `#widget` | The frontend script returns a widget, which Trilium shows as a part of the interface. | any value, can be disabled |
| `#disableInclusion` | On a child of a script: it isn't one of the [modules](Note%20types/Code%20notes.md?bookmark=child-notes-as-modules) of the script. | any value, own |
| `#notificationChannel` | The script sends notifications to another service. | any value, own, can be disabled |
| `~configWidget` | On a script with `#notificationChannel`: its settings page | own, can be disabled |
| `~renderNote` | On a [render note](Note%20types/Other%20note%20types.md?bookmark=render-notes): the note that it runs and shows | several, can be disabled |
| `#webViewSrc` | On a [web view](Note%20types/Other%20note%20types.md?bookmark=web-views): the address of the page that it shows | can be disabled |

No other page has the values of these attributes:

| Name | Value | Meaning | Marks |
| --- | --- | --- | --- |
| `#customRequestHandler` | A regular expression, such as `create-note` | The backend script answers the requests to addresses below `/custom/`. The expression must match the whole path after `/custom/`, with or without a slash at its end. | own, several, can be disabled |
| `#customResourceProvider` | A regular expression, such as `fonts/title.woff2` | The same, but Trilium answers with the content of the note. | own, several, can be disabled |
| `#executeButton` | Flag, or the text of the button | A JavaScript or SQL note shows a button that runs it. |  |
| `#executeTitle` | Text | The text of this button. It counts instead of the value of `#executeButton`. | can be translated |
| `#executeDescription` | Text | The tooltip of this button. The button also appears when only `#executeDescription` is present. | can be translated |
| `#secret` | Text | The name of a secret that the backend script reads. The secret itself is in the [table `keyring`](Tables.md?bookmark=local-tables). | own, several |

The following relations point to a backend script note. Trilium runs the script when the event happens to the note that has or inherits the relation. All eleven relations have the marks _several_ and _can be disabled_.

| Name | Event |
| --- | --- |
| `~runOnNoteCreation` | The note is created. |
| `~runOnChildNoteCreation` | A child of the note is created. |
| `~runOnNoteTitleChange` | The title changes, or the note is created. |
| `~runOnNoteContentChange` | The content changes. |
| `~runOnNoteChange` | The note is created, or its title, type, content or another property changes. |
| `~runOnNoteDeletion` | The note is deleted. |
| `~runOnBranchCreation` | The note gets a branch. |
| `~runOnBranchChange` | The note gets a branch, or one of its branches changes. |
| `~runOnBranchDeletion` | A branch of the note is deleted. |
| `~runOnAttributeCreation` | The note gets an attribute. |
| `~runOnAttributeChange` | The note gets an attribute, or one of its attributes changes or is deleted. |

## Themes and icons

[Fonts and themes](Note%20types/Other%20note%20types.md?bookmark=fonts-and-themes) and [Icon packs](Note%20types/Other%20note%20types.md?bookmark=icon-packs) describe the notes that have these labels.

| Name | Meaning | Marks |
| --- | --- | --- |
| `#appCss` | Trilium loads this CSS note into its interface. | any value |
| `#appTheme` | The CSS note is a theme with this ID. | own |
| `#appThemeBase` | The built-in theme on which the theme is based |  |
| `#customFont` | The user can choose this font file in the settings. | any value |
| `#iconPack` | The note is an icon pack with this prefix. | can be disabled |

## Launch bar and built-in notes

These names appear on the [built-in notes](Built-in%20notes.md) and on the user's own launchers. [Launchers](Built-in%20notes.md?bookmark=launchers) has the values, and describes how to write a launcher.

| Name | Meaning | Marks |
| --- | --- | --- |
| `#launcherType` | What the launcher does |  |
| `~target` | The note that the launcher opens |  |
| `~hoistedNote` | The note that Trilium hoists first |  |
| `~script` | The script that the launcher runs | can be disabled |
| `#scriptInLauncherContent` | The launcher runs its own content instead. | can be disabled |
| `~widget` | The script that returns the content of the launcher | can be disabled |
| `#command` | The [command](Built-in%20notes.md?bookmark=commands-and-widgets) that the launcher runs |  |
| `#builtinWidget` | The [widget](Built-in%20notes.md?bookmark=commands-and-widgets) that the launcher shows |  |
| `#baseSize` | On a spacer: its size |  |
| `#growthFactor` | On a spacer: its part of the free space in the launch bar |  |
| `#desktopOnly` | The launcher isn't shown on a phone. |  |
| `#searchMonthNote`, `#sqlConsoleMonthNote`, `#llmChatMonthNote` | On a month note: the month of the [unsaved searches, SQL consoles or AI chats](Built-in%20notes.md?bookmark=unsaved-searches-and-chats) below it | Trilium |

No other page has the values of these labels:

| Name | Value | Meaning | Marks |
| --- | --- | --- | --- |
| `#electronOnly`, `#serverOnly`, `#notInStandalone` | Flag | Trilium lists the settings page only in the desktop app, only outside the desktop app, or everywhere except in the standalone version and the mobile app. | Trilium |
| `#docName` | `hidden`, `share`, `user_hidden`, `task_states`, `task_state`, `system_state`, `launchbar_intro`, `launchbar_note_launcher`, `launchbar_script_launcher`, `launchbar_widget_launcher`, `launchbar_command_launcher`, `launchbar_spacer`, `launchbar_history_navigation`, `launchbar_quick_search` | On a note of the type `doc`: which built-in text it shows | can be disabled, Trilium |
| `#docUrl` | URL | On a page of the [in-app help](Built-in%20notes.md?bookmark=notes-that-are-not-in-the-database): the address of this page in the online documentation. On a note in the database, it has no effect. | can be disabled, Trilium |

## Export and printing

| Name | Value | Meaning | Marks |
| --- | --- | --- | --- |
| `#excludeFromExport` | Flag | An export leaves out the note and everything below it. | any value, own |
| `~docxTemplate` | A file note with a Word document | The document whose styles and page settings an export to Word uses |  |
| `#printLandscape` | Flag | The pages are wider than high. |  |
| `#printPageSize` | `A0`, `A1`, `A2`, `A3`, `A4`, `A5`, `A6`, `Legal`, `Letter` (default), `Tabloid`, `Ledger` | The size of the paper |  |
| `#printScale` | `0.1` to `2`, default `1` | The scale of the content |  |
| `#printMargins` | `default`, `none`, `minimum`, or `<top>,<right>,<bottom>,<left>` in millimeters | The margins. `default` means 20 mm, and `minimum` 5 mm. |  |
| `~printCss` | A CSS note | Styles for the printed note | several |

## Older forms

Trilium still reads these three names, but writes the newer ones:

| Name | Newer name | Marks |
| --- | --- | --- |
| `~boardCardRedirectTo` | `~board:cardRedirectTo` |  |
| `#shareExternal` | `#shareExternalLink`, which counts when both are present |  |
| `#reminder:notifyInAdvance` | `#reminder:notifyBeforeStart` | several, can be disabled |

A database can also have these names from earlier versions, which have no effect anymore:

| Name | Meaning in earlier versions |
| --- | --- |
| `#bookmarked` | The note was a bookmark. |
| `#bookZoomLevel` | A setting of an earlier grid of notes |
| `#fileSize` | The size of a file note, in bytes |
| `#calendar:color` | The color of an event, now `#color` |
| `#slide` | On the built-in template of a slide |
| `#toc`, `#hideHighlightWidget` | Whether the note showed its table of contents and its highlights |
| `#noteInfoWidgetDisabled`, `#linkMapWidgetDisabled`, `#revisionsWidgetDisabled`, `#noteRevisionsWidgetDisabled`, `#whatLinksHereWidgetDisabled`, `#similarNotesWidgetDisabled` | The note didn't show one of the panels at its side. |
| `#hoistedCssClass` | A CSS class for the window while the note was hoisted |
| `#shareTheme` | `light` or `dark`: the colors of a shared page |
| `#triliumChat`, `#triliumChatRoot` | Some of the [AI chats](Note%20types/AI%20chats.md?bookmark=the-earlier-ai-chat) of the versions 0.94 to 0.101, and the note above them |
| `#manualTransactionHandling` | The script opened its database transactions itself. |
| `~runOnNoteView` | A script that ran when the user opened the note |
| `~image` | The content showed this image note. A [note map](Note%20types/Other%20note%20types.md?bookmark=note-maps) of the type `rootLinks` still leaves out relations with this name. |
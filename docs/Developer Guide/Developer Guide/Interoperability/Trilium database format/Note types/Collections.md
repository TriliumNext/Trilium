# Collections
A collection shows its child notes in a view, for example as a table, a board, a calendar or a map. Its `type` is `book`, and it has [no content](../Content%20storage.md?bookmark=empty-and-missing-content). The `mime` is empty, or `text/html` in an [older form](../Note%20types.md?bookmark=older-forms), and a reader ignores it.

The data isn't in the collection itself, but in its child notes and in their [labels and relations](../Attributes.md). The collection only adds the settings of the view:

```mermaid
flowchart TD
    places["Places to visit<br/>type book, no content<br/>#viewType=table<br/>#label:day, #label:area"]
    places -- "position 10" --> colosseum["Colosseum<br/>#day=1<br/>#area=Ancient Rome"]
    places -- "position 20" --> vatican["Vatican Museums<br/>#day=2<br/>#area=Vatican"]
    places -. "attachment" .-> config["table.json<br/>the order and the width<br/>of the columns"]
```

| What | Where it is |
| --- | --- |
| The items | The children of the collection, in the [order of their branches](../Notes%20and%20branches.md?bookmark=the-order-of-children), and in some [views](#views) also the notes below them |
| The values of an item | The attributes of its note, its own ones and the [inherited](../Attributes.md?bookmark=inheritance) ones |
| The names and the types of the values | [Definitions](../Attributes.md?bookmark=definitions) that apply to the collection |
| The view, and the settings that the user can also enter by hand | Labels of the collection |
| The settings that only the interface writes | [An attachment](#the-configuration) of the collection |

A program that exports a board or a table needs the items, their values and the definitions. From the settings, it needs only the order of the columns.

The examples on this page are collections of Trilium's demo document, with some changes.

This statement gives the children of a collection with their own attributes. For the `+`, see [Index selection in large documents](../Reading%20a%20database.md?bookmark=index-selection-in-large-documents):

```sql
SELECT notes.noteId, notes.title, attributes.type, attributes.name, attributes.value
FROM branches
JOIN notes ON notes.noteId = branches.noteId AND +notes.isDeleted = 0
LEFT JOIN attributes ON attributes.noteId = notes.noteId AND +attributes.isDeleted = 0
WHERE branches.parentNoteId = :noteId AND +branches.isDeleted = 0
ORDER BY branches.notePosition, branches.utcDateModified, branches.rowid,
         attributes.utcDateModified, attributes.rowid;
```

A note that the user turned into a collection still has its earlier content. Trilium doesn't show it, but a program that copies or converts the note must keep it.

## Views

| View | `viewType` | Items | Configuration |
| --- | --- | --- | --- |
| [List](#lists-and-grids) | `list` | The children | None |
| [Grid](#lists-and-grids) | `grid` | The children | None |
| [Table](#tables) | `table` | The children, and the notes below them as nested rows | `table.json` |
| [Board](#boards) | `board` | The notes at all levels below | `board.json` |
| [Calendar](#calendars) | `calendar` | The notes at all levels below | `calendar.json` |
| [Geo map](#geo-maps) | `geoMap` | The notes at all levels below | `geoMap.json` |
| [Presentation](#presentations) | `presentation` | The children and their children | `presentation.json` |
| [Dashboard](#dashboards) | `dashboard` | The children | `dashboard.json` |
| [Task List](#task-lists) | `tasks` | The children | `tasks.json` |
| Search results | `searchPreview` | The results, only in a [saved search](Saved%20searches.md) | None |

### How the view is chosen

*   The [label](../Attributes.md) `viewType` names the view. It is case-sensitive. When it is missing or has another value, the collection is a grid.
*   The label is often inherited. A collection that the user created has the relation `~template` to a [built-in template](../Built-in%20notes.md?bookmark=built-in-templates), and [inherits](../Attributes.md?bookmark=inheritance) `#viewType` from it. The collection's own label takes precedence over the inherited one. Trilium adds it when the user chooses another view.
*   A [saved search](Saved%20searches.md) shows its results in the same views, with the same labels and the same configuration. Its default view is `searchPreview`.
*   Text notes and code notes with children have a view too, with the same label and the same configuration. [Handwriting notes](Handwriting.md), [SQL consoles](Code%20notes.md?bookmark=sql-consoles) and [icon packs](Other%20note%20types.md?bookmark=icon-packs) have none. Trilium shows the view below the content of the note, by default as a grid. The [flag](../Attributes.md?bookmark=values) `#hideChildrenOverview` turns it off. On a collection, the flag hides the items of a list or a grid, and has no effect on the other views.

This statement gives the view of each collection, from its own label, or else from its own template. When there are several labels, it takes the [first one](../Attributes.md?bookmark=several-attributes-with-the-same-name). An unknown value means a grid, and so does `searchPreview`. The statement reads only the attributes that the collection and its template have themselves. It finds neither a label nor a template that a parent note passes down, nor a label that the template itself inherits. For these, compute the [inheritance](../Attributes.md?bookmark=inheritance), in which a label from a parent note counts before the label of the template:

```sql
SELECT notes.noteId, notes.title, coalesce(
    (SELECT own.value FROM attributes AS own
     WHERE own.noteId = notes.noteId AND +own.isDeleted = 0
       AND own.type = 'label' AND own.name = 'viewType'
     ORDER BY own.utcDateModified, own.rowid LIMIT 1),
    (SELECT inherited.value FROM attributes AS template
     JOIN attributes AS inherited
         ON inherited.noteId = template.value AND +inherited.isDeleted = 0
         AND inherited.type = 'label' AND inherited.name = 'viewType'
     WHERE template.noteId = notes.noteId AND +template.isDeleted = 0
       AND template.type = 'relation' AND template.name IN ('template', 'inherit')
     ORDER BY template.utcDateModified, template.rowid,
              inherited.utcDateModified, inherited.rowid LIMIT 1),
    'grid') AS viewType
FROM notes
WHERE notes.type = 'book' AND +notes.isDeleted = 0 AND substr(notes.noteId, 1, 1) <> '_';
```

### The items

*   Where the table above says _at all levels_, the [statement for the tree](../Reading%20a%20database.md?bookmark=reading-the-tree) finds the notes when it starts at the collection. A note is one item, even when it has several branches below the collection.
*   The label `maxNestingDepth` limits the levels of a board, a calendar and a geo map, and the nested rows of a table. `0` means only the children, and `1` also their children. There is no limit without the label, with a negative number, or with a value that doesn't start with a number. Trilium reads only the whole number at the start of the value, so `1.9` means 1.
*   An [archived](../Attribute%20reference.md?bookmark=state-and-look-of-a-note) note isn't an item, and neither is a note that the collection reaches only through archived notes. The flag `#includeArchived` on the collection adds them. A presentation always shows them.
*   A saved search below a collection can be an item, but its results aren't items. When the collection itself is a saved search, its items are the results, without the notes below them. A board is the exception: it also has the notes below the results.
*   A note with the label `#template`, its own or an inherited one, is never an item of a board or a calendar. Such a note is a [template for new items](#templates-for-new-items).

### The configuration

The settings that only the interface writes are in an [attachment](../Content%20storage.md?bookmark=attachments) of the collection:

| Column | Value |
| --- | --- |
| `role` | `viewConfig` |
| `title` | The value of `viewType`, followed by `.json`, such as `geoMap.json` |
| `mime` | `application/json` |
| Content | One JSON object, as text |

*   The attachment is optional, and so is every field in it, unless its description says something else. Without the attachment, Trilium shows the view with its default settings. Trilium writes it at the first change, and for a table, a board, a geo map, a presentation and a dashboard usually already when the user opens the collection.
*   A collection can have an attachment for each view that it ever had. Only the attachment of the current view counts, and Trilium keeps the others.
*   The title and the role must match exactly. When the attachment is [protected](../Protected%20notes.md), its title is encrypted, so a reader must decrypt it first. With a MIME type that isn't [text](../Content%20storage.md?bookmark=text-and-binary-content), Trilium ignores the content. A writer adds one attachment for a view, not more. If there are several when the user opens the collection, Trilium uses the one with the lowest `position` and deletes the others. With equal positions, the order in which SQLite returns the rows decides.
*   The content must be a JSON object, and every field must have the type that the tables below give. With empty content, with invalid JSON or with a field of another type, the view might stay blank, and Trilium doesn't repair it. A program that has nothing to configure leaves the attachment out.
*   When a program changes a configuration, it keeps all unknown fields. Trilium does the same with fields at the top level, except in `dashboard.json`.
*   The JSON is one line without white space. The examples on this page have line breaks only for reading.

### Labels of all views

| Label | Value | Without the label |
| --- | --- | --- |
| `viewType` | See [Views](#views) | `grid`, or `searchPreview` in a saved search |
| `includeArchived` | Flag: archived notes are items too | They aren't |
| `maxNestingDepth` | A whole number from 0: see [The items](#the-items) | All levels |
| `readOnly` | Flag: the user can't change the view or the items in it | They can |
| `subtreeHidden` | Flag: the note tree doesn't show the children | It does |
| `hidePromotedAttributes` | Flag: Trilium doesn't show the [fields](../Attributes.md?bookmark=fields) of the collection note above the view | It does |

These labels and the labels of the views below can also be inherited. A flag is on with every value except `false`. When Trilium can't use a value, it uses the default, unless this page says something else. Many collections also have the label `collection`. It has an effect only on the built-in templates, so a reader can ignore it.

### Templates for new items

When the user adds a card to a board or an event to a calendar, Trilium offers a choice of note types and templates. Two fields of `board.json` and `calendar.json` have these choices:

| Field | Type | Meaning |
| --- | --- | --- |
| `templates` | Array of strings | The choices, in their order. When it is missing or empty, the defaults of the view apply. |
| `template` | String | The choice that the user made last |

A choice has one of two forms:

*   `type:<type>:<mime>` is an empty note of this [type](../Note%20types.md), such as `type:text:text/html`. The MIME type can be empty, as in `type:webView:`.
*   `template:<noteId>` is a [template](../Attributes.md?bookmark=templates), such as `template:UeftwuVJC8Jq`. When the user creates a new template in the properties of the collection, Trilium adds it as a child of the collection, with a label `#template` of its own.

A reader ignores an unknown choice, and a template whose note doesn't exist. The default of a calendar is `type:text:text/html`. The defaults of a board are `type:text:text/html`, `type:code:text/x-markdown`, `type:canvas:application/json` and `type:spreadsheet:application/json`.

### Attributes on cards and events

The field `promotedAttributes` of `board.json` and `calendar.json` is an array. It names the attributes that Trilium shows on each card or event, in their order:

```json
{
    "promotedAttributes": [
        {"name": "location"},
        {"name": "price", "hidden": true}
    ]
}
```

*   `name` is the name of a [defined](../Attributes.md?bookmark=definitions) label or relation, without `label:` or `relation:`. Trilium uses the inheritable definitions that apply to the collection, and all definitions that apply to the items, even those without `promoted`. A name without such a definition is ignored.
*   `hidden` is `true` for an attribute that Trilium doesn't show. It is missing for the others.
*   A board also shows the defined attributes that aren't in the array, after the others: first the ones that the collection defines, and then the ones that only its cards define. A calendar doesn't show them.
*   A board never shows the attribute by which it is [grouped](#the-grouping-of-a-board). An entry for it has an effect only when the user groups the board by another attribute.
*   When a card of a board shows an attribute with the type `date`, `datetime` or `time`, the value must have the [form of this type](../Attributes.md?bookmark=definitions). With text that Trilium can't read, such as `soon`, or `9:30` for a time, the window stops responding as soon as the user opens the board.

## Lists and grids

A list and a grid show the children with their title and a preview of their content. They have no configuration, only labels:

| Label | Value | Without the label |
| --- | --- | --- |
| `pageSize` | How many notes are on one page, a whole number from 1 | `20` |
| `expanded` | Only for a list: how many levels of notes are open. An empty value means one level, a number means this many, and `all` means all. | All notes are closed |

For example, a list with the labels `#viewType=list`, `#expanded=2` and `#pageSize=50` shows 50 notes on a page, each with its children and with the children of these.

A list, a grid and a Task List leave out a child that is the target of a relation [`~imageLink` or `~includeNoteLink`](Links%20and%20embeds.md?bookmark=derived-attributes) of the note with the view, its own one or an inherited one. A text note already shows such a child in its content.

The view `searchPreview` of a saved search has the same `#pageSize`. Without the label, the [option](../Option%20reference.md?bookmark=search-and-shared-pages) `searchResultsPageSize` applies.

## Tables

A table has a row for each child and a column for each definition:

| Note | Position | Attributes |
| --- | --- | --- |
| _Places to visit_ |  | `#viewType=table`  <br>`#label:day="promoted,alias=Day,single,number"` (inheritable)  <br>`#label:ticket="promoted,alias=Ticket (€),single,number"` (inheritable)  <br>`#label:booked="promoted,alias=Booked,single,boolean"` (inheritable)  <br>`#label:area="promoted,alias=Area,single,text"` (inheritable) |
| _Colosseum_ | 10 | `#day=1`, `#ticket=18`, `#booked=true`, `#area="Ancient Rome"` |
| _Vatican Museums_ | 20 | `#day=2`, `#ticket=20`, `#booked=true`, `#area=Vatican` |
| _Pantheon_ | 30 | `#day=3`, `#ticket=5`, `#booked=false`, `#area="Centro Storico"` |

The user moved the column _Area_, hid _Booked_ and sorted the table by the price. `table.json` has the result:

```json
{
    "tableData": {
        "columns": [
            {"title": "#", "width": 48, "visible": true},
            {"field": "noteId", "title": "Note ID", "width": null, "visible": false},
            {"field": "title", "title": "Title", "width": 400, "visible": true},
            {"field": "dateCreated", "title": "Created", "width": null, "visible": false},
            {"field": "dateModified", "title": "Modified", "width": null, "visible": false},
            {"field": "labels.area", "title": "Area", "width": 114, "visible": true},
            {"field": "labels.day", "title": "Day", "width": 65, "visible": true},
            {"field": "labels.ticket", "title": "Ticket (€)", "width": 100, "visible": true},
            {"field": "labels.booked", "title": "Booked", "width": 87, "visible": false}
        ],
        "sort": [
            {"column": "labels.ticket", "dir": "desc"}
        ]
    }
}
```

With this configuration, the table looks like this:

| # | Title | Area | Day | Ticket (€) |
| --- | --- | --- | --- | --- |
| 1 | Vatican Museums | Vatican | 2 | 20 |
| 2 | Colosseum | Ancient Rome | 1 | 18 |
| 3 | Pantheon | Centro Storico | 3 | 5 |

### Rows and cells

*   The rows are in the order of the children. When a child has children itself, these are nested rows below it, and so on for [all levels](#the-items). A note with several branches has a row for each of them.
*   The column `#` counts all rows from top to bottom, including the nested ones: 1, 2, 3 and so on.
*   A cell is the attribute of the row's note with the name of the column, its own one or an inherited one. How the value is written depends on the [type of the definition](../Attributes.md?bookmark=definitions).
*   In a column with `multi`, each value is an attribute of its own. The cell shows the note's own values first, by their `utcDateModified` from the earliest to the latest, and then the inherited ones.
*   A missing and an empty label are both an empty cell. After the user cleared a cell, the label is still there with an empty value. A cleared relation is deleted.
*   To fill a cell, a writer adds the attribute to the note of the row. The definition alone doesn't create it.

### Columns of a table

A table has a column for every definition that applies to the collection: its own ones, even when they aren't inheritable, and the inherited ones, in both cases including those without `promoted`. When a name is defined twice, the [first definition](../Attributes.md?bookmark=definitions) applies. A writer should still make a definition inheritable, because otherwise the notes of the rows don't show the attribute as a [field](../Attributes.md?bookmark=fields).

| Column | `field` | When `columns` doesn't have it |
| --- | --- | --- |
| The number of the row | Missing. The `title` is `#`. | At the end, visible |
| The title of the note | `title` | At the end, visible, 400 pixels wide |
| The ID and the two dates of the note | `noteId`, `dateCreated`, `dateModified` | Hidden |
| A label | `labels.<name>` | At the end, visible |
| A relation | `relations.<name>`. The cell shows the title of the target. | At the end, visible |

Without `columns`, the table begins with the number and the title. The definitions follow in the [order of the inheritance](../Attributes.md?bookmark=inheritance): first the collection's own definitions, by their `utcDateModified`, and then the inherited ones.

### Fields of the table configuration

| Field in `tableData` | Type | Meaning |
| --- | --- | --- |
| `columns` | Array | The columns, in their order |
| `columns[].field` | String | The column, as in the table above |
| `columns[].title` | String | The header that the user sees. It takes precedence over the `alias` of the definition. Without a `title`, the header is the alias, or the name when there is no alias. The value `#` marks the column with the number of the row. |
| `columns[].width` | Number or `null` | The width in CSS pixels. Trilium writes `null` only for a hidden column. For the default width, a writer leaves the field out: with `null`, a visible column is only 40 pixels wide. |
| `columns[].visible` | Boolean | Whether the user sees the column |
| `sort` | Array | How the rows are sorted. When it is missing or empty, they are in the order of the children. |
| `sort[].column` | String | A `field` |
| `sort[].dir` | String | `asc` or `desc` |

*   A writer lists the column `#` first, because a column that isn't listed comes after all the others. Trilium computes the width of this column itself.
*   A listed column without a definition is ignored, and Trilium removes it when the user opens the table. For this reason, a writer adds the definition together with the column.
*   When `sort` has several entries, **the last one is the main sort key**. The entry before it orders the rows that have the same value there, and so on. Empty cells come first with `asc` and last with `desc`.
*   For sorting, numbers are compared by their value, relations by the title of the target, and text without case. The options of a `select` are compared as text, not in the order of the definition. In a `boolean` column, everything except `true` counts as `false`, including an empty cell.
*   The order in `sort` applies to the rows below each parent separately, so a nested row stays below its parent. It only changes what the user sees: the positions of the children stay the same.

## Boards

A board has a column for each value of one label, and the notes with this value are the cards:

| Note | Position | Attributes |
| --- | --- | --- |
| _Trip planning_ |  | `#viewType=board`  <br>`#board:showInbox`  <br>`#label:status="promoted,alias=Status,single,select,options=To do;In progress;Done"` (inheritable) |
| _Book the flights_ | 10 | `#status="To do"` |
| _Rent a car_ | 20 | `#status="To do"` |
| _Plan the route_ | 30 | `#status="In progress"` |
| _Pick the dates_ | 40 | `#status=Done` |
| _Pack the camera_ | 50 |  |

The attachment `board.json`:

```json
{
    "columns": [
        {"value": "", "displayName": "Ideas"},
        {"value": "To do", "color": "#e64d4d", "limit": 5},
        {"value": "In progress", "icon": "bx bx-loader", "orderBy": "title"},
        {"value": "Done", "collapsed": true}
    ]
}
```

The board has four columns: _Ideas_ with the note _Pack the camera_, which has no status, and then _To do_, _In progress_ and _Done_.

### The grouping of a board

The label `board:groupBy` names the attribute whose values are the columns:

| `board:groupBy` | Groups by | Field of `board.json` with the columns |
| --- | --- | --- |
| Missing, `status` or `#status` | The label `status` | `columns` |
| `stage` or `#stage` | The label `stage` | `stageViewColumns` |
| `~assignee` | The relation `assignee`. The `~` is required. | `~assigneeViewColumns` |

*   Every grouping has its own list of columns. The lists of the groupings that the user chose earlier stay in `board.json`.
*   When the board groups by a relation, the value of a column is the ID of the target note, and its title is the title of this note.
*   An empty `board:groupBy` isn't the same as a missing one: the board then has no cards. A writer leaves the label out instead.

### Cards

*   A card is a note below the board that has a value for the grouping attribute, its own one or an inherited one. A note without a value isn't on the board, and an empty value is the same as none. A note with several values is one card, in the column of the [first value](../Attributes.md?bookmark=several-attributes-with-the-same-name).
*   With the flag `#board:showInbox`, the board also has the _inbox_: a first column with the children that have no value. When the inbox has the field `nested`, it also has the notes without a value at deeper levels.
*   Moving a card to another column changes the value. When the user removes a card from the board, Trilium deletes the label of the card. If the card inherits the label, Trilium gives the card an empty label of its own instead.
*   The relation `~board:cardRedirectTo` on a card names the note that Trilium opens when the user clicks the card.
*   The due date of a card is the label `dueDate`, as for a [task](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=tasks). The card shows it when the board has an inheritable definition of it, such as `#label:dueDate="promoted,alias=Due,single,date"`. The label `due` is something else: it makes Trilium notify the user of the due date.
*   The value of a card must be exactly the value of the column. Upper and lower case count. A writer must not write a value with a space at the start or at the end: such a card is in no column.

### Columns of a board

The columns can come from three sources:

1.  The options of the [definition](../Attributes.md?bookmark=definitions) of the grouping label, if its type is `select`
2.  The list of columns in `board.json`
3.  The values of the cards

A board has a column for every value from these sources, without the spaces at the start and at the end of the value. When the list in `board.json` has all these values, the columns are in the order of this list. Otherwise, the options come first, then the other columns of the list, and then the other values, in the order in which they first occur in the [tree](#the-order-of-cards). The inbox is always the first column.

Trilium writes the same columns, in the same order, into the definition and into `board.json`. A writer can leave out one of these two lists, or both. To give a column a color or another [field](#fields-of-the-board-configuration), it writes all the columns into `board.json`. When it writes both lists, they must have the same columns in the same order: when `board.json` has only some of the columns, Trilium removes the others from the definition at the next change of a column.

*   The definition is an inheritable label of the board itself. An option is [escaped](../Attributes.md?bookmark=definitions) there, but not in `board.json` and not on the card. For example, the column `Doing; now` is `Doing%3B now` in the definition.
*   The inbox is only in `board.json`, with an empty `value`. It stays there when the user turns `#board:showInbox` off.
*   If both lists are missing, the columns are the values of the cards, and Trilium creates the lists from them when the user first opens the board. When only one of the two is missing, Trilium creates it from the other one. If the board has a definition of its own without options, Trilium adds the options later, at the next change of a column.
*   Trilium doesn't write the definition when the board groups by a relation, when the board inherits the definition from another note, or when the definition has `multi` or a type other than `text` and `select`. The columns are then only in `board.json`.

### Fields of the board configuration

| Field of `board.json` | Type | Meaning |
| --- | --- | --- |
| `columns`, `<name>ViewColumns` | Array | The columns of one [grouping](#the-grouping-of-a-board), in their order |
| `templates`, `template` |  | [Templates for new items](#templates-for-new-items) |
| `promotedAttributes` |  | [Attributes on cards and events](#attributes-on-cards-and-events) |
| `filterQuery` | String | The [query](Saved%20searches.md?bookmark=the-query) to which the user narrowed the board. It hides cards on the screen, but they are still on the board. |

A column has these fields. Only `value` is required, and a column without it makes the whole board blank:

| Field | Type | Meaning |
| --- | --- | --- |
| `value` | String | The value of the grouping attribute. It is also the title of the column. |
| `id` | String | 12 random letters and digits. A [link to the column](Links%20and%20embeds.md?bookmark=internal-links) refers to it. A program must keep it. A writer can leave it out for a new column: Trilium adds it when the user copies a link to the column. |
| `icon` | String | The CSS classes of an icon, such as `bx bx-loader`. A column of a relation has the icon of its target note instead. |
| `color` | String | A CSS color |
| `limit` | Number | When the column has more cards than this, Trilium warns the user. |
| `orderBy` | String | The [order of the cards](#the-order-of-cards) |
| `descendingOrder` | `true` | The order that `orderBy` names is reversed |
| `collapsed` | `true` | The column is closed: only its title is visible |
| `keepCollapsed` | `true` | The user can open the column only temporarily: it closes again when they select another one. |
| `archived` | `true` | The column is only visible with `#includeArchived` |
| `displayName` | String | The title of the column. Trilium writes it only for the inbox, but a board that is grouped by a label shows it for every column that has it. Without it, the title of the inbox is _Inbox_, in the language of the interface. A board that is grouped by a relation ignores the field, and the title of its inbox is `[missing note]`. |
| `nested` | Boolean | Only for the inbox: it also has the notes without a value below the children |

A field that has no effect is left out. In a boolean field, `false` means the same as a missing field.

### The order of cards

Without a setting, the cards of a column are in the order of the tree: the children by their [position](../Notes%20and%20branches.md?bookmark=the-order-of-children), and each note after the notes below it.

The field `orderBy` of a column, or the label `board:sortColumns` for all columns that don't have the field, can name another order:

| Value | Order | Allowed in |
| --- | --- | --- |
| `title` | By the title | Both |
| `creationDate` | By the date when the note was created | Both |
| `attr:<name>` | By the [first value](../Attributes.md?bookmark=several-attributes-with-the-same-name) of the label with this name, or of the relation if the name is [defined](../Attributes.md?bookmark=definitions) as one | Both |
| `manual` | The order of the tree, whatever `board:sortColumns` is | `orderBy` |
| `default` | The order that `board:sortColumns` names, as without the field | `orderBy` |
| Another value | The order of the tree |  |

*   `descendingOrder` reverses only the order that the `orderBy` of the same column names, and has no effect on a column with the order of `board:sortColumns`. The flag `#board:sortColumnsDescending` reverses the order of `board:sortColumns`. The order of the tree is never reversed.
*   Text is compared without case, and numbers in it are compared by their value: `Task 9` comes before `Task 10`. When the definition has the type `number`, `date`, `datetime` or `time`, the values are compared as numbers or times, and with the type `color` by their hue. A value that can't be read then counts as missing. The options of a `select` are in the order of the definition, and a relation is compared by the title of its target.
*   A note without a value comes last in both directions. A label with the type `boolean` is an exception: a missing one counts as `false`, and every value except `false` as `true`. An empty value therefore counts as `true` here, although its [field](../Attributes.md?bookmark=fields) shows it as `false`. Notes with equal values, and those without a value, are in the order of their creation, the earliest first, in both directions.

### Labels of a board

| Label | Value | Without the label |
| --- | --- | --- |
| `board:groupBy` | See [The grouping of a board](#the-grouping-of-a-board) | `status` |
| `board:showInbox` | Flag: the board has an inbox | It has none |
| `board:sortColumns` | `title`, `creationDate` or `attr:<name>` | The order of the tree |
| `board:sortColumnsDescending` | Flag: this order is reversed | It isn't |
| `board:columnWidth` | `narrow`, `medium` or `wide` | `narrow` |
| `board:hideAddColumn` | Flag: the board doesn't show its button for a new column | It does |

## Calendars

A calendar shows the notes that have a start date. The dates, the times and the repetition of an event are labels of its note, which [Events](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=events) describes. This calendar also shows the location of an event:

| Note | Position | Attributes |
| --- | --- | --- |
| _Trip calendar_ |  | `#viewType=calendar`  <br>`#calendar:view=dayGridMonth`  <br>`#calendar:initialDate=2026-05-01`  <br>`#label:location="promoted,alias=Location,single,text"` (inheritable) |
| _Trip to Rome_ | 10 | `#startDate=2026-05-12`, `#endDate=2026-05-15`, `#color="#16a34a"` |
| _Colosseum tour_ | 20 | `#startDate=2026-05-13`, `#startTime=09:00`, `#location="Piazza del Colosseo"` |

The attachment `calendar.json` only has the attributes that the events show, and the choices for a new event:

```json
{
    "promotedAttributes": [
        {"name": "location"}
    ],
    "templates": ["type:text:text/html"]
}
```

It has no other fields than [`templates`, `template`](#templates-for-new-items) and [`promotedAttributes`](#attributes-on-cards-and-events). The other settings are labels:

| Label | Value | Without the label |
| --- | --- | --- |
| `calendar:view` | `timeGridDay`: a day. `timeGridWeek`: a week. `dayGridMonth`: a month. `multiMonthYear`: a year. `listMonth`: a list of the events of a month. | `dayGridMonth`. Trilium adds this label when the user opens the calendar. |
| `calendar:initialDate` | The date at which the calendar opens, as `2026-05-01`. With a value that isn't a date, the calendar stays blank. | Today |
| `calendar:hideWeekends` | Flag: the calendar has no Saturdays and Sundays | It has them |
| `calendar:weekNumbers` | Flag: the calendar shows the numbers of the weeks. They don't follow the option `firstWeekOfYear`, so they can differ from the [week notes](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=week-numbers) of a journal. | It doesn't |
| `calendar:hideRoutineEvents` | Flag: the month, the year and the list leave out timed events that repeat on 4 or more days a week on average. With `INTERVAL=2` in the [recurrence rule](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=recurrence), each day counts as half a day. | They show them |
| `calendar:slotDuration` | The length of time that one row of a day or a week stands for, as `HH:MM:SS`, from `00:01:00` to `24:00:00` | `00:15:00` |
| `calendar:slotLabelInterval` | How often these rows have a label, in the same form | `01:00:00` |

*   The first day of the week is the [option](../Options.md) `firstDayOfWeek`, not a label.
*   Other labels whose names start with `calendar:` are about the events, not about the view. They give an event [dates from other labels](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=labels-with-other-names), or change [its title and the attributes below it](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=the-title-of-an-event).
*   A calendar with the flag `#calendarRoot` or `#workspaceCalendarRoot` is the root of a [journal](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=day-notes), and shows the day notes and their children instead of events.

## Geo maps

A geo map shows the notes that have a position on the map. This one has a marker, a line and a track:

| Note | Position | Attributes |
| --- | --- | --- |
| _Sights_ |  | `#viewType=geoMap` |
| _The Colosseum, Rome, Italy_ | 10 | `#geolocation="41.89024211851462, 12.492263083403595"` |
| _Via Sacra_ | 20 | `#geoShape="line:41.890842,12.490163 41.892203,12.487159 41.892943,12.484831"`, `#color="#ea580c"` |
| _Walk_, of the type `file` and the MIME type `application/gpx+xml` | 30 | `#originalFileName=Walk.gpx` |

The attachment `geoMap.json` has the part of the map that the user saw last:

```json
{
    "view": {
        "center": {"lat": 41.8912, "lng": 12.4886},
        "zoom": 15.5
    }
}
```

### Places on the map

The same note can have a marker, a shape and a track. A note without any of them isn't on the map.

| On the map | Stored in | Value |
| --- | --- | --- |
| A marker | The label `geolocation` | `<latitude>,<longitude>` |
| A shape | The label `geoShape` | One of the next table |
| A track | The content of a [file note](Files%20and%20images.md?bookmark=files) with the MIME type `application/gpx+xml` | A GPX file |

| Shape | Value of `geoShape` |
| --- | --- |
| Line | `line:` and 2 or more points |
| Area | `polygon:` and 3 or more points. The first point isn't repeated at the end. A rectangle is an area with 4 points. |
| Circle | `circle:`, the center, a space, and the radius in meters, such as `circle:3.869886,12.744141 975040.2` |

*   Coordinates are decimal degrees with a point, as GPS devices give them (WGS 84). The latitude comes first. North and east are positive.
*   Between the two numbers of `geolocation`, spaces are allowed, and Trilium writes none. Inside a point of a shape, a space isn't allowed, because spaces separate the points.
*   Trilium writes the points of a shape with up to 6 decimals and the radius with up to one. More are allowed.
*   A position that a reader can't parse counts as missing, and so does an empty label. Trilium leaves an empty label when the user takes a note off the map.
*   The map shows the tracks, the routes and the waypoints of a GPX file, that is, the elements `trk`, `rte` and `wpt`. Each segment of a track and each route is a line, and each waypoint is a marker. A track and a route also have a marker at their start and at their end. The title of a track, a route or a waypoint is the text of its element `name`. Without a name, a track or a route has the title of the note. Nothing else in the file has an effect on the lines and the markers, for example a color, a height or a time.
*   The look of the marker, the shape or the track comes from the labels `color` and `iconClass` of the note. The default color is `#2A81CB`.

### Fields of the map configuration

| Field of `geoMap.json` | Type | Meaning |
| --- | --- | --- |
| `view` | Object | The part of the world map that the user saw last. Without it, Trilium shows all markers. A map that has only shapes and tracks then opens at latitude 20, longitude 0 and zoom 2. |
| `view.center.lat`, `view.center.lng` | Number | The center, in degrees. `lat` is from -90 to 90, and `lng` from -180 to 180. |
| `view.zoom` | Number | The zoom, from 2 to 22. Decimals are allowed. A smaller number counts as 2. In `imageView`, the zoom starts at 0. |
| `imageView` | Object | The same fields, for a [map over an image](#maps-over-an-image) |

At the zoom 0, the world is 512 CSS pixels wide, and each step of 1 doubles it. For the same view, a program whose world has 256 pixels at 0, such as Leaflet, uses a number that is 1 higher.

### Labels of a geo map

| Label | Value | Without the label |
| --- | --- | --- |
| `map:style` | How the world looks: the name of a [built-in style](#styles-of-the-map), or the address of a server with map tiles | `versatile-colorful-eclipse`. An unknown name means this style too. |
| `map:darkStyle` | Flag: the tiles or the image are dark, so the titles are light | The titles are dark, except over a built-in style that is dark itself |
| `map:scale` | Flag: the map has a scale | It has none |
| `map:hideLabels` | Flag: the map doesn't show titles | It does |
| `map:cluster` | Flag: markers that are close together become one | They don't |

### Styles of the map

*   **The built-in styles** are `openstreetmap`, `versatiles-colorful`, `versatiles-eclipse`, `versatile-colorful-eclipse`, `versatiles-graybeard`, `versatiles-shadow`, `versatile-graybeard-shadow` and `versatiles-neutrino`. Two of the names begin with `versatile-`, without an `s`.
*   **An address** starts with `http://` or `https://`, and has the placeholders `{z}`, `{x}` and `{y}`, or `{quadkey}`. An example is `https://tiles.example.org/{z}/{x}/{y}.png`.
*   When the user goes back from an image to a world map, or from an address to a built-in style, Trilium replaces the attribute with `~disabled:map:image` or `#disabled:map:style`. The new attribute has the same value and [no effect](../Attributes.md?bookmark=disabled-attributes).

### Maps over an image

The relation `~map:image` of the collection points to an [image note](Files%20and%20images.md?bookmark=images). The map then shows this picture instead of the world. If the target is an SVG image or a note without a picture, Trilium shows a message instead of the map. The notes have other labels here:

| Label | On | Value |
| --- | --- | --- |
| `mapPosition` | An item | A marker: `<x>,<y>` |
| `mapShape` | An item | A shape, in the form of `geoShape`, with `<x>,<y>` for each point. The radius has the unit of the coordinates. |
| `map:imageBounds` | The collection | The coordinates of two corners of the picture: `<left>,<top> <right>,<bottom>` |

*   Without `map:imageBounds`, the coordinates are the pixels of the picture. `0,0` is the top left corner, and `y` grows downward. The same applies when the two corners have the same x or the same y.
*   With `#map:imageBounds="-1000,2000 3000,-1000"`, the left side of the picture is at x = -1000 and its right side at x = 3000. The top is at y = 2000 and the bottom at y = -1000, so `y` grows upward here.
*   A note can have the labels for both kinds of maps. Each map reads only its own.
*   A track isn't visible on a picture.

A reader can ignore `imageView`, and a writer can leave it out: Trilium then starts at the middle of the picture, and chooses the zoom itself. The `center` of `imageView` isn't in the coordinates of the picture. Trilium puts the picture on the world map. The pixel (px, py) is then at this position, where L is the longer side of the picture in pixels:

```
x = 0.25 + px / (2 * L)
y = 0.25 + py / (2 * L)
lng = 360 * x - 180
lat = atan(sinh(pi * (1 - 2 * y))), in degrees
```

For example, the center of a picture with 400 x 300 pixels is at `lat` 21.943046 and `lng` 0.

## Presentations

Each child of a presentation is a slide, and shows the content of its note:

| Note | ID | Parent | Position | Attributes |
| --- | --- | --- | --- | --- |
| _Introducing Trilium Notes_ | `HNBzsntXDoBt` |  |  | `#viewType=presentation`, `#presentation:theme=white` |
| _Cover slide_ | `k5oiVcZFzR1T` | _Introducing Trilium Notes_ | 10 | `#slide:background="linear-gradient(#ffffff, #f5e9d8)"` |
| _I. Introduction_ | `JgDx7tP7rjKJ` | _Introducing Trilium Notes_ | 20 | `#slide:background="#f5e9d8"` |
| _What is Trilium_ | `bUHrd5SvYehh` | _I. Introduction_ | 10 |  |
| _Key strengths_ | `Dcf5EX3FKxJE` | _I. Introduction_ | 20 |  |

*   The children of a slide are its _vertical slides_. They come after the slide, and before its next sibling. So this presentation has four slides. Notes at deeper levels aren't slides.
*   The title of the note isn't visible on the slide.
*   A slide that is a [board](#boards) or a [table](#tables) shows this view. Its children are the items of the view then, and not slides. Any other collection shows no content of its own, and its children are vertical slides.
*   When the presentation itself is a saved search, each result is a slide, and there are no vertical slides.
*   A slide whose note is a saved search is empty, whatever its `viewType` is.

| Label | On | Value | Without the label |
| --- | --- | --- | --- |
| `presentation:theme` | The collection | `black`, `black-contrast`, `white`, `white-contrast`, `beige`, `serif`, `simple`, `solarized`, `moon`, `dracula`, `sky`, `blood`, `league` or `night` | `white`. An unknown name means this theme too. |
| `slide:background` | A slide | A CSS color, or one or more CSS gradients | The background of the theme |

`presentation.json` has one field, the note ID of the slide that the user saw last:

```json
{"currentSlideNoteId": "k5oiVcZFzR1T"}
```

The presentation opens at this slide. When it no longer exists, the presentation opens at the first one.

## Dashboards

Each child of a dashboard is a tile, which shows the note. This dashboard has three tiles:

| Note | ID | Position | Attributes |
| --- | --- | --- | --- |
| _Trip overview_ | `neTSyY2zxsXl` |  | `#viewType=dashboard` |
| _Getting around_ | `VyCuUPwD8G5Y` | 10 |  |
| _Rome itinerary_ | `GmId2z2Ncnba` | 20 |  |
| _Split the trip costs_ | `kQBdFsz1EAWx` | 30 |  |

`dashboard.json` has the position and the size of each tile, under the ID of its note:

```json
{
    "widgets": {
        "VyCuUPwD8G5Y": {"x": 0, "y": 0, "w": 5, "h": 7},
        "GmId2z2Ncnba": {"x": 5, "y": 0, "w": 7, "h": 4},
        "kQBdFsz1EAWx": {"x": 5, "y": 4, "w": 7, "h": 3}
    }
}
```

| Field of a tile | Type | Meaning |
| --- | --- | --- |
| `x` | Whole number, 0 to 11 | The left column. The dashboard has 12 columns of equal width. |
| `y` | Whole number from 0 | The top row. A row is 80 CSS pixels high, and there is no last row. |
| `w` | Whole number, 1 to 12 | The width in columns. `x + w` is at most 12. |
| `h` | Whole number from 1 | The height in rows |

*   Trilium places the tiles one by one, in the order of the children. A child without an entry gets 4 columns and 3 rows, at the first position where it overlaps no earlier tile. Trilium looks for this position row by row from the top, and in each row from the left.
*   An entry for a note that isn't a child has no meaning. After an import, this is often true for all entries, because the imported notes have new IDs. The first three tiles are then at `x` 0, 4 and 8, and the next three are below them, at `y` 3.
*   Trilium corrects a tile that is partly outside the grid. A child with an entry gets the position of the entry. Each earlier tile that overlaps it moves down, to the first row below it, and pushes other tiles down in the same way. Trilium writes the new layout when the user opens the dashboard.
*   Free space between the tiles stays free.
*   The order of the entries has no meaning. A reader that lists the tiles sorts them by `y` and then by `x`.
*   When Trilium writes `dashboard.json`, it drops all fields that aren't in this example.

## Task lists

Each child of a Task List is a task. The state, the due date and the priority of a task are labels of its note, which [Tasks](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=tasks) describes:

| Note | Position | Attributes |
| --- | --- | --- |
| _Before the trip_ |  | `#viewType=tasks`, `#tasks:groupBy=priority`, `#due` (inheritable) |
| _Book the Colosseum tickets_ | 10 | `#taskPriority=high`, `#taskState=doing`, `#dueDate=2026-05-02` |
| _Water the plants_ | 20 |  |
| _Reserve the Borghese Gallery_ | 30 | `#taskState=done`, `#taskCompletedDate="2026-04-18T20:15:00+03:00"` |

`tasks.json` has one field. It is `true` when the user folded the group with the [closed tasks](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=task-states):

```json
{"completedCollapsed": true}
```

| Label | Value | Without the label |
| --- | --- | --- |
| `tasks:groupBy` | `dueDate`, `priority` or `none`: how the open tasks are grouped | `dueDate` |
| `tasks:sortBy` | `dueDate`, `priority`, `title`, `dateCreated` or `manual`: the order of the open tasks in a group. `manual` is the order of the children. | `dueDate` |
| `due` | An inheritable `#due` without a value makes every task [notify the user](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=reminders) when it is due. Trilium adds it to a new Task List. | The tasks don't notify |

*   An unknown value of the first two labels means `dueDate`.
*   The closed tasks are always in a group of their own at the end, sorted by `#taskCompletedDate`, the latest first. The ones without a readable date come last.

The open tasks are in these groups, in this order. Trilium leaves out the empty ones:

| `tasks:groupBy` | Groups |
| --- | --- |
| `dueDate` | _Overdue_ for all days before today, _Today_, _Tomorrow_, _Upcoming_ for all later days, and _No due date_. The time has no effect: a task that was due earlier today is still in _Today_. |
| `priority` | _High priority_, _Medium priority_, _Low priority_ and _No priority_ |
| `none` | One group, without a heading |

The open tasks in a group are sorted by these rules:

| `tasks:sortBy` | Order |
| --- | --- |
| `dueDate` | By the due date. Tasks without a date come last. Tasks with the same date are in the order of their priority, and then of their time. |
| `priority` | From `high` to `low`, and then the tasks without a priority. Tasks with the same priority are in the order of their due date and time. |
| `title` | By the title. Numbers in it are compared by their value. |
| `dateCreated` | The latest task first |

## Writing a collection

1.  [Add a note](../Notes%20and%20branches.md?bookmark=adding-a-note) of the type `book`, with an empty `mime` and empty content.
2.  Give it the label `viewType`, and the settings of the view that you want.
3.  Add the items as its children, with ascending positions.
4.  Write the values of the items as their attributes. For a table or a board, also add the definitions to the collection, as inheritable labels.
5.  Leave out the configuration, unless you want to set the order of the columns, the positions of the tiles or another of its fields.

The relation `~template` to the built-in template of the view isn't required. With it, the collection also inherits the icon of the view and, in a calendar or a geo map, the definitions of the dates or of the position. The [built-in templates](../Built-in%20notes.md?bookmark=built-in-templates) are in every document after Trilium started once with it. A program can write the relation before that, into a [new database](../Built-in%20notes.md?bookmark=in-a-new-database). In both cases, Trilium doesn't add the example notes that a board or a presentation has when the user creates it in Trilium.

A definition with `promoted` also applies to the collection itself. Except in a table, Trilium then shows an empty field for it above the view. The flag `#hidePromotedAttributes` on the collection prevents this. The built-in templates of the board, the calendar and the geo map have this flag, so a collection with `~template` inherits it.

When you change a collection, you must change these together:

| Change | Also change |
| --- | --- |
| Rename a column of a board | The value of every card, the option of the definition, and `value` in `board.json`. The `id` of the column stays. |
| Rename an attribute of a table or a card | The name of the definition and the names of the attributes on all items: each [needs a new row](../Attributes.md?bookmark=the-attributes-table). Also the name in `table.json`, together with the `title`, in `promotedAttributes`, in `orderBy` and in `<name>ViewColumns`. Labels can have the name too: `board:groupBy`, `board:sortColumns`, `calendar:displayedAttributes` and `sorted`. |
| Change the `alias` of a definition | The `title` of the column in `table.json`, or leave it out |
| Set the state of a task | [The date of its completion](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=changing-the-state-of-a-task) |
| Add an item to a collection with `#sorted` | The [positions](../Sorted%20children.md) of the children |
| Copy a collection with new note IDs | The note IDs in the configuration: the names of the fields in `widgets`, `currentSlideNoteId`, `template:<noteId>`, and the values of the columns of a relation. Trilium itself doesn't change these when it copies a collection. |

## Older forms

| Form | How to read it |
| --- | --- |
| `center` as an array in `geoMap.json`, such as `[41.9, 12.49]` | The latitude and the longitude. Trilium writes an object when the map is next opened. |
| A [protected](../Protected%20notes.md) geo map with JSON in the content of the collection note, and without `geoMap.json` | The content is the value of `geoMap.json`. Before v0.97.0, a geo map was a note type of its own, `geoMap`, and its content was this JSON. An old revision can still have this type. |
| `columns` in `board.json` for a board with another grouping than `status`, when `board.json` has no field whose name ends with `ViewColumns` | The columns of the current grouping. Trilium moves them when the board is next opened. |
| A board without a definition of its grouping label | The columns are in `board.json` and on the cards. Trilium adds the definition when the board is next opened. |
| `~boardCardRedirectTo` on a card | `~board:cardRedirectTo` |
| `#bookZoomLevel` on a collection | A setting of an earlier grid, without effect |

A writer never writes these forms.
# Search
<figure class="image"><img style="aspect-ratio:987/725;" src="Search_image.png" width="987" height="725"></figure>

Note search enables you to find notes by searching for text in the title, content, or [attributes](../../Advanced%20Usage/Attributes.md) of the notes. You also have the option to save your searches, which will create a special search note which is visible on your navigation tree and contains the search results as sub-items.

## Types of search

There are multiple types of searches, all using the same search mechanism and query language:

*   <a class="reference-link" href="Quick%20search.md">Quick search</a> which can be found in the <a class="reference-link" href="../UI%20Elements/Launch%20Bar.md">Launch Bar</a> for small one-off searches.
    *   The results are shown in a popup and it has an infinite scroll.
*   _Full search_ is the more advanced search mechanism.
    *   The results are displayed in a separate page and it has multiple advanced features (search script, fast search, include archived notes, order by, limit).
    *   <a class="reference-link" href="../../Advanced%20Usage/Bulk%20Actions.md">Bulk Actions</a> such as adding a label/relation can be applied to the results.
    *   The results are paginated and they can be displayed in any <a class="reference-link" href="../../Collections.md">Collections</a> view (e.g. grid, list, calendar, table).
*   Some <a class="reference-link" href="../../Collections.md">Collections</a> such as board view have a dedicated search bar which applies to that collection.
    *   In this case, the results are displayed directly in the collection instead of a popup and they are limited to the collection but the query language remains the same.

> [!NOTE]
> [Jump to note](Jump%20to%20%26%20command%20palette.md) is a similar concept but it's mainly used to search for notes by title, not by content. Nevertheless, it also features a way to search in full text if the results are unsatisfactory.

## Accessing the search

*   From the <a class="reference-link" href="../UI%20Elements/Launch%20Bar.md">Launch Bar</a>, look for the dedicated <span class="tn-icon bx bx-search"></span> search button.
*   To limit the search to a note and its children, select _Search in subtree_ (<span class="tn-icon bx bx-search"></span>) from the <a class="reference-link" href="../UI%20Elements/Note%20Tree/Note%20tree%20contextual%20menu.md">Note tree contextual menu</a> or press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>.
*   Go to <a class="reference-link" href="Jump%20to%20%26%20command%20palette.md">Jump to &amp; command palette</a>, look for something then press _Show in full search_ below the results (or <kbd>Ctrl</kbd>+<kbd>Enter</kbd>).

## Interaction

To search for notes, click on the <span class="tn-icon bx bx-search"></span> icon in the <a class="reference-link" href="../UI%20Elements/Launch%20Bar.md">Launch Bar</a> or press the keyboard [shortcut](../Keyboard%20Shortcuts.md).

1.  Set the text to search for in the _Search string_ field.
    1.  Apart from searching for words literally, there is also the possibility to search for attributes or properties of notes.
    2.  See the examples below for more information.
2.  To limit the search to a note and its sub-children, set a note in _Ancestor_.
    1.  This value is also pre-filled if the search is triggered from a [hoisted note](Note%20Hoisting.md) or a [workspace](Workspaces.md).
    2.  To search the entire database, keep the value empty.
3.  To limit the search to only a few levels of hierarchy (e.g. look in sub-children but not in sub-sub-children of a note), set the _depth_ field to one of the provided values.
4.  In addition to that, the search can be configured via the _Add search option_ menu, as described in the follow-up section.
5.  Press _Search_ (<span class="tn-icon bx bx-search"></span>) to trigger the search. The results are displayed below the search configuration pane.
6.  The _Search & Execute actions_ (<span class="tn-icon bx bxs-zap"></span>) entry in the menu beside _Search_ is only relevant if at least one action has been added (as described in the section below).
7.  The _Save to note_ (<span class="tn-icon bx bx-save"></span>) entry in the same menu will create a new note with the search configuration. For more information, see <a class="reference-link" href="../../Note%20Types/Saved%20Search.md">Saved Search</a>.

## Features

### Autocomplete

To help with the syntax, Trilium offers an autocomplete functionality which can be triggered by pressing <kbd>Ctrl</kbd>+<kbd>Space</kbd>.

Some suggestions also open on their own as you type: label and relation names after `#` and `~`, fields after `.`, operators, values, and notes after `@`. Keywords such as `and`, `or`, `not`, `orderBy` and `limit` appear only on <kbd>Ctrl</kbd>+<kbd>Space</kbd>, since a plain word is usually a search term.

No suggestion is selected when a list opens on its own, so <kbd>Enter</kbd> runs the search as typed. To insert a suggestion, select it with <kbd>Down</kbd> and press <kbd>Enter</kbd>. The list opened with <kbd>Ctrl</kbd>+<kbd>Space</kbd> and the notes after `@` open on the best match instead, so <kbd>Enter</kbd> inserts it.

The autocomplete offers:

*   Basic operators such as `*=` and keywords (`limit`, `not`).
*   Fields for object-like fields such as `note` or `~relation`, triggered by typing `.`.
*   Search functions after `note.`, such as `isEditedOn`. After a function is inserted, the list shows dates for its value, such as `today` and `today-6 -> today`.
*   Contextual enumerations such as `note.type = "` or `note.mime = "`.
*   [Label](../../Advanced%20Usage/Attributes/Labels.md) names by typing `#`.
    *   A small gear on the name's icon indicates a system attribute.
    *   After typing the label name, the value is also autocompleted with values that are present in the database.
*   [Relation](../../Advanced%20Usage/Attributes/Relations.md) names by typing `~`.
*   [Note ID](../../Advanced%20Usage/Note%20ID.md)s can be inserted easily by typing `@` and looking for a note.
    *   If the note ID is under a valid syntax, it will be shown as a chip of the note instead of the raw ID.
    *   This is especially useful for queries that make use of the note ID such as searching by template: `~template.noteId = @`

### Syntax highlighting

The search input features syntax highlighting, making recognized fields such as `note.` and operators like `NOT` stand out.

The same highlighting is available in <a class="reference-link" href="../../Note%20Types/Code.md">Code</a> notes, for example to keep a collection of queries: set the language of the note to _Trilium Search Query_. The language is not enabled by default; add it from <a class="reference-link" href="../UI%20Elements/Options.md">Options</a> → _Code Notes_ → _Available MIME types in the dropdown_.

### Error highlighting & linting

The search is also checked for errors in two phases, which will be displayed as a red squiggle:

*   Linter errors which identify common error patterns and also provide a way to fix them.
*   Search errors which are checked by the server, without indicating the exact place the error occurred.

An error the search only runs into while running, such as an operator that note content cannot be searched with, is shown in a _Search error_ card instead: below the search string, or at the top of the <a class="reference-link" href="Quick%20search.md">Quick search</a> results.

### Multiline

Long or complicated searches can be formatted by using newlines, similar to SQL queries. Newlines are treated just like spaces.

To add a new line, press <kbd>Shift</kbd>+<kbd>Enter</kbd>.

> [!NOTE]
> Multiline is available only for the full search, other inputs such as the quick search or the collection filter are single line.

## Search options

Click _Add search option_ to choose an option to apply.

*   For each search option selected, the search configuration will update to reveal the entry. Each search option will have its own configuration.
*   To remove a search option, simply press the <span class="tn-icon bx bx-x"></span> button to the right of it.

The options available are:

1.  <span class="tn-icon bx bx-code"></span> Search script
    1.  This feature allows writing a <a class="reference-link" href="../../Note%20Types/Code.md">Code</a> note that will handle the search on its own.
2.  <span class="tn-icon bx bx-run"></span> Fast search
    1.  The search will not look into the content of the notes, but it will still look into note titles and attributes, relations (based on the search query).
    2.  This method can speed up the search considerably for large [databases](../../Advanced%20Usage/Database.md).
3.  <span class="tn-icon bx bx-archive"></span> Include archived
    1.  <a class="reference-link" href="../Notes/Archived%20Notes.md">Archived Notes</a> will also be included in the results, whereas otherwise they would be ignored.
4.  <span class="tn-icon bx bx-arrow-from-top"></span> Order by
    1.  Allows changing the criteria for ordering the results, for example to order by creation date or alphabetically instead of by relevancy (default).
    2.  It's also possible to change the order (ascending or descending) of the results.
5.  <span class="tn-icon bx bx-stop"></span> Limit
    1.  Limits the results to a given maximum.
    2.  This can help if the number of results would otherwise be high, at the cost of not being able to view all the results.
6.  <span class="tn-icon bx bx-bug"></span> Debug
    1.  This will print additional information in the server log (see <a class="reference-link" href="../../Troubleshooting/Error%20logs.md">Error logs</a>), regarding how the search expression was parsed.
    2.  This function is especially useful after understanding the search functionality in detail, in order to determine why a complex search query is not working as expected.

The same menu ends with a _Bulk actions_ section for applying changes such as adding a label or a relation to the matched notes. Its groups—_Labels_, _Relations_, _Notes_ and _Other_—each open a list of the actions in the corresponding group of the <a class="reference-link" href="../../Advanced%20Usage/Bulk%20Actions.md">Bulk Actions</a> dialog, which is an alternative for operating directly with notes within the <a class="reference-link" href="../UI%20Elements/Note%20Tree.md">Note Tree</a>. Choosing one adds it to the search; unlike the other options, the same action can be added more than once (e.g. to apply multiple labels). After defining the actions, first press _Search_ to check the matched notes and then choose _Search & Execute actions_ from the menu beside it to trigger the actions.

## Viewing search results

Results appear below the search pane, by default in the _Search preview_ view. Each result is drawn as a **snippet card** with the note title, the path to it, a short excerpt of the matching text, and the attributes that matched. The excerpt of a code note keeps its indentation and is shown in the code font.

To show the results as a plain note list instead, choose _List_ from the <a class="reference-link" href="../../Collections/Collection%20Properties.md">Collection Properties</a> bar. The _List_ view shows one row per note, with the note's title and content preview.

The search will also highlight the words from the title or content that matched:

*   With a solid underlined green for a direct match;
*   With a dotted underline orange for a partial match (matched by the fuzzy search).

In addition, the _Search preview_ view offers:

*   The **total number of results** is always shown, so you can immediately tell how broad a query is.
*   A **page-size selector** lets you choose how many results to display per page. Your choice is remembered and synced across your devices (stored in the `searchResultsPageSize` option), so you do not have to reset it on every device.
*   **Clicking a result's title** opens the note and jumps straight to the first match. The in-note find bar opens pre-filled with the first word of your search, so you can step through its matches with the find controls. To have the find bar look for a whole phrase instead, put the phrase in quotes in the search, e.g. `"The Lord of the Rings"`. In read-only notes, the other words of the search are highlighted as well. The excerpt and attributes can be selected without opening the note.
*   _Open all results in new tabs_ (<span class="tn-icon bx bx-window-open"></span>, the button above the results) opens every result in a tab of its own, up to 50. Each tab opens on its first match with the find bar pre-filled, as when clicking a result.
*   If a match is inside a **collapsed section** (for example a folded heading), that section is expanded automatically so the match is visible.
*   When the excerpt is cut short, a _Show more_ button expands the card to the note's full content, with the search terms highlighted. _Show less_ returns to the excerpt.

A saved search can also be <a class="reference-link" href="../Notes/Printing%20%26%20Exporting%20as%20PDF.md">printed or exported as PDF</a> from the _Print…_ item (_Print/export to PDF…_ in the browser) of the <a class="reference-link" href="../UI%20Elements/Note%20menu.md">Note menu</a>, in either _Search preview_ or _List_ view. The results are laid out as a list, as they stand when printing starts. A saved search has its _Export_ item disabled: the search is kept in its attributes, and the notes listed under it are its results rather than its children.

## Simple Note Search Examples

*   `rings tolkien`: Full-text search to find notes containing both "rings" and "tolkien".
*   `"The Lord of the Rings" Tolkien`: Full-text search where "The Lord of the Rings" must match exactly.
*   `note.content *=* rings OR note.content *=* tolkien`: Find notes containing "rings" or "tolkien" in their content.
*   `towers #book`: Combine full-text and attribute search to find notes containing "towers" and having the "book" label. Writing `towers AND #book` does the same; to search for the word "and" itself, put it in quotes.
*   `c#` or `towers#book`: A `#` or `~` inside a word is part of the text, so these find notes containing "c#" or "towers#book". To start a label or relation, put a space before it.
*   `towers #book or #author`: Search for notes containing "towers" and having either the "book" or "author" label.
*   `towers #!book`: Search for notes containing "towers" and not having the "book" label.
*   `#book #publicationYear = 1954`: Find notes with the "book" label and "publicationYear" set to 1954.
*   `#genre *=* fan`: Find notes with the "genre" label containing the substring "fan". Additional operators include `*=*` for "contains", `=*` for "starts with", `*=` for "ends with", and `!=` for "is not equal to".
*   `#book #publicationYear >= 1950 #publicationYear < 1960`: Use numeric operators to find all books published in the 1950s.
*   `#dateNote >= TODAY-30`: Find notes with the "dateNote" label within the last 30 days. Supported date values include NOW +- seconds, TODAY +- days, MONTH +- months, YEAR +- years.
*   `~author.title *=* Tolkien`: Find notes related to an author whose title contains "Tolkien".
*   `#publicationYear %= '19[0-9]{2}'`: Use the '%=' operator to match a regular expression (regex). This feature has been available since Trilium 0.52.
*   `note.content %= '\\d{2}:\\d{2} (PM|AM)'`: Find notes that mention a time. Backslashes in a regex must be escaped.

## Advanced Use Cases

*   `~author.relations.son.title = 'Christopher Tolkien'`: Search for notes with an "author" relation to a note that has a "son" relation to "Christopher Tolkien". This can be modeled with the following note structure:
    *   Books
        *   Lord of the Rings
            *   label: “book”
            *   relation: “author” points to “J. R. R. Tolkien” note
    *   People
        *   J. R. R. Tolkien
            *   relation: “son” points to "Christopher Tolkien" note
            *   Christopher Tolkien
*   `~author.title *= Tolkien OR (#publicationDate >= 1954 AND #publicationDate <= 1960)`: Use boolean expressions and parentheses to group expressions.
*   `towers (#genre = fantasy OR #genre = scifi)`: A group can open the expression part directly, without a `#` or `~` before the parenthesis. Here it finds notes containing "towers" whose genre is fantasy or scifi.
*   `note.parents.title = 'Books'`: Find notes with a parent named "Books".
*   `note.parents.parents.title = 'Books'`: Find notes with a grandparent named "Books".
*   `note.ancestors.title = 'Books'`: Find notes with an ancestor named "Books".
*   `note.children.title = 'sub-note'`: Find notes with a child named "sub-note".
*   `note.links.title = 'Tolkien'`: Find notes linking to a note named "Tolkien".
*   `note.backlinks.title = 'Reading list'`: Find the notes that "Reading list" links to.
*   A link is a relation you created, such as `~author`, or one that content creates: an internal link (`~internalLink`), an image (`~imageLink`), an included note (`~includeNoteLink`) or a relation map connection (`~relationMapLink`). Relations that configure a note, such as `~template` or a saved search's `~ancestor`, are not links.

See also <a class="reference-link" href="Search/Under%20the%20hood.md">Under the hood</a> for more syntax references.

### Search with Note Properties

Notes have properties that can be used in searches, such as `noteId`, `dateModified`, `dateCreated`, `isProtected`, `type`, `title`, `text`, `content`, `rawContent`, `ownedLabelCount`, `labelCount`, `ownedRelationCount`, `relationCount`, `ownedRelationCountIncludingLinks`, `relationCountIncludingLinks`, `ownedAttributeCount`, `attributeCount`, `targetRelationCount`, `targetRelationCountIncludingLinks`, `parentCount`, `childrenCount`, `isArchived`, `contentSize`, `contentAndAttachmentsSize`, `contentAndAttachmentsAndRevisionsSize`, and `revisionCount`.

These properties can be accessed via the `note.` prefix, e.g., `note.type = code AND note.mime = 'application/json'`.

### Search functions

A search function finds notes by a rule that a comparison with one property cannot express. A function is written after the `note.` prefix, as a name with a value in parentheses, for example `note.isEditedOn(TODAY)`.

| Function | Finds |
| --- | --- |
| `note.isEditedOn(...)` | The notes that were edited on a date or in a range of dates. |
| `note.hasReminderFor(...)` | The notes that have a reminder on a date, at a time or in a range of dates. |
| `note.isDueOn(...)` | The notes that are due on a date, at a time or in a range of dates. |

A function can be used in the same places as a property:

*   `note.isEditedOn(TODAY)`: Find the notes that were edited today.
*   `note.parents.isEditedOn(TODAY)`: Find the notes with a parent that was edited today.
*   `~author.isEditedOn(TODAY)`: Find the notes with an "author" relation to a note that was edited today.
*   `#book and not(note.isEditedOn(YEAR))`: Find the notes with the label "book" that were not edited this year.

A function is not compared with a value: `note.isEditedOn(TODAY) = true` is an error. To find the notes for which a function is not true, put the function in `not(...)` after another condition, as in the last example.

If a search uses a function and has an error, the search finds no notes and shows the error.

Each function takes one value, which is a date or a range of dates. A date can be written in these forms:

| Form | Example | Meaning |
| --- | --- | --- |
| Date | `2027-03-16` | The whole day. |
| Date and time | `2027-03-16 14:30` | That minute. |
| Time | `14:30` | That time today. After an arrow, that time on the date of the start, or on the next day if it comes before the start, as in `2027-03-16 22:00 -> 02:00`. |
| Month | `2027-03` | The whole month. |
| Year | `2027` | The whole year. |
| Date value | `TODAY+7`, `MONTH-1` | `NOW`, `TODAY`, `MONTH` and `YEAR`, as in the other searches. |

A range is two dates with an arrow between them, for example `2027-03-16 -> 2027-03-22`. The arrow can also be written as `→`. The range includes both dates. A comma between the two dates is an error.

`TODAY` and `NOW` use the clock of the device that runs the search. When you open Trilium in a browser from a server, that device is the server.

### Search by edit date

`note.isEditedOn()` finds the notes that were edited on a date or in a range of dates. For one day, the search finds the notes that the _Notes edited on this day_ list of a day note shows. For more information about day notes, see <a class="reference-link" href="../../Advanced%20Usage/Advanced%20Showcases/Day%20Notes.md">Day Notes</a>.

*   `note.isEditedOn(2027-03-16)`: Find the notes that were edited on 16 March 2027.
*   `note.isEditedOn(TODAY-1)`: Find the notes that were edited yesterday.
*   `note.isEditedOn(TODAY-6 -> TODAY)`: Find the notes that were edited in the last seven days.
*   `note.isEditedOn(2027-03-16 -> 2027-03-22)`: Find the notes that were edited from 16 to 22 March 2027.
*   `note.isEditedOn(2027-03-16 09:00 -> 12:00)`: Find the notes that were edited between 09:00 and 12:00 on that day.
*   `note.isEditedOn(MONTH-1)`: Find the notes that were edited last month.

A note was edited on a date if at least one of the following is true:

*   The note was created on that date.
*   The note was last modified on that date.
*   A revision of the note was saved on that date. For more information, see <a class="reference-link" href="../Notes/Note%20Revisions.md">Note Revisions</a>.

`note.dateModified` finds a note only on the day of its last change. `note.isEditedOn()` also finds the note on each earlier day on which a revision of it was saved, which happens while you edit the content of the note.

A note that keeps no revisions, for example a note with the `#disableVersioning` label, is found only on the dates on which it was created and last modified. The same applies after the revisions of a note are erased.

The search differs from the list of a day note in these points:

*   The list shows at most 50 notes. The search has no such limit.
*   The list does not show the day note itself. The search finds the day note if it was edited on that day.
*   The search finds archived notes only when _Include archived_ is on.

### Search by reminder date

`note.hasReminderFor()` finds the notes that have a reminder on a date, at a time, or in a range of dates. For more information about reminders, see <a class="reference-link" href="../Notifications/Reminders.md">Reminders</a>.

*   `note.hasReminderFor(2027-03-16)`: Find the notes with a reminder on 16 March 2027.
*   `note.hasReminderFor(2027-03-16 14:30)`: Find the notes with a reminder at 14:30 on that day.
*   `note.hasReminderFor(2027-03-16 -> 2027-03-22)`: Find the notes with a reminder from 16 to 22 March 2027.
*   `note.hasReminderFor(2027-03-16 12:00 -> 18:00)`: Find the notes with a reminder between 12:00 and 18:00 on that day.
*   `note.hasReminderFor(TODAY)`: Find the notes with a reminder today.
*   `note.hasReminderFor(TODAY -> TODAY+6)`: Find the notes with a reminder in the next seven days.
*   `note.hasReminderFor(MONTH)`: Find the notes with a reminder this month.

The search also finds:

*   A repeating reminder, on every date on which it repeats.
*   A reminder with `notifyBeforeStart` or `notifyBeforeEnd`, on its own date and at the calculated advance time of each of its notifications: the date and time of the start minus `notifyBeforeStart`, and the date and time of the end minus `notifyBeforeEnd`.
*   An event that lasts several days, on each of its days.

To leave out the notes with a reminder on a date, add `and not(...)` after another condition. For example, `note.hasReminderFor(TODAY -> TODAY+6) and not(note.hasReminderFor(TODAY))` finds the notes with a reminder in the next seven days, except those with a reminder today.

A reminder that you dismissed or snoozed is still found on its date. The same applies to a reminder of a task that is done.

The clock of the device that runs the search can differ from the time zone of the reminders, which changes what `TODAY` and `NOW` mean.

To keep the list of the coming reminders at hand, it is recommended to save the search as a note. For more information, see <a class="reference-link" href="../../Note%20Types/Saved%20Search.md">Saved Search</a>.

### Search by due date

`note.isDueOn()` finds the notes that are due on a date, at a time, or in a range of dates. These are the tasks of a <a class="reference-link" href="../../Collections/Task%20List.md">Task List</a> and any other notes with a `#dueDate` label, or with a date in a `#due` label. For more information, see the _Due dates_ section of <a class="reference-link" href="../Notifications/Reminders.md">Reminders</a>.

*   `note.isDueOn(TODAY)`: Find the notes that are due today.
*   `note.isDueOn(2027-03-16)`: Find the notes that are due on 16 March 2027.
*   `note.isDueOn(TODAY -> TODAY+6)`: Find the notes that are due in the next seven days.
*   `note.isDueOn(MONTH)`: Find the notes that are due this month.
*   `note.isDueOn(TODAY -> TODAY+6) and not(#taskState=done)`: Find the notes that are due in the next seven days, except the tasks that are done.

A note is found on its due date even if it shows no notification, and a task even if it is done. A due date that repeats is found on every date on which it repeats.

### Order by and Limit

```
#author=Tolkien orderBy #publicationDate desc, note.title limit 10
```

This example will:

1.  Find notes with the author label "Tolkien".
2.  Order the results by `publicationDate` in descending order.
3.  Use `note.title` as a secondary ordering if publication dates are equal.
4.  Limit the results to the first 10 notes.

Numbers are ordered by value and dates by time. Values that only start with a number, such as `20 apples`, are ordered by that number, and everything else is ordered as text.

### Negation

Some queries can only be expressed with negation:

```
#book AND not(note.ancestors.title = 'Tolkien')
```

This query finds all book notes not in the "Tolkien" subtree.

## Under the Hood

See the [dedicated page](Search/Under%20the%20hood.md) to understand how progressive search works in Trilium, as well as some advanced use cases.

## Auto-Trigger Search from URL

You can open Trilium and automatically trigger a search by including the search [url encoded](https://meyerweb.com/eric/tools/dencoder/) string in the URL:

`http://localhost:8080/#?searchString=abc`

Such a search, like one from a `trilium://search` [app link](../../Advanced%20Usage/App%20links.md), always opens in the same search tab, which the next one replaces. To keep the search, select _Save to note_.

## Search Configuration

### Parameters

| Parameter | Value | Description |
| --- | --- | --- |
| `MIN_FUZZY_TOKEN_LENGTH` | 3 | Minimum characters the `~=` and `~*` operators accept |
| `MAX_EDIT_DISTANCE` | 2 | Ceiling on character changes, reached only by 7+ character terms; shorter terms allow fewer. See the _Fuzzy tolerance_ section above |
| `RESULT_SUFFICIENCY_THRESHOLD` | 5 | Minimum exact results before fuzzy fallback |
| `MAX_CONTENT_SIZE` | 10MB | Maximum note content size for search processing |

### Limits

*   Searched note content is limited to 10MB per note to prevent performance issues
*   Notes exceeding this limit will still be included in title and attribute searches
*   Terms of 3 characters or fewer are matched exactly; typo tolerance starts at 4 characters
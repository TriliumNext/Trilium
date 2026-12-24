# Trilium Search Syntax

## Full-text search
- `rings tolkien` — notes containing both words
- `"The Lord of the Rings"` — exact phrase match

## Label filters
- `#book` — notes with the "book" label
- `#!book` — notes WITHOUT the "book" label
- `#publicationYear = 1954` — exact value
- `#genre *=* fan` — contains substring
- `#title =* The` — starts with
- `#title *= Rings` — ends with
- `#publicationYear >= 1950` — numeric comparison (>, >=, <, <=)
- `#dateNote >= TODAY-30` — date keywords: NOW+-seconds, TODAY+-days, MONTH+-months, YEAR+-years
- `#phone %= '\\d{3}-\\d{4}'` — regex match (backslashes in the regex MUST be doubled — a single `\d` is lexed as a plain `d`)
- `#title ~= trilim` — fuzzy exact match (tolerates typos, min 3 chars)
- `#content ~* progra` — fuzzy contains match

## Relation filters
- `~author` — notes with an "author" relation
- `~author.title *=* Tolkien` — relation target's title contains "Tolkien"
- `~author.relations.son.title = 'Christopher Tolkien'` — deep relation traversal

## Note properties
Access via `note.` prefix: noteId, title, type, mime, content, rawContent, dateCreated, dateModified, isProtected, isArchived, parentCount, childrenCount, attributeCount, labelCount, relationCount, contentSize, revisionCount.
- `note.type = code AND note.mime = 'application/json'`
- `note.content *=* searchTerm`
- `note.text *=* searchTerm` — virtual property searching title OR content; supports ONLY the `*=*` operator

## Hierarchy
- `note.parents.title = 'Books'` — parent named "Books"
- `note.ancestors.title = 'Books'` — any ancestor named "Books"
- `note.children.title = 'sub-note'` — child named "sub-note"

## Search functions
A function is written after `note.` or at the end of a path, with its value in parentheses. It is never compared with a value: `note.isEditedOn(TODAY) = true` is an error. A query that calls a function and has an error finds no notes and reports the error.
- `note.isEditedOn(2027-03-16)` — notes that were edited on that day: created, last modified, or with a revision saved on it. These are the notes that a day note lists as edited on its day. `note.dateModified` knows only the last change
- `note.hasReminderFor(2027-03-16)` — notes with a reminder on that day. A repeating reminder matches on each of its dates, and a reminder also matches at the calculated time of each of its notifications: its start minus `notifyBeforeStart`, and its end minus `notifyBeforeEnd`, on the clock
- `note.isDueOn(2027-03-16)` — tasks whose due date (`#dueDate`, or a `#due` label with a date) is on that day, whether they notify or not and whatever their state. A repeating task matches on each of its dates. Add a condition for the state: `note.isDueOn(TODAY) and not(#taskState = done)`
- The value of each is a date, a date and time (`2027-03-16 14:30`), a time of today (`14:30`), a month (`2027-03`), a year (`2027`) or a date keyword (NOW+-seconds, TODAY+-days, MONTH+-months, YEAR+-years), no quotes needed
- `note.isEditedOn(TODAY-6 -> TODAY)` — a range of dates, both ends included; `→` also works as the arrow. A comma between the two dates is an error
- `note.hasReminderFor(2027-03-16 22:00 -> 02:00)` — an end with a time alone is on the date of the start, or on the next day when it comes before the start
- `note.parents.isEditedOn(TODAY)`, `~author.isEditedOn(TODAY)` — the parent, or the target of the relation, was edited today
- `#todo and not(note.hasReminderFor(TODAY))` — to leave dates out, put `not()` AFTER another condition: a query that starts with `not(` is read as full text

## Boolean logic
- AND: `#book AND #fantasy` (implicit between adjacent expressions)
- OR: `#book OR #author`
- NOT: `not(note.ancestors.title = 'Tolkien')`
- Parentheses: `(#genre = "fantasy" AND #year >= 1950) OR #award`

## Combining full-text and attributes
- `towers #book` — full-text "towers" AND has #book label
- `tolkien #book or #author` — full-text with OR on labels

## Ordering and limiting
- `#author=Tolkien orderBy #publicationDate desc, note.title limit 10`

## Escaping
- `\#hash` — literal # in full-text
- Three quote types: single, double, backtick

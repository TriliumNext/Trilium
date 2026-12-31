# Saved searches
A saved search is a note that lists the results of a query. Its `type` is `search`, its content is empty, and its [attributes](../Attributes.md) describe the search. The results aren't stored.

This search lists the children of the note _Cities_ that have the label `capital`. There are three of them, _Vienna_, _Rome_ and _Prague_. Trilium sorts them by title and shows the first two, _Prague_ and _Rome_:

| Attribute | Meaning |
| --- | --- |
| `#searchString=#capital` | The query |
| `~ancestor=AB0HxONkHZCK` | Only _Cities_ and the notes below it |
| `#ancestorDepth=eq1` | Only the children of _Cities_ |
| `#orderBy=title` | The order of the results |
| `#orderDirection=asc` | From A to Z |
| `#limit=2` | At most two results |
| `#action={"name":"addLabel","labelName":"visited","labelValue":"no"}` | A [bulk action](#bulk-actions) that the user can run on the results |

*   Most searches need only the `#searchString`. Trilium usually adds `~ancestor=root`, and the label `keepCurrentHoisting`, which doesn't change the results.
*   The `mime` has no meaning. It is `application/json` or empty, and `text/plain` in some searches from before v0.46.
*   A saved search can be anywhere in the tree. Trilium also keeps each search that the user didn't save, with a title such as `Search: #capital`, under the [built-in note](../Built-in%20notes.md?bookmark=unsaved-searches-and-chats) `_search`.

## The query

The value of `#searchString` is the text that the user typed, in the [search language of Trilium](https://docs.triliumnotes.org/user-guide/concepts/navigation/search). It has up to three parts, always in this order:

| Part | Example | Meaning |
| --- | --- | --- |
| [Words](#words) | `colosseum "the forum"` | The note has all these words, for example in its title or in its content. |
| [Conditions](#conditions) | `#city (#days < 5 or ~guide.title = Anna)` | The note meets these conditions. |
| [Order and limit](#order-and-limit-in-the-query) | `orderBy #days desc limit 10` | Which results come first, and how many there are at most |

A note is a result when it has the words and meets the conditions, unless [another attribute of the search](#the-attributes-of-a-search) excludes it. A search only finds live notes. It doesn't find attachments, revisions or deleted notes.

### Example queries

These are all the visible notes of a document. The indented notes are children of the note above them, and `<Anna>` stands for the ID of the note _Anna_:

```
Italy            #currency=EUR (inheritable)
    Rome         #city  #days=10  #start=2027-05-14  ~guide=<Anna>
    Forlì        #city  #days=4   #start=2027-05-24  ~guide=<Marco>
Packing list
People
    Anna         ~friend=<Marco>
    Marco
```

The content of _Rome_ is `<p>Walk from the Colosseum to the Forum.</p>`, and the content of _Packing list_ is `<p>Passport and sunglasses</p>`. The other notes are empty. Trilium finds these results:

| Query | Results | Why |
| --- | --- | --- |
| `colosseum walk` | _Rome_ | Both words are in the content. Their order doesn't matter. |
| `"to the forum"` | _Rome_ | Words in quotes must be together and in this order. |
| `forli` | _Forlì_ | The case of the letters and the accents don't matter. |
| `italy forli` | _Forlì_ | One of the words is in the title of the parent. |
| `colos` | _Rome_ | A word can be a part of a longer word. |
| `=colos` | None | A `=` at the beginning asks for whole words. |
| `#city` | _Forlì_, _Rome_ | Both notes have the label. |
| `#currency = eur` | _Italy_, _Forlì_, _Rome_ | The two cities inherit the label. |
| `#days > 5` | _Rome_ | Trilium compares the values as numbers. |
| `#days != 4` | _Rome_ | A note without the label `days` isn't a result. |
| `#currency #!city` | _Italy_ | The note has the first label, but not the second one. |
| `#start >= "2027-05-20"` | _Forlì_ | A date must be in quotes. |
| `~guide.title = Anna` | _Rome_ | The relation points to a note with this title. |
| `~guide.relations.friend.title = Marco` | _Rome_ | The guide has a friend with this title. |
| `note.parents.title = People` | _Anna_, _Marco_ | The notes have a parent with this title. |
| `note.ancestors.title = Italy` | _Italy_, _Forlì_, _Rome_ | Here, a note also counts as its own ancestor. |
| `walk (#days < 5 or ~guide.title = Anna)` | _Rome_ | The note has the word, and one of the two conditions is true. |
| `#city not(~guide.title = Anna)` | _Forlì_ | The condition in the parentheses is false. |
| `#city orderBy #days desc limit 1` | _Rome_ | This is the city with the most days. |

### Reading a query

Trilium converts the whole query to lower case, and then reads it from left to right:

*   **White space**, including tabs and line breaks, separates the words. Among the words, a comma outside quotes disappears, so `rome,forum` is the single word `romeforum`. In the conditions, a comma separates the keys of an `orderBy`.
*   **The conditions start** at the first word that begins with `#`, `~` or `note.`, so `c#` is an ordinary word. One or more `(` can come before the `#`, the `~` or the `note.`. Everything after this point belongs to the conditions, so a word after a condition is an [error](#errors). An `and` directly before the first condition has no effect.
*   **Quotes.** Everything in `"`, `'` or `` ` `` is one word or one value. It ends at the next quote of the same kind, or at the end of the query. A quote has this meaning only at the beginning of a word, or after one of the characters `= * < > ! - + % ,`. Inside a word, it is an ordinary character, as in `d'Artagnan`.
*   **Backslash.** The character after a `\` is an ordinary one, even inside quotes. So `\#1` is a word and not a condition, and `\\` is a backslash.
*   **Values that need quotes.** In the conditions, white space and the characters `= * < > ! - + % , . ( ) # ~` end a name or a value. A value with one of them must be in quotes, because a `\` before `= * < > ! - + % ,` doesn't prevent this. Examples are `"2027-05-14"`, `"4.5"`, `"-3"` and `"Vatican Museums"`. The values `note`, `now`, `today`, `month` and `year` also need quotes when they are ordinary text.

Write every value in quotes, except the [relative dates](#relative-dates), because these characters are then part of the value. Only a value that is nothing but a `(` isn't possible. A number in quotes is still a number.

### Words

A note has the words when at least one of these statements is true:

*   **Titles and attributes.** Each word is in the note or in a note above it, on one path to `root`, and at least one word is in the note itself. In each of these notes, Trilium looks at the title with its prefix on this path, the type, the MIME type, and the names and values of its own attributes. It doesn't look at `root`.
*   **Content.** The note has [searched content](#searched-content), and each word is in it. When the query has several words, each of them can also be in the ID of the note, its title with the prefix, its type, its MIME type or its attributes, including the inherited ones.
*   **Extracted text.** Each word is in the [extracted text](../Content%20storage.md?bookmark=extracted-text) of the note, or each word is in the extracted text of one attachment.
*   **ID.** The query has only one word, and it is the ID of the note.

A word can be a part of a longer word. For example, `html` finds all text notes, because of their MIME type `text/html`.

*   Accents don't matter. Trilium decomposes the words and the text of the notes (NFD), removes the characters with the Unicode property `Diacritic`, and composes the rest (NFC). So `ø`, `ł` and `ß` don't change. The extracted text is an exception: it keeps its accents, so neither `café` nor `cafe` finds `café` there, but `caf` does. If the note isn't protected, the same is true for capital letters other than `A` to `Z`: `москва` and `Москва` find only `москва` there.
*   `and`, `or` and `not` are ordinary words here. `rome or milan` asks for three words.
*   `*` and `-` are ordinary characters. There is no wildcard, and no character excludes a word. The extracted text of a note that isn't protected is an exception: there, a `%` in the query stands for any text, and a `_` for any character.

**Whole words.** A `=` as the first character of the query, as in `=forum` or `=vatican museums`, asks for whole words in this order, one directly after the other. A whole word is the text between two white spaces, without the punctuation at its beginning and at its end. The words must be in the title, in the searched content or in the value of an attribute, including an inherited one. The titles of the notes above in the tree don't count.

*   In the title, several words only have to be a part of it: `=trip to ro` finds _Trip to Rome_.
*   In the value of an attribute, a single word can be anywhere. Several words must be at the beginning of the value, and the last one can be incomplete: `=vatican mus` finds `#place="Vatican Museums of Rome"`, but `=museums of` doesn't. If the note has searched content, several whole words can also be later in the value.
*   If the note has searched content, its ID, its type, its MIME type and its prefix count too.
*   The name of a label counts too when the label has no value and the note has searched content. A single word also finds the name when an attribute with a value comes before the label in the [order of the inheritance](../Attributes.md?bookmark=inheritance). So among the [example notes](#example-queries), `=city` finds _Rome_, but not _Forlì_. The names of relations never count.
*   In the extracted text, the words can be anywhere, as without the `=`.

**Similar words.** When fewer than five notes match well, Trilium searches again, and accepts similar words in the titles and in the searched content. Whether a note matches well depends on a score: words in its title or in its searched content are usually enough, but words that are only in its attributes, in its extracted text or in the notes above it usually aren't. A word of 4 to 6 characters can differ in one character, and a longer word in two. Each character that is added, missing or different counts, including punctuation directly beside a word. The notes that Trilium finds in this way come after the others.

With an `#orderBy`, Trilium always accepts similar words, and sorts all the notes together.

The user can turn off similar words for all searches. The [option](../Option%20reference.md?bookmark=search-and-shared-pages) `searchEnableFuzzyMatching` is then `false`.

### Searched content

Trilium searches the content of notes of these types:

| Type | The text that Trilium searches |
| --- | --- |
| `text` | The content without the HTML tags. Trilium adds the titles of the notes in its links, the address, title, description and site name of its [link previews](Links%20and%20embeds.md?bookmark=link-previews), and the names of its [icons](Text%20notes.md?bookmark=icons). |
| `code`, `mermaid` | The whole content |
| `canvas` | The text elements, separated by spaces |
| `mindMap` | The topics, separated by a comma and a space |
| `spreadsheet` | The values of the cells, without the hidden sheets, rows and columns. For an imported workbook with the MIME type `text/x-spreadsheet`, the whole JSON text. |
| `llmChat` | The messages of the user and the answers of the model, without its thinking and its tool calls |

*   In a text note, the tags `b`, `strong`, `em`, `i`, `span`, `big`, `small`, `font`, `sub` and `sup` disappear. The start tag of a link stays, so Trilium also finds addresses. Every other tag becomes a space. So `"rome forum"` doesn't find `<p>Rome</p><p>Forum</p>`, which has two spaces between the words.
*   Trilium doesn't search content with a `length(content)` of 2,097,152 or more.
*   Trilium searches the title and the content of a [protected note](../Protected%20notes.md) only after the user entered the password. It always searches the attributes, which aren't encrypted.

### Conditions

This is the grammar of the conditions, the order and the limit. Everything in quotes is literal, a part in `[ ]` is optional, and a part in `{ }` can occur any number of times. White space is possible between all parts, but not after a `#`, a `~` or a `!`.

```
conditions = condition { [ "and" | "or" ] condition }
condition  = "(" conditions ")"
           | "not" "(" conditions ")"
           | "#" [ "!" ] name [ operator value ]
           | "~" [ "!" ] name [ "." path ]
           | "note" "." path
path       = { step "." } end
step       = "parents" | "children" | "ancestors" | "links" | "backlinks"
           | "relations" "." name
end        = property operator value
           | "labels" "." name [ operator value ]
           | "relations" "." name
           | function "(" period ")"
order      = "orderBy" key [ "asc" | "desc" ] { "," key [ "asc" | "desc" ] }
key        = "#" name
           | ( "~" name | "note" ) "." { step "." } ( property | "labels" "." name )
limit      = "limit" number
```

| Condition | It is true when |
| --- | --- |
| `#city` | The note has the label `city`, with any value or with an empty one. |
| `#days > 5` | The note has a label `days` with such a value. When it has several, one of them is enough. |
| `~guide` | The note has the relation `guide`. |
| `~guide.title = Anna` | The note has a relation `guide` to a note for which `note.title = Anna` is true. In the same way, everything that can follow `note.` can follow the name of a relation. |
| `note.title = Rome` | The note has a [property](#properties-of-a-note) with such a value. |
| `note.isEditedOn(TODAY)` | The [search function](#search-functions) is true for the note. |
| `#!city`, `#!days > 5`, `~!guide` | The condition without the `!` is false. So `#!days > 5` is also true for a note without the label `days`. |
| `not(#city or ~guide)` | The conditions in the parentheses are false. |

*   **Names** are the complete names of attributes. The case doesn't matter, but accents do.
*   **Inherited attributes** count too, as described in [Inheritance](../Attributes.md?bookmark=inheritance), with two exceptions. `#template` and `#workspaceTemplate` find only the templates themselves. When a template has an attribute that isn't inheritable, this attribute counts only for the template, and for the notes whose own `~template` or `~inherit` points to it.
*   **`and`, `or`.** Two conditions without a word between them must both be true, as with `and`. A group with both words is an error, so use parentheses: `#city and (#days > 5 or ~guide)`. In a group with `or`, write it between all the conditions, because Trilium reads `#city or #days ~guide` as three alternatives.
*   **`not`** needs parentheses. Before the first condition, `not`, `orderBy` and `limit` are words. To start a query with one of them, write a single `#` and a space before it, as in `# not(#city)`. This `#` has no other meaning.
*   **Inherited relations.** Trilium tests the words first, and then the conditions from left to right, each one only for the notes that are left. If the note that has the relation itself is already excluded, a condition such as `~guide.title = Anna` doesn't find the notes that inherit the relation. For this reason, write such a condition before the others.

### Operators

| Operator | For a label or a property | For `content` and `rawContent` |
| --- | --- | --- |
| `=` | The value is this text. | The content has these words as [whole words](#words), one after the other. |
| `!=` | The value isn't this text. | The content doesn't have them. A note without searched content isn't a result. |
| `*=*` | The value contains this text. | The same |
| `=*` | The value starts with this text. | The same |
| `*=` | The value ends with this text. | The same |
| `>`, `>=`, `<`, `<=` | The value is greater or less than this number or text. With `>=` and `<=`, it can also be equal. | Not possible |
| `%=` | The value matches this regular expression. | The same |
| `~=`, `~*` | The value contains this text or a [similar word](#words). | The same, with 3 to 100 characters. For `~=`, a part of a word isn't enough. |

*   **Case and accents.** The case never matters. `=`, `!=`, `~=` and `~*` also ignore accents, but the other operators don't: `note.title *=* forli` doesn't find _Forlì_. Trilium removes the accents from the searched content, but not from the query. So write the value for `*=*`, `=*`, `*=` and `%=` without accents there: `note.content *=* forli`.
*   **Numbers.** When the value in the query is a number, `>`, `>=`, `<` and `<=` compare numbers. The number at the beginning of the note's value counts, so `12 km` is 12. A value that doesn't start with a number doesn't match. But `=` always compares text, so `#days = 4` doesn't find the value `4.0`.
*   **Dates.** With any other value in the query, `>`, `>=`, `<` and `<=` compare the UTF-16 code units. This gives the right order for dates such as `2027-05-14`, and for the dates of notes.
*   **Regular expressions** have the syntax of JavaScript. They can match any part of the value, unless they have a `^` or a `$`. For content, `^` and `$` also match at the beginning and the end of each line, and `.` also matches a line break. In quotes, every backslash is doubled: `#code %= "^\\d{4}$"`. Because of the conversion to lower case, `\D`, `\S` and `\W` mean the same as `\d`, `\s` and `\w`.
*   **Empty values.** `#city = ""` finds the notes that have the label with an empty value. A property or the content can't be compared with an empty value.

### Relative dates

| Value | Trilium replaces it with | Unit of the offset |
| --- | --- | --- |
| `NOW` | `2026-12-26 14:30:59` | Seconds |
| `TODAY` | `2026-12-26` | Days |
| `MONTH` | `2026-12` | Months |
| `YEAR` | `2026` | Years |

An offset is a `+` or a `-` with a whole number: `#start >= TODAY-30`, `note.dateModified >= NOW - 3600`. For example, `#dueDate >= TODAY and #dueDate <= TODAY+30 orderBy #dueDate` finds the notes that are due in the next 30 days, the earliest first. Trilium takes the local time of the device that runs the search. When a browser shows Trilium from a server, this device is the server.

*   The operators compare the text. So `#start = TODAY` finds a day, but `#start = MONTH` finds nothing. Use `#start =* MONTH` for all days of the month.
*   `YEAR` is a number, so `#start >= YEAR-1` compares it with the number at the beginning of the value, which is the year.
*   `NOW` has a space between the date and the time, like the dates of notes. In a label with a `T` there, such as `2026-12-26T09:00`, every time of the current day is greater than `NOW`.
*   After `content`, `rawContent` and `text`, these values are ordinary text.

### Properties of a note

| Property | Value |
| --- | --- |
| `noteId`, `title`, `type`, `mime` | Text, as in the [`notes` table](../Notes%20and%20branches.md?bookmark=the-notes-table). The title is without the prefix. |
| `dateCreated`, `dateModified` | The local time, such as `2026-12-26 12:01:58.669+0200` |
| `utcDateCreated`, `utcDateModified` | The time in UTC, such as `2026-12-26 10:01:58.669Z` |
| `isProtected` | `true` or `false` |
| `isArchived` | `true` when the note has or inherits the label `archived`, otherwise `false`. Without `#includeArchivedNotes`, archived notes are never results. |
| `parentCount`, `childrenCount`, `revisionCount` | The number of parents, children or revisions |
| `labelCount`, `relationCount`, `attributeCount` | The number of labels, relations or both, including the inherited ones |
| `ownedLabelCount`, `ownedRelationCount` | The number of the note's own labels or relations |
| `targetRelationCount` | The number of relations that point to the note |
| `relationCountIncludingLinks`, `ownedRelationCountIncludingLinks`, `targetRelationCountIncludingLinks` | The same numbers together with the [derived relations](Links%20and%20embeds.md?bookmark=derived-attributes). The three properties without `IncludingLinks` leave these out, and `attributeCount` includes them. |
| `contentSize` | The [`length(content)`](../Content%20storage.md?bookmark=storage-classes-of-content) of the note |
| `contentAndAttachmentsSize`, `contentAndAttachmentsAndRevisionsSize` | The sum of the sizes of the note and its attachments, and the same with its revisions and their attachments. Each blob counts once. |
| `content` | The [searched content](#searched-content) |
| `rawContent` | The same, but for a text note it is the stored HTML |
| `text` | The title or the searched content. Only the operator `*=*` is possible. |

`note.labels.days > 5` is a longer form of `#days > 5`, and `note.relations.guide` is one of `~guide`.

### Paths to other notes

Each step of a path leads from a note to other notes. The condition is true when the rest of the path is true for at least one of them:

| Step | The other notes |
| --- | --- |
| `parents` | The parents of the note |
| `children` | The children of the note |
| `ancestors` | The note itself and all notes above it |
| `relations.guide` | The targets of the relations `guide` of the note |
| `links` | The notes to which the note links |
| `backlinks` | The notes that link to the note |

*   Several steps can follow each other, as in `note.parents.parents.title = Italy` and `~guide.children.labels.city`.
*   In a path, the name of a relation comes after the step `relations`. For this reason, `~guide.friend.title = Marco` is an error, and `~guide.relations.friend.title = Marco` is right.
*   For `links` and `backlinks`, a link is a relation that belongs to the note itself. It is either a [derived relation](Links%20and%20embeds.md?bookmark=derived-attributes), or a relation with a name that the user chose. The relations in the [Attribute reference](../Attribute%20reference.md) that configure a note, such as `~template`, don't count.

### Search functions

| Function | It is true when |
| --- | --- |
| `isEditedOn` | The `dateCreated` or the `dateModified` of the note is in the period, or the `dateCreated` of one of its revisions. |
| `isDueOn` | The note has a [due date](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=tasks) in the period, in `#dueDate` or in the value of a `#due`. All the dates of a repeating task count. The state of the task and the value `off` don't matter. The `#dueDate` doesn't count when it or the `#dueTime` is unreadable, or when the `#taskRecurrence` isn't a [basic rule](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=the-basic-rule). A note with the label `template` is never found. |
| `hasReminderFor` | A label `reminder` gives the note a [reminder](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=reminders) in the period. All its dates count when it repeats, and all the days of an event. The time of a notification before the date counts too, and the state of a task doesn't matter. The label `due` doesn't count: use `isDueOn` for due dates. |

The period is one date, or two dates with a `->` or `→` between them. Both dates belong to it. It needs no quotes, because the characters that end a value elsewhere are ordinary ones here. For example, `note.isEditedOn(TODAY-6 -> TODAY)` finds the notes that were edited in the last seven days. These are the forms of a date:

| Form | Period |
| --- | --- |
| `2027-05-14`, `2027-05` or `2027` | The whole day, month or year |
| `2027-05-14 09:30` | This minute |
| `09:30` | This minute of the current day. After a `->`, it is on the first date, or on the day after when it is earlier than the first time. |
| `TODAY`, `MONTH` or `YEAR` | The whole day, month or year. An offset is possible, such as `MONTH-1`. |
| `NOW` | The current minute. An offset in seconds is possible. |

A function has no operator and no value after it. To find the notes for which it isn't true, use `not(...)`.

### Order and limit in the query

`orderBy` has one or more keys. The second key counts for notes with the same value for the first key, and so on. Notes that are equal in all keys have no particular order. `limit` is always the last part: Trilium ignores everything after its number. `limit 0` means no limit.

*   **Keys.** A key is a label such as `#days`, or a path to a label or a property, such as `note.title` or `~guide.title`. `content`, `rawContent` and `text` aren't possible, but there is also `note.random`. The path can only have the steps `parents`, `children` and `relations`. When such a step leads to several notes, the first one counts: the parent or the child whose branch has the lowest `notePosition`, or the target of the first relation in the [order of the inheritance](../Attributes.md?bookmark=inheritance).
*   **Direction.** Without `desc`, the order is ascending. Notes without a value, such as notes without the label, come last in an ascending order, and first in a descending one. An empty value is different: it comes first in an ascending order, and last in a descending one.
*   **Comparison.** Trilium compares dates by their time, and values that start with a number by this number. It compares the UTF-16 code units of all other values, so `Z` comes before `a`, and `z` before `é`.
*   **Numbers.** Trilium compares the counts and the sizes of notes as numbers. In labels, it reads many numbers as dates: `60` is the year 1960, `100` is the year 100, and `4.5` is the 5th of April. So it sorts `40`, `60` and `100` in the order `100`, `60`, `40`. Only whole numbers from 0 to 49 are always in the right order. A number at the end of a title has the same effect: _Room 60_ comes before _Room 40_. A reader should compare numbers as numbers.
*   **The `#` at the beginning.** When a query doesn't start with `#`, and fewer than five notes [match well](#words), Trilium ignores the `orderBy` and sorts by relevancy. So write `# note.type = code orderBy note.title`, with a single `#`. A query that starts with words needs the labels `#orderBy` and `#orderDirection` instead.

### Errors

When Trilium can't read a part of the query, it shows a message and ignores this part. The results are then often all notes. A query with a search function has no results in this case. With an invalid regular expression, the whole search fails, so it has no results either. A reader should show the error and no results.

## The attributes of a search

These attributes change what the query finds:

| Attribute | Value | Without the attribute |
| --- | --- | --- |
| `#searchString` | The query. An empty one finds all notes. | All notes |
| `~ancestor` | The ID of a note. The results are only from this note and everything below it. `root` stands for the whole tree. | The whole tree, or everything below the note that the user has [hoisted](../Attribute%20reference.md?bookmark=opening-a-note) |
| `#ancestorDepth` | `eq`, `gt` or `lt`, followed by a number: exactly, more or fewer levels below the ancestor. The ancestor itself is on level 0, and its children on level 1. So `gt0` means everything below the ancestor. | All levels |
| `#fastSearch` | Any value: Trilium looks for the [words](#words) only in titles and attributes, and ignores a `=` before them. Conditions with `note.content` still search the content. | It searches the content too. |
| `#includeArchivedNotes` | Any value: archived notes are results too. | They aren't. |
| `#debug` | Any value: Trilium writes to its log how it read the query. | It doesn't. |

Which results the user sees, and in which order, depends on these attributes:

| Attribute | Value | Without the attribute |
| --- | --- | --- |
| `#orderBy` | `relevancy`, or one of the properties below | `relevancy`: the notes that match best come first, for example those whose title begins with the words. Notes that match equally well are sorted by their depth in the tree, and then by the titles on their path. |
| `#orderDirection` | `asc` for ascending, `desc` for descending. Every other value also means descending. With `#orderBy=relevancy`, the direction has no effect. | Descending |
| `#limit` | The largest number of results, from 1. `0`, a negative number and any text that doesn't start with a number mean no limit. | No limit |

The interface offers these properties for `#orderBy`: `title`, `dateCreated`, `dateModified`, `contentSize`, `contentAndAttachmentsSize`, `contentAndAttachmentsAndRevisionsSize`, `revisionCount`, `childrenCount`, `parentCount`, `ownedLabelCount`, `ownedRelationCount`, `targetRelationCount` and `random`. The other [properties of a note](#properties-of-a-note) work too, except `content`, `rawContent` and `text`. Trilium compares the values as for [an `orderBy` in the query](#order-and-limit-in-the-query). The name of a label doesn't work. With such a value, the results have no particular order.

Some combinations behave in a way that a program must know:

*   **`#limit` needs an `#orderBy`** with a property, or an [`orderBy` in the query](#order-and-limit-in-the-query). With `#orderBy=relevancy`, Trilium ignores the limit. Without any order, it takes the first notes that it finds, in no particular order, and a query with words can then have more results than the limit.
*   **`#orderBy` needs an `#orderDirection`.** A writer always writes both, because the interface shows a missing direction as ascending, but the results are descending.
*   **`orderBy` and `limit` in the query** are applied first, and the labels `#orderBy` and `#limit` after them. An `#orderBy` with a property sorts only the notes that the `limit` in the query left.
*   **`#ancestorDepth` needs an `~ancestor`** other than `root`, and has no effect with `~ancestor=root`. Without an `~ancestor`, the depth counts from the note that the user has hoisted, and has no effect when no note is hoisted. The shortest way to a note counts when the note has several branches. Trilium ignores a value that doesn't start with `eq`, `gt` or `lt`.
*   **`#fastSearch=false`** turns the fast search on, because any value does. The same is true for `#includeArchivedNotes` and `#debug`. To turn one off, delete the label.
*   **Notes that are only below the built-in note `_hidden`** are never results, unless the `~ancestor` is one of them.
*   **Default values of the interface.** When the user adds a setting to a search, Trilium writes `#orderBy=relevancy`, `#limit=10`, `~ancestor=root` or `~searchScript=root`, until the user changes the value.

All of these attributes can also be [inherited](../Attributes.md?bookmark=inheritance).

### Scripts instead of a query

The relation `~searchScript` points to a [backend script](Code%20notes.md?bookmark=scripts), which returns the results as an array of notes or of note IDs. With this relation, `#searchString` and all other attributes of the query have no effect.

*   The search has no results when the target isn't a note of the type `code`, `file` or `launcher` whose MIME type starts with `application/javascript` and ends with `env=backend`, or when the user doesn't [allow backend scripts](Code%20notes.md?bookmark=mime-types-of-scripts). This is also the case for `~searchScript=root`, where the user didn't choose a script yet.
*   Trilium runs the script each time it needs the results. A program that copies a search from an untrusted source writes the relation as [`~disabled:searchScript`](../Attributes.md?bookmark=disabled-attributes).

## The results

Trilium runs the search when the user opens the note or expands it in the tree, and shows the results as if they were child notes. The database has no branch and no list for them.

*   A reader that needs the results must run the query itself. Otherwise, it shows the query, which is all that the note contains.
*   The search itself and `root` are never among the results. Trilium removes them at the end, so they still count for a limit. A query with words usually finds the search itself too, because the words are in its `#searchString`. With `#limit=1`, such a search can therefore show nothing. The condition `note.type != search` prevents this. The note `_hidden` can be a result, for example of `#!city`, and a reader can leave it out.
*   A search can't have real child notes. Trilium moves a note below a search [under `root`](../Writing%20to%20a%20database.md?bookmark=what-trilium-checks-and-repairs).
*   The results can have the same views as the notes of a [collection](Collections.md?bookmark=how-the-view-is-chosen), with the label `viewType` and an attachment with the configuration. Without the label, the view is `searchPreview`, a list that shows where the query matches.

## Bulk actions

A search can have actions that change all of its results at once. Each action is a label `action` with a JSON object as its value. Trilium runs the actions only when the user asks for it.

```json
{"name":"renameNote","newTitle":"${note.dateCreatedObj.format('YYYY-MM-DD')} ${note.title}"}
```

The field `name` selects the action, and it is the only field that every action has. All values are strings, except `keepTranslations`, which is a boolean:

| `name` | Other fields | What the action does with each result |
| --- | --- | --- |
| `addLabel` | `labelName`, and optionally `labelValue` | Adds the label, even when the note already has one with this name |
| `updateLabelValue` | `labelName`, `labelValue` | Changes the value of all labels with this name |
| `renameLabel` | `oldLabelName`, `newLabelName` | Replaces the labels with labels of another name and the same value. The [translations](../Attributes.md?bookmark=translations) get the new name too, unless the note already has a label with this name, or the name can't have translations. |
| `deleteLabel` | `labelName`, and optionally `keepTranslations` | Deletes all labels with this name and their translations. If `keepTranslations` is `true`, the translations stay. The interface never writes this field, and removes it when the user edits the action. |
| `addRelation` | `relationName`, `targetNoteId` | Adds the relation |
| `updateRelationTarget` | `relationName`, `targetNoteId` | Changes the target of all relations with this name |
| `renameRelation` | `oldRelationName`, `newRelationName` | Replaces the relations with relations of another name and the same target |
| `deleteRelation` | `relationName` | Deletes all relations with this name |
| `renameNote` | `newTitle` | Changes the title: see [Titles with values](#titles-with-values) |
| `moveNote` | `targetParentNoteId` | Moves the note under this parent. When the note has several parents, it stays there and gets another branch under the new one. |
| `convertNote` | `conversion`: `htmlToMarkdown` or `markdownToHtml` | Turns a text note into a Markdown note, or a Markdown note into a text note, and adds a revision before. It doesn't change other notes. |
| `saveRevision` | Optionally `revisionName` | Adds a [revision](../Content%20storage.md?bookmark=revisions) with this description |
| `deleteNote` | None | Deletes the note |
| `deleteRevisions` | None | Erases all revisions of the note |
| `executeScript` | `script` | Runs this JavaScript with the variables `note` and `api`. Trilium saves the note afterward. |

*   **The order.** Trilium takes one result after the other, and runs all actions on it. The label with the earliest `utcDateModified` comes first. The `position` is only the order in which the user sees the actions. A writer gives the labels ascending dates and ascending positions, in the same order.
*   **The attributes.** The actions change only the attributes that a result has itself, not the inherited ones.
*   **Incomplete actions.** An action that the user added but didn't fill in is only `{"name":"addLabel"}`, for example. A writer must fill in all fields that aren't optional. In particular, `labelName`, `relationName`, `oldLabelName` and `oldRelationName` must not be missing or empty. Without the name, an action that deletes, renames or changes something can apply to all labels or all relations of the note. For example, `{"name":"deleteRelation"}` deletes all its relations.
*   **Unknown actions.** The value must be a JSON object. Trilium skips a value that isn't JSON, and an unknown `name`, and runs the other actions. If the value of one label `action` is `null`, none of the actions of the search runs. When the user edits an action, Trilium writes the whole object again and drops the fields that aren't in the table.
*   **Scripts.** The action `executeScript` works only when the user allows backend scripts. It has full access to the document, so a program that copies a search from an untrusted source leaves this action out.

The built-in note `_bulkAction`, which has the type `doc`, can also have such labels. These are the actions that the user last prepared for the notes that they selected in the tree.

### Titles with values

The field `newTitle` of the action `renameNote` can contain expressions between `${` and `}`. Trilium replaces each one with a value of the note that it renames, which the expressions call `note`:

| Expression | Value |
| --- | --- |
| `${note.title}` | The current title |
| `${note.noteId}`, `${note.type}`, `${note.mime}` | The ID, the type and the MIME type |
| `${note.isProtected}` | `true` or `false` |
| `${note.dateCreated}`, `${note.dateModified}`, `${note.utcDateCreated}`, `${note.utcDateModified}` | The dates, in the same form as in the database |
| `${note.dateCreatedObj.format('YYYY-MM-DD')}`, `${note.utcDateCreatedObj.format('YYYY')}` | The date of the creation in a [format of Day.js](https://day.js.org/docs/en/display/format) |
| `${note.getLabelValue('status')}`, `${note.getRelationValue('author')}` | The value of the first label with this name, which is never a [translation](../Attributes.md?bookmark=translations), or the note ID of the first relation. Without one, the expression gives no text. |
| `${note.getLabelValues('status')}` | The values of all labels with this name, separated by commas |

Trilium doesn't change the text outside the expressions. The names can be in single or double quotes. With any other expression, such as `${1+1}`, the note keeps its title. A `${` without a `}` is ordinary text.

## Writing a search

1.  [Add a note](../Notes%20and%20branches.md?bookmark=adding-a-note) with the type `search`, an empty `mime` and empty content.
2.  Add the label `searchString` with the [query](#the-query).
3.  Add only the other attributes that the search needs. To sort the results by a property, such as the title, write the labels `orderBy` and `orderDirection` together. To sort them by the value of a label, write an [`orderBy` into the query](#order-and-limit-in-the-query) instead, and start the query with a `#`.

## Older forms

| Form | What a reader does |
| --- | --- |
| The content is `{"searchString":"..."}`, and the label `searchString` is missing | It takes the query from the content. Trilium wrote this form up to v0.45, and it can still be in protected notes and in revisions. |
| The content is the query as plain text, and the label `searchString` is missing | It takes the content as the query. AI assistants create such notes with the [tool](AI%20chats.md?bookmark=tools-of-trilium) `create_note`. |
| The query is a `=` and the name of a relation of the note | The relation points to a script that returns the results. Trilium used this form up to v0.45. Now it reads such a query as a search for a [whole word](#words). |
| The action `deleteNoteRevisions` | It reads it as `deleteRevisions`. Trilium skips this action. |

Trilium itself never reads the content of a search. It shows all notes as the results of the first two forms.
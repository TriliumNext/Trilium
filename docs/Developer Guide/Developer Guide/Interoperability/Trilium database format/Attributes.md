# Attributes
An attribute gives a note a named value. There are two kinds:

*   A **label** has text as its value, such as `#color=red`. The value can be empty, as in `#archived`.
*   A **relation** points to another note, such as `~author=aBcDeFgHiJkL`. Its value is the ID of that note.

Users create attributes with any name. Trilium also gives a meaning to many names, which are listed in the [Attribute reference](Attribute%20reference.md). The `#` and the `~` only appear in the interface and in this documentation. In the database, the `type` column shows the kind.

## The attributes table

| Column | Type | Description |
| --- | --- | --- |
| `attributeId` | Text | The primary key: see [Identifiers](Values.md?bookmark=identifiers) |
| `noteId` | Text | The note that has the attribute |
| `type` | Text | `label` or `relation` |
| `name` | Text | The [name](#names), without the `#` or the `~` |
| `value` | Text | The value of a label, or the note ID of a relation. An empty value is an empty string, never `NULL`. |
| `position` | Integer | The order in which Trilium shows the attributes of the note, usually in steps of 10 |
| `isInheritable` | Integer | `1` when the notes below this note [inherit](#inheritance) the attribute. The column allows `NULL`, which means `0`. |
| `isDeleted`, `deleteId` | Integer, text or `NULL` | See [Deleting and erasing](Deleting%20and%20erasing.md) |
| `utcDateModified` | Text | When the row last changed. When a note has several attributes with the same name, this date usually decides [which one counts](#several-attributes-with-the-same-name). |

Trilium never changes a correct type, a correct [name](#names) or the `isInheritable` of a row. Instead, it marks the row as deleted and adds another one. The only exception is an attribute of a built-in note that has the name of a built-in attribute: Trilium can [change its type](Built-in%20notes.md?bookmark=what-trilium-restores) in the same row. The value changes in place, but when the user changes the target of a relation in a [field](#fields), Trilium replaces the row. The [check of the database](Writing%20to%20a%20database.md?bookmark=what-trilium-checks-and-repairs) corrects a wrong type or name in the same row, and Trilium also corrects a wrong name the next time that it saves the row.

Attributes of [protected notes](Protected%20notes.md) aren't encrypted.

### Names

A name consists of one or more letters, digits, `_` and `:`. Letters and digits of all languages are allowed: the characters of the Unicode categories L and N. When Trilium saves an attribute, it replaces every other character with `_`, and it refuses a name that is empty or has only white space. The [check of the database](Writing%20to%20a%20database.md?bookmark=what-trilium-checks-and-repairs) replaces these characters in all rows, and changes an empty name to `unnamed`. Combining marks are replaced too, so normalize a name to NFC before writing it. Names in writing systems that need such marks even in NFC, such as Devanagari and Thai, lose them.

Names are case-sensitive: `iconclass` isn't `iconClass`. However, a search ignores the case, and so does Trilium when it looks through the whole document for a label such as `run`, `widget`, `appCss` or `inbox`. The case of the value doesn't matter there either, so a script with `#RUN=FRONTENDSTARTUP` runs. A writer uses each name with the case that the [Attribute reference](Attribute%20reference.md) shows.

The colon has no meaning of its own. By convention, it separates a prefix, as in `board:groupBy`. Five prefixes change what an attribute does:

| Prefix | Meaning |
| --- | --- |
| `label:`, `relation:` | [Defines](#definitions) another attribute |
| `child:` | Applies to [new children](#attributes-for-new-children) |
| `locale:<language>:` | Is the [translation](#translations) of another label |
| `disabled:` | Turns off an [attribute that runs code or loads content](#disabled-attributes) |

Prefixes can be combined. For example, `#child:label:rating` gives each new child a definition. Trilium writes `disabled:` before all other prefixes, as in `#disabled:child:run`.

### Values

The value of a label is always text. It can have any length, and contain line breaks. Bind it as text: if you bind the number 42 as a floating-point value, SQLite stores the text `42.0`.

Many labels are flags. The value `false` turns a flag off, and every other value, including the empty one, turns it on. So `#readOnly` and `#readOnly=true` are the same, and `#readOnly=false` overrides an inherited label. Some flags, such as `archived`, are on with every value, even with `false`. The [Attribute reference](Attribute%20reference.md) marks them.

A relation must point to a live note. When that note is deleted, Trilium also deletes the relation. A relation can also point to a page of the in-app help, whose ID starts with `_help`. These pages are notes that [aren't in the database](Built-in%20notes.md?bookmark=notes-that-are-not-in-the-database). A reader [ignores](Reading%20a%20database.md?bookmark=problems-in-the-data) a relation to any other note that is missing or deleted.

### Several attributes with the same name

A note can have several attributes with the same type and name, for example two labels `tag` with different values. Each is a row of its own.

Where Trilium needs a single value, for example for `#iconClass`, the first one counts:

*   **A reader** sorts them by `utcDateModified`, and with the same date by the `rowid`, which is the order in which the rows were inserted. The `rowid` isn't synchronized, so it can differ between devices. Some labels of events and reminders have [an order of their own](Calendars%2C%20tasks%20and%20reminders.md?bookmark=which-label-counts).
*   **A writer** inserts such attributes in the order in which they count, and gives them ascending positions. Their dates can be equal, but an attribute that comes later must not have an earlier date.

This statement gives the note's own attributes in the order in which they count. For the `+`, see [Index selection in large documents](Reading%20a%20database.md?bookmark=index-selection-in-large-documents):

```sql
SELECT type, name, value, isInheritable
FROM attributes
WHERE noteId = :noteId AND +isDeleted = 0
ORDER BY utcDateModified, rowid;
```

Trilium doesn't sort the attributes when it loads them, and uses the first one that SQLite returns. SQLite normally returns them in this order, because it reads the table through the index on `isDeleted` and `utcDateModified`. In a database without deleted attributes, SQLite might read the table directly. Then only the order of insertion counts, which makes a difference when the value of an attribute was changed after another one was added.

When the value or the `position` of a label changes, its date changes too. The label then comes after the others with the same name, and one of them counts.

## Inheritance

A note has its own attributes, and it inherits others in two ways:

*   **From the notes above it**: the attributes with `isInheritable` set to `1`, from every parent and from all the notes above the parents.
*   **From a template**: all the attributes of the note that a relation `~template` or `~inherit` points to, including those that aren't inheritable.

```mermaid
flowchart TD
    projects["Projects<br/>#status=open (inheritable)<br/>#owner=Ana"]
    template["Task template<br/>#template<br/>#priority=low"]
    task["Write the report<br/>#priority=high<br/>~template"]
    projects -- child --> task
    task -. "~template" .-> template
```

In this example, _Write the report_ has these attributes, in this order: its own `#priority=high` and `~template`, then `#status=open` from _Projects_, then `#priority=low` from the template. It doesn't have `#owner`, which isn't inheritable, nor `#template`, which only marks the template itself. For `#priority`, the first one counts, so the value is `high`.

These are the complete rules. For a note N, start with `attributes(N, nothing)`:

```
attributes(N, path):
    if N is in path: return nothing                         (a protection against cycles)
    path = path + N

    result = the live attributes of N, by utcDateModified, then by rowid
    if N is not root and not _hidden:
        for each live branch of N, by notePosition, then by utcDateModified, then by rowid:
            P = the parent of this branch, if it is a live note
            result += the inheritable ones of attributes(P, path)

    inherited = nothing
    for each relation in result named "template" or "inherit" whose target T is a live note:
        inherited += attributes(T, path), without the labels "template" and "workspaceTemplate"

    return result + inherited, with each attributeId only once, where it occurs first
```

*   The relation `~template` or `~inherit` can itself be inherited from a parent, and then it works in the same way.
*   The inheritable attributes of a template also reach the children of the note that uses it.
*   The notes under `_hidden` inherit nothing from `root`.
*   There is a cycle, for example, when the template of a note is below this note. Trilium's own result can then lack some of the attributes, and which ones depends on the note that it computes first. For this reason, don't put the template of a note below this note.
*   When several parents pass down an attribute with the same name, which one counts depends on the order in which Trilium loaded the branches. This is normally the order above, and a reader uses it too. However, the interface often takes the parents in another order. For a note that has children, this is the order of the parents' note IDs. For the other notes, it depends on which parts of the tree are expanded.
*   When a note has an attribute of its own and inherits another one with the same name, both are in the result. A program that needs one value takes the first one. So the value of the note itself comes before the values from its parents, and these come before the values from its template.

If you only export the data, you can store the attributes of each note as they are, without computing the inheritance.

### Templates

A note with the label `#template` is a template. When the user creates a note from it, Trilium adds the relation `~template` to the new note, and copies the type, the MIME type, the content, the attachments and the children of the template into it. Pictures are an exception: the content of the new note keeps its links to the pictures of the template, and Trilium copies these pictures when it next saves the content. A canvas never gets them. Later changes of the template don't change the copies.

When a note gets `~template` later, or through [`~child:template`](#attributes-for-new-children), Trilium copies the type, the MIME type and the content only if both notes have text content, and the note's own content is empty or only white space. It copies the children only if the note has none and isn't below the template, and it never copies the attachments.

The attributes aren't copied: the note inherits them through the relation, so a later change of the template's attributes also applies to the note.

For example, _Book_ is a template with the ID `bOoKtEmPlAt3`, and _The Odyssey_ is a note that the user created from it and gave a rating:

| Note | Attributes | Content |
| --- | --- | --- |
| _Book_ | `#template`, `#label:rating="promoted,single,number,precision=1"` | `<p>Summary:</p>` |
| _The Odyssey_ | `~template=bOoKtEmPlAt3`, `#rating=4.5` | `<p>Summary:</p>`, a copy |

The [definition](#definitions) of `rating` doesn't have to be inheritable, because the note gets all the attributes of its template. The value is a label of _The Odyssey_ itself.

When you create a note from a template, you must copy the type, the MIME type, the content, the attachments and the children yourself. Copy everything below the template: each note becomes a new note with a new ID, and with copies of its content, its attachments and its own attributes. In the copies, replace the IDs of the copied notes and attachments with the new ones, in the content and in the relations. The relation `~inherit` only passes on the attributes, without any copying.

### Attributes for new children

An attribute whose name starts with `child:` is meant for the children of the note. When a child is created, for example by the user, a script or an import, Trilium adds the attribute to it without the prefix, with the same type, value, position and `isInheritable`. For example, `#child:status=new` on a note gives each new child its own `#status=new`. `~child:template` sets the template of new children, unless another template was chosen for the child, or a note type other than the type of the template.

This happens once, when the child is created. Existing children don't change, and a note that is moved, cloned or duplicated into the parent gets nothing. The parent can also inherit an attribute that starts with `child:`, which then applies to its new children too. Trilium removes only one prefix: `#child:child:status` gives the child `#child:status`, which applies to the child's own new children.

## Translations

A label can have a translation of its value for each language in which Trilium can be displayed. A translation is a label of its own. Its name consists of `locale:`, the language, a colon and the name of the translated label. For example, a note can have these labels:

| Label | Meaning |
| --- | --- |
| `#greeting=Hello` | The default, for every language without a translation |
| `#locale:ro:greeting=Salut` | The Romanian translation |
| `#locale:en_GB:greeting=Hiya` | The translation for British English |

The language is one of the [language IDs](Option%20reference.md?bookmark=language-ids) that the option `locale` can have. A name can't contain a hyphen, so `en-GB` is written `en_GB`. The case matters.

Only labels can have translations, and only those with one of these names:

*   A name that belongs to the user, unless it starts with one of the five [prefixes](#names).
*   A name with the mark _can be translated_ in the [Attribute reference](Attribute%20reference.md).

If a name starts with `locale:` but the language or the rest of the name doesn't follow these rules, the label is an ordinary one, as in `#locale:xx:greeting` or `#locale:ro:color`.

A program finds the text for a language in these steps:

1.  Take the label with the name of the default that [counts](#several-attributes-with-the-same-name) for the note, which can be an [inherited](#inheritance) one. Without this label, there is no text. If its value is empty, the text is empty in every language.
2.  Take the own labels of the note **that has this label**. Among them, look for a translation into the language with a value that isn't empty.
3.  If there is none, look in the same way for a translation into the base language. This is the part of the language ID before the `-` or the `_`, such as `pt` for `pt_br`.
4.  If there is none either, take the value of the label.

An inherited label therefore keeps its translations, even if they aren't inheritable themselves.

Trilium uses the translations in the interface and in the scripts of the user. Everything that must be the same in every language uses the default: searches, the [order of children](Sorted%20children.md), [collections](Note%20types/Collections.md), [fields](#fields), titles from template text and shared pages.

When a program renames or deletes a label, it should also rename or delete the translations of the label on the same note. Otherwise, they apply again as soon as the note gets a label with the old name. To give new children a translation, write the prefix `child:` before the whole name, as in `#child:locale:ro:greeting=Salut`.

## Definitions

A label whose name starts with `label:` or `relation:` defines another attribute: its type, how many values it has, and whether the note shows it as a field. The rest of the name is the name of the defined attribute. For example, `#label:rating="promoted,single,number,precision=1"` defines the label `rating`. Definitions are usually inheritable, so that one definition serves all the notes below.

A definition is itself a label: its `type` is `label`, even when it defines a relation. It doesn't create the attribute, and it doesn't restrict it. The attribute itself, such as `#rating=4.5`, is an ordinary row of its own. When several definitions of a name apply to a note, the first one in the [order of the inheritance](#inheritance) counts. For the part `inverse`, all of them count.

The value is a list of parts, separated by commas:

| Part | Meaning |
| --- | --- |
| `promoted` | The note shows the attribute as a [field](#fields) above its content |
| `single` or `multi` | Whether the note can have one or several attributes with this name. `single` is the default. |
| `text`, `textarea`, `number`, `boolean`, `select`, `date`, `datetime`, `time`, `url`, `email`, `phone`, `color` | The type of the values of a label. `text` is the default. |
| `alias=<name>` | The name that the interface shows for the attribute |
| `precision=<digits>` | For `number`: the number of digits after the decimal point |
| `options=<a>;<b>;<c>` | For `select`: the choices, in their order |
| `inverse=<name>` | For relations: when note A has the relation to B, Trilium gives B the relation with this name to A |

*   Trilium writes the parts in the order `promoted`, `alias`, `single` or `multi`, the type, and then `precision`, `options` or `inverse`. A reader must accept any order, ignore spaces around a part, and skip unknown parts. The parts are case-sensitive. When two parts of the same kind are present, the last one counts.
*   In an alias, a comma is written `%2C` and a percent sign `%25`. In an option, a semicolon is also written `%3B`. Decode `%25` last. A reader ignores empty options.
*   With `multi`, each value is a row of its own. A [field](#fields) and the [table view](Note%20types/Collections.md?bookmark=rows-and-cells) of a collection show them in different orders.
*   Trilium stores both relations of a pair with `inverse`, and both have the same `isInheritable`. A program that adds or deletes one of them must do the same with the other one: see the [example](#inverse-relations). When a relation gets another target, delete the inverse relation of the old target and add one to the new target. Trilium itself doesn't delete the old one when it changes the target in the same row, so a database can have an inverse relation without its counterpart.

The type in the definition decides how Trilium writes the value of the defined label. The value is always text, and nothing checks it against the definition:

| Type | Value of the label |
| --- | --- |
| `text`, `textarea`, `url`, `email`, `phone` | The text as the user entered it. `textarea` can have line breaks. |
| `number` | A decimal number with a point, such as `4.5` |
| `boolean` | `true` or `false`. Unlike for a flag, only the value `true` counts as true. An empty value, any other text and a missing label count as `false`. |
| `select` | One of the options, unescaped |
| `date` | `2026-12-26` |
| `datetime` | `2026-12-26T14:30`, in local time. A reader must also accept seconds, and an offset such as `+02:00` or `Z` at the end. |
| `time` | `14:30` |
| `color` | `#ff8800`, or another CSS color |

An empty value means that the user cleared the field.

### Fields

A note has a field for each definition with `promoted` that applies to it, unless the flag [`hidePromotedAttributes`](Attribute%20reference.md?bookmark=state-and-look-of-a-note) is on or the note has `#viewType=table`. The fields are grouped by the note that has the definitions. The groups are in the order of the IDs of these notes, compared by their character codes. In a group, the fields are in the order of the `position` of the definitions.

*   With `single`, the field shows the note's own value with the lowest `position`, even when it is empty. If the note has no value of its own, the field shows the inherited one that [counts](#inheritance).
*   With `multi`, the field shows the note's own values in the order of `position`, without empty ones and without the inherited ones.
*   A value that the user enters becomes an attribute of the note itself, even in a field that showed an inherited one.

### Inverse relations

These are all the attributes for one pair. _Library_ is above the two other notes, and its definitions are inheritable:

| Note | ID | Attributes |
| --- | --- | --- |
| _Library_ | `lIbRaRyNoTe1` | `#relation:author="promoted,single,inverse=wrote"`, `#relation:wrote="promoted,multi,inverse=author"` |
| _The Odyssey_ | `knDhBUJhyPYY` | `~author=PGwMmLYFNbTs` |
| _Homer_ | `PGwMmLYFNbTs` | `~wrote=knDhBUJhyPYY` |

When the user adds `~author` to _The Odyssey_, Trilium finds the first definition and adds `~wrote` to _Homer_. The second definition does the same in the other direction. A definition only has an effect for the notes that have or inherit it.

## Disabled attributes

Some attributes run code, load content from elsewhere or raise notifications, for example `#run`, `#webViewSrc` or `#reminder`. To turn one off without losing its value, Trilium deletes the row and [adds another one](#the-attributes-table) with the prefix `disabled:` before the name. For example, `#disabled:run=frontendStartup` does nothing, and removing the prefix turns the attribute on again. An import with [_Safe import_](../Trilium%20ZIP%20export%20format/Importing%20an%20archive.md?bookmark=safe-import) adds the prefix to all such attributes, except for `#map:style` and `~map:image`. The [Attribute reference](Attribute%20reference.md) marks these names with _can be disabled_. In _Options_ → _Content Manager_, the user can also turn off five attributes that don't have this mark: `#template`, `#snippet`, `#textSnippet`, `#appTheme` and `#appCss`.

The label `#disabled:canvasLibrary` has no form without the prefix. It turns off an [Excalidraw library](Note%20types/Canvas.md?bookmark=library-files), which Trilium recognizes by its MIME type or its name, and not by an attribute. Trilium adds the label when the user turns the library off, and deletes it when the user turns the library on again.

> [!WARNING]
> Nothing disables the attributes that are already in a database. [Frontend scripts](Note%20types/Code%20notes.md?bookmark=mime-types-of-scripts), for example with `#run=frontendStartup` or `#widget`, run at the next start, without a question to the user. Only backend scripts need a permission, which the user gives in the [configuration of the installation](Database%20file.md?bookmark=the-data-directory). A program that converts data from an untrusted source must write these attributes with the prefix `disabled:` before the whole name, as in `#disabled:child:run`. It must compare the names without regard to upper and lower case, and without any `child:` at the start: `#child:child:run` needs the prefix too.

## Derived attributes

Some attributes repeat what is already in the content of a note, so that Trilium can find links without reading the content. The relations `internalLink`, `imageLink`, `includeNoteLink` and `relationMapLink`, and the label `internalBookmark`, belong to this group. A program that changes content has to know them: see [Derived attributes](Note%20types/Links%20and%20embeds.md?bookmark=derived-attributes).

## Writing attributes

*   Add a row with a new `attributeId`, and write its [entity change](Entity%20changes.md?bookmark=writing-an-entity-change).
*   For the `position`, take the highest position among the live attributes of the note plus 10, or 10 for the first attribute. Trilium includes the inherited ones, so its own numbers can be higher. The number only affects the order in which the attributes are shown, which value a [field](#fields) shows, and which label of an event or a reminder [counts](Calendars%2C%20tasks%20and%20reminders.md?bookmark=which-label-counts).
*   To change the value of a label, update the row and its `utcDateModified`. For another name, type or `isInheritable`, [replace the row](#the-attributes-table), as Trilium does. To remove an attribute, [mark it as deleted](Deleting%20and%20erasing.md?bookmark=marking-a-row-as-deleted).
*   Don't write the labels `reminder:state`, `reminder:activated` and `reminder:mark`: they are [managed by Trilium](Calendars%2C%20tasks%20and%20reminders.md?bookmark=writing-a-reminder).
*   Don't add attributes to the [built-in notes](Built-in%20notes.md?bookmark=rules-for-a-writer), unless their page says that a program can.
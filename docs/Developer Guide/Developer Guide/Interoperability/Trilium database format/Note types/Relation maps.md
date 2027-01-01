# Relation maps
A relation map shows other notes as boxes, and their relations as lines between the boxes. The note has the `type` `relationMap` and the `mime` `application/json`. Its content is a format of Trilium itself, with only the positions of the boxes. The lines come from the [relations](../Attributes.md) of the notes on the map.

This is the content of a map with the notes _Homer_, _Iliad_ and _Odyssey_, in this order. Trilium stores it without line breaks:

```json
{
  "notes": [
    {"noteId": "PGwMmLYFNbTs", "x": 300, "y": 40},
    {"noteId": "7Ix5iafD1zqW", "x": 80, "y": 240},
    {"noteId": "knDhBUJhyPYY", "x": 520, "y": 240}
  ],
  "transform": {"x": 0, "y": 0, "scale": 1}
}
```

These notes have six relations, and Trilium draws three lines:

| Relation in the database | Line on the map |
| --- | --- |
| _Homer_ `~wrote` _Iliad_, and _Iliad_ `~author` _Homer_ | One line for both, because the names are [inverse](#inverse-relations) |
| _Homer_ `~wrote` _Odyssey_, and _Odyssey_ `~author` _Homer_ | One line for both |
| _Iliad_ `~sequel` _Odyssey_ | One line |
| _Odyssey_ `~internalLink` _Iliad_ | None. Trilium [derived](Links%20and%20embeds.md?bookmark=derived-attributes) this relation from a link in the text. |

```mermaid
flowchart TD
    homer["Homer"] <-- "wrote, author" --> iliad["Iliad"]
    homer <-- "wrote, author" --> odyssey["Odyssey"]
    iliad -- "sequel" --> odyssey
```

## The content

| Key | Type | Meaning |
| --- | --- | --- |
| `notes` | Array of objects, required | The notes on the map. The order matters only where two boxes overlap: the later one is on top. |
| `notes[].noteId` | String, required | The ID of the note. Each note is on a map at most once. |
| `notes[].x`, `notes[].y` | Number, required | The top left corner of the box, in pixels. `y` grows downward. Negative values and decimals are valid. |
| `notes[].title` | String, optional | The title that the note had when the user dropped or pasted it on the map. Trilium never reads or updates this copy, so a reader ignores it. |
| `transform` | Object, required | The part of the map that the user saw last |
| `transform.x`, `transform.y` | Number, required | The shift of the map, in pixels of the screen |
| `transform.scale` | Number, required | The zoom. `1` is 100%, and the user can choose `0.3` to `2`. |

When one of the three numbers of `transform` is missing, a reader uses `0` for `x` or `y`, and `1` for `scale`. In Trilium, the user can't move such a map.

A point of the map appears at this position, measured from the top left corner of the area that shows the map:

```
x on the screen = x * transform.scale + transform.x
y on the screen = y * transform.scale + transform.y
```

Trilium ignores other keys. It keeps them at the top level and in the entries of `notes`, but removes them from `transform` when the user moves the view.

### The boxes

The content has neither the text of a box nor its size:

*   A box shows the current title of the note, its [icon and its color](../Attribute%20reference.md?bookmark=state-and-look-of-a-note).
*   It is 150 pixels wide, and as high as the title needs: about 36 pixels for one line, and about 17 more for each further line. A long title gets line breaks, even inside a word. At a negative `x`, a box with a long title can be wider, up to 200 pixels.

## The lines

A line is a relation between two notes on the map. A relation gives a line when all of these conditions are true:

1.  The relation is live. The note that owns it and its target are live notes, and both are on the map.
2.  The relation isn't one of `internalLink`, `imageLink`, `includeNoteLink` and `relationMapLink`, which Trilium [derives from content](Links%20and%20embeds.md?bookmark=derived-attributes), or the label `displayRelations` names it.
3.  The labels of the map allow its name:

| Label of the map | Value | Effect |
| --- | --- | --- |
| `displayRelations` | Names of relations, separated by commas. Spaces around a name have no meaning, and an empty value has no effect. | The map shows only these relations, even when Trilium derived them. |
| `hideRelations` | The same | The map shows all relations except these. When `displayRelations` has a value, this label has no effect. |

The map can also [inherit](../Attributes.md?bookmark=inheritance) these two labels.

A relation always starts at the note that owns it. When another note inherits the relation, the map doesn't draw a line from that note.

This statement gives the relations that a map without the two labels shows. It uses the JSON functions, which SQLite has since version 3.38. Two [inverse relations](#inverse-relations) between the same notes are two rows of the result, but one line on the map. The content must be valid JSON, so check first that it isn't empty, and [decrypt](../Protected%20notes.md) the content of a protected map:

```sql
WITH boxes AS (
    SELECT json_extract(entry.value, '$.noteId') AS noteId
    FROM notes
    JOIN blobs ON blobs.blobId = notes.blobId
    JOIN json_each(CAST(blobs.content AS TEXT), '$.notes') AS entry
    WHERE notes.noteId = :mapNoteId
)
SELECT attributes.noteId AS source, attributes.name, attributes.value AS target
FROM attributes
JOIN notes AS sources ON sources.noteId = attributes.noteId AND +sources.isDeleted = 0
JOIN notes AS targets ON targets.noteId = attributes.value AND +targets.isDeleted = 0
WHERE attributes.type = 'relation'
    AND +attributes.isDeleted = 0
    AND attributes.name NOT IN ('internalLink', 'imageLink', 'includeNoteLink', 'relationMapLink')
    AND attributes.noteId IN (SELECT noteId FROM boxes)
    AND attributes.value IN (SELECT noteId FROM boxes)
ORDER BY attributes.noteId, attributes.position;
```

### Inverse relations

The names of two relations are inverse because of a [definition](../Attributes.md?bookmark=definitions) with `inverse`, for example `#relation:author="promoted,single,inverse=wrote"`. Trilium takes the definitions that the notes on the map own or inherit. Each of them works in both directions: `author` is then also the inverse of `wrote`, even when `wrote` has a definition of its own without `inverse`. When two definitions give a name different inverses, the result depends on the order in which Trilium reads the notes.

| Relations between two notes | Line |
| --- | --- |
| One relation | An arrowhead at the target, and the name at the middle of the line |
| A relation, and one with the inverse name | One line with an arrowhead at each end. Each name is near the note that owns this relation. |
| Two relations with the same name in opposite directions, when the name is its own inverse | One line with an arrowhead at each end, and the name once, at the middle. `internalLink` is always its own inverse. |

### The shape of the lines

The shape of a line isn't stored, so a program is free to draw its own. Trilium draws a straight line between the centers of the boxes, and ends it at their borders. Several lines between the same two boxes are curves, 30 pixels apart. A relation of a note to itself is a loop at the top right corner of its box.

## Outside the content

| What | Where it is |
| --- | --- |
| The notes themselves | Anywhere in the tree. A note that the user creates on the map is a child of the map. |
| The relation `relationMapLink` | The map has one for each note on it, as a [derived attribute](Links%20and%20embeds.md?bookmark=derived-attributes). |
| `displayRelations`, `hideRelations` | [Labels](#the-lines) of the map |
| A picture | Nowhere. A relation map has no [stored picture](../Note%20types.md?bookmark=pictures-of-notes) and no other attachments. |

## Unexpected content

| Content | What Trilium does |
| --- | --- |
| Empty content, invalid JSON, or JSON without `notes` or without `transform` | It shows an empty map, and doesn't change the content. The next change on the map replaces the content, even when the user only moves the view. |
| An entry whose note doesn't exist or is deleted | It shows no box. When the user opens the map, Trilium removes the entry from the content, even when the map is read-only. |
| An entry without `x` or `y` | It uses 0 for the missing number, and shows the box without its lines. |
| Two entries for the same note | It shows two boxes, and draws the lines only to the second one. When the user moves the second box, Trilium stores the new position in the first entry. |

A program that copies or changes a map keeps the entries of deleted notes, because Trilium can restore a note until it is [erased](../Deleting%20and%20erasing.md).

## Writing a map

*   Write both `notes` and `transform`, even for a map without notes: `{"notes":[],"transform":{"x":0,"y":0,"scale":1}}`. Empty content is valid too.
*   Add only live notes, each of them once. The notes can be anywhere in the tree.
*   Leave enough space between the boxes. Trilium itself places several notes 200 pixels apart in a row, and the rows 100 pixels apart.
*   To add a line, [add a relation](../Attributes.md?bookmark=writing-attributes) to the note where the line starts. When the name has an inverse, add the [inverse relation](../Attributes.md?bookmark=inverse-relations) to the other note too. To remove a line, mark its relations as deleted. The content of the map doesn't change.
*   Write a definition with `inverse` as an inheritable label of a note that is above the notes on the map. Only the notes below the map in the tree inherit a definition on the map itself. When a definition with `promoted` applies to the map note, Trilium also shows an input field for the relation above the map, unless the map has the flag `#hidePromotedAttributes`.
*   Add or delete the [`relationMapLink` relations](Links%20and%20embeds.md?bookmark=what-a-writer-does) when you add or remove notes. The map works without them, but it is then missing in the backlinks of these notes.
*   When a note gets [another ID](Links%20and%20embeds.md?bookmark=when-identifiers-change), change it in `notes` as well.

## Older forms

The content has had this form since the first relation maps in v0.24. Other forms of the content don't exist. A revision from before v0.58 can have the [type `relation-map`](../Note%20types.md?bookmark=older-forms).
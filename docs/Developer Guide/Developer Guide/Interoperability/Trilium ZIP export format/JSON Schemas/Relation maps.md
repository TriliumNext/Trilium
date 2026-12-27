# Relation maps
The data file of a note with the type `relationMap` has the positions of other notes on the map. The lines between them are the relations of these notes, and aren't in the file. The page about [relation maps in the database format](../../Trilium%20database%20format/Note%20types/Relation%20maps.md) has more information.

## Example

```json
{
    "notes": [
        { "noteId": "Kp7wBn3JsD9f", "x": 100, "y": 120 },
        { "noteId": "Fm4zXo8RaP6k", "x": 460, "y": 120 }
    ],
    "transform": { "x": 0, "y": 0, "scale": 1 }
}
```

The note object of this map in the metadata has two attributes, which the import needs to [replace the identifiers](../Links%20in%20an%20archive.md?bookmark=references-in-other-types-of-notes):

```json
[
    { "type": "relation", "name": "relationMapLink", "value": "Kp7wBn3JsD9f", "isInheritable": false, "position": 10 },
    { "type": "relation", "name": "relationMapLink", "value": "Fm4zXo8RaP6k", "isInheritable": false, "position": 20 }
]
```

## Rules that the schema can't check

*   No note is on the map twice.
*   Every `noteId` is the identifier of a note in the archive, or of a note that the document already has. Trilium removes all others from the map when the user opens it.

## Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Content of a relation map note (type relationMap)",
  "type": "object",
  "required": ["notes", "transform"],
  "properties": {
    "notes": {
      "type": "array",
      "description": "The notes on the map, each once. The lines are relations between them.",
      "items": { "$ref": "#/$defs/placedNote" }
    },
    "transform": {
      "type": "object",
      "description": "The part of the map that is shown when the note opens.",
      "required": ["x", "y", "scale"],
      "properties": {
        "x": {
          "type": "number",
          "description": "The place of the origin of the map, in pixels from the left of the pane."
        },
        "y": {
          "type": "number",
          "description": "The place of the origin of the map, in pixels from the top of the pane."
        },
        "scale": {
          "type": "number",
          "description": "The zoom, 1 for 100%. The editor zooms from 0.3 to 2.",
          "exclusiveMinimum": 0
        }
      }
    }
  },
  "$defs": {
    "placedNote": {
      "type": "object",
      "required": ["noteId", "x", "y"],
      "properties": {
        "noteId": {
          "type": "string",
          "description": "The ID of the note. Trilium removes the entry of an unknown note.",
          "minLength": 1
        },
        "x": {
          "type": "number",
          "description": "The left edge of its box, in pixels at a zoom of 100%."
        },
        "y": {
          "type": "number",
          "description": "The top edge of its box, in pixels at a zoom of 100%."
        },
        "title": {
          "type": "string",
          "description": "The title when the note was put on the map. Trilium ignores it."
        }
      }
    }
  }
}
```
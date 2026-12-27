# Mind maps
The data file of a note with the type `mindMap` is a map in the format of the library [Mind Elixir](https://github.com/SSShooter/mind-elixir-core). The page about [mind maps in the database format](../../Trilium%20database%20format/Note%20types/Mind%20maps.md) explains the meaning of the fields.

## Example

```json
{
  "nodeData": {
    "id": "garden",
    "topic": "Garden",
    "children": [
      {
        "id": "plants",
        "topic": "Plants",
        "direction": 0,
        "children": [
          { "id": "tomato", "topic": "Tomato", "hyperLink": "#root/Tomato123456" },
          {
            "id": "basil",
            "topic": "Basil",
            "image": {
              "url": "api/attachments/BasilPhoto12/image/basil.png",
              "width": 120,
              "height": 90
            }
          }
        ]
      },
      {
        "id": "water",
        "topic": "Water",
        "direction": 1,
        "icons": ["bx bx-droplet"],
        "memo": "<p>In the morning.</p>"
      }
    ]
  },
  "direction": 2,
  "arrows": [{ "id": "arrow1", "label": "daily", "from": "water", "to": "tomato" }],
  "summaries": [
    { "id": "summary1", "label": "Good neighbors", "parent": "plants", "start": 0, "end": 1 }
  ]
}
```

## Rules that the schema can't check

*   Every node has a different `id`. The `from` and `to` of an arrow, and the `parent` of a summary, are the `id` of a node.
*   In a summary, `start` isn't larger than `end`, and `end` is smaller than the number of children of the `parent`.
*   The attachment in the `url` of a picture belongs to the same note. The part after `/image/` is its title, percent-encoded.
*   The import [doesn't replace the identifier](../Links%20in%20an%20archive.md?bookmark=references-in-other-types-of-notes) in a `hyperLink` to a note.
*   The file has `/` [in the form that the import finds](../Links%20in%20an%20archive.md?bookmark=characters-in-json-files).

## Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Content of a mind map note (type mindMap)",
  "description": "The format of the library Mind Elixir, which has more fields than these.",
  "type": "object",
  "required": ["nodeData", "direction"],
  "properties": {
    "nodeData": {
      "$ref": "#/$defs/node",
      "description": "The node in the center. The other nodes are its descendants."
    },
    "direction": {
      "type": "integer",
      "description": "The side of the branches: 0 left, 1 right, 2 left and right, 3 below. Without it, the map can take over the side of another map.",
      "enum": [0, 1, 2, 3]
    },
    "arrows": {
      "type": "array",
      "items": { "$ref": "#/$defs/arrow" }
    },
    "summaries": {
      "type": "array",
      "items": { "$ref": "#/$defs/summary" }
    }
  },
  "$defs": {
    "node": {
      "type": "object",
      "required": ["id", "topic"],
      "properties": {
        "id": {
          "type": "string",
          "description": "Unique in the map.",
          "minLength": 1
        },
        "topic": { "type": "string", "description": "The text of the node." },
        "children": {
          "type": "array",
          "items": { "$ref": "#/$defs/node" }
        },
        "expanded": {
          "type": "boolean",
          "description": "false hides the children.",
          "default": true
        },
        "direction": {
          "type": "integer",
          "description": "The side of a child of the center, if the map has both: 0 left, 1 right.",
          "enum": [0, 1]
        },
        "style": {
          "type": "object",
          "description": "CSS properties, such as color, background, fontSize and fontWeight."
        },
        "branchColor": {
          "type": "string",
          "description": "The CSS color of the lines to the node and its children."
        },
        "icons": {
          "type": "array",
          "description": "Icons as CSS classes, such as bx bx-star, or emoji.",
          "items": { "type": "string" }
        },
        "tags": {
          "type": "array",
          "items": {
            "type": ["string", "object"],
            "required": ["text"],
            "properties": {
              "text": { "type": "string" }
            }
          }
        },
        "hyperLink": {
          "type": "string",
          "description": "A web address, or #root/<noteId> for a note."
        },
        "image": { "$ref": "#/$defs/image" },
        "memo": {
          "type": "string",
          "description": "The memo of the node, as HTML. Only Trilium has this field."
        }
      }
    },
    "image": {
      "type": "object",
      "required": ["url", "width", "height"],
      "properties": {
        "url": {
          "type": "string",
          "description": "Usually api/attachments/<attachmentId>/image/<title>."
        },
        "width": { "type": "number", "exclusiveMinimum": 0 },
        "height": { "type": "number", "exclusiveMinimum": 0 },
        "fit": {
          "type": "string",
          "description": "How the image fills its box, as in the CSS property object-fit.",
          "enum": ["fill", "contain", "cover"]
        }
      }
    },
    "arrow": {
      "type": "object",
      "description": "An arrow between any two nodes.",
      "required": ["id", "from", "to"],
      "properties": {
        "id": { "type": "string", "description": "Unique among the arrows." },
        "label": { "type": "string" },
        "from": { "type": "string", "description": "The ID of the first node." },
        "to": { "type": "string", "description": "The ID of the second node." },
        "delta1": {
          "$ref": "#/$defs/offset",
          "description": "The control point of the curve near the first node."
        },
        "delta2": {
          "$ref": "#/$defs/offset",
          "description": "The control point of the curve near the second node."
        },
        "bidirectional": { "type": "boolean" },
        "style": { "type": "object" }
      }
    },
    "offset": {
      "type": "object",
      "required": ["x", "y"],
      "properties": {
        "x": { "type": "number" },
        "y": { "type": "number" }
      }
    },
    "summary": {
      "type": "object",
      "description": "A bracket around neighboring children of a node.",
      "required": ["id", "parent", "start", "end"],
      "properties": {
        "id": { "type": "string", "description": "Unique among the summaries." },
        "label": { "type": "string" },
        "parent": { "type": "string", "description": "The ID of the node with the children." },
        "start": {
          "type": "integer",
          "description": "The index of the first child, from 0.",
          "minimum": 0
        },
        "end": {
          "type": "integer",
          "description": "The index of the last child, not smaller than start.",
          "minimum": 0
        },
        "style": { "type": "object" }
      }
    }
  }
}
```
# Canvas
The data file of a note with the type `canvas` is a drawing in the format of [Excalidraw](https://docs.excalidraw.com/docs/codebase/json-schema). The page about [canvases in the database format](../../Trilium%20database%20format/Note%20types/Canvas.md) explains the meaning of the fields.

## Example

```json
{
  "type": "excalidraw",
  "version": 2,
  "elements": [
    {
      "id": "Kpt2xzHbTzhpZENGY434m", "type": "rectangle", "x": 0, "y": 0, "width": 240, "height": 120, "angle": 0,
      "strokeColor": "#1e1e1e", "backgroundColor": "#b2f2bb", "fillStyle": "solid",
      "strokeWidth": 2, "strokeStyle": "solid", "roughness": 1, "opacity": 100, "seed": 1,
      "roundness": null, "groupIds": [], "frameId": null, "boundElements": [], "locked": false, "version": 1,
      "link": "root/Plants123456"
    },
    {
      "id": "67y9Cmd0a51tcA3a7okGy", "type": "text", "x": 20, "y": 20, "width": 100, "height": 25, "angle": 0,
      "strokeColor": "#1e1e1e", "backgroundColor": "transparent", "fillStyle": "solid",
      "strokeWidth": 2, "strokeStyle": "solid", "roughness": 1, "opacity": 100, "seed": 1,
      "roundness": null, "groupIds": [], "frameId": null, "boundElements": [], "locked": false, "version": 1,
      "link": null, "text": "Tomatoes", "originalText": "Tomatoes", "fontSize": 20,
      "fontFamily": 5, "lineHeight": 1.25, "textAlign": "left", "verticalAlign": "top",
      "containerId": null, "autoResize": true
    },
    {
      "id": "EjKF42fjLihih9h9y0IlH", "type": "image", "x": 280, "y": 0, "width": 160, "height": 120, "angle": 0,
      "strokeColor": "transparent", "backgroundColor": "transparent", "fillStyle": "solid",
      "strokeWidth": 2, "strokeStyle": "solid", "roughness": 1, "opacity": 100, "seed": 1,
      "roundness": null, "groupIds": [], "frameId": null, "boundElements": [], "locked": false, "version": 1,
      "link": null, "fileId": "4ba4505f000e7837cabf8ffbabe1570faa4d2536", "status": "saved", "scale": [1, 1], "crop": null
    }
  ],
  "files": {},
  "appState": { "scrollX": 100, "scrollY": 100, "zoom": { "value": 1 }, "gridModeEnabled": false }
}
```

The note also has an attachment with the role `image`, which is the picture. Its title is the `fileId`.

## Drawings in text notes

A drawing inside a text note is an attachment with the role `file`, the MIME type `application/vnd.excalidraw+json` and the same JSON. It also has the field `frame`, which is the visible part of the drawing:

```json
{
  "type": "excalidraw",
  "version": 2,
  "elements": [
    {
      "id": "OJEzrSOAA7A3iwu49OJQP", "type": "arrow", "x": 0, "y": 0, "width": 160, "height": 40, "angle": 0,
      "strokeColor": "#1e1e1e", "backgroundColor": "transparent", "fillStyle": "solid",
      "strokeWidth": 2, "strokeStyle": "solid", "roughness": 1, "opacity": 100, "seed": 1,
      "roundness": null, "groupIds": [], "frameId": null, "boundElements": [], "locked": false, "version": 1,
      "link": null, "points": [[0, 0], [160, 40]], "startArrowhead": null,
      "endArrowhead": "arrow", "startBinding": null, "endBinding": null, "elbowed": false
    },
    {
      "id": "tqCybqRolvNzl9IgtfCJt", "type": "image", "x": 180, "y": 10, "width": 60, "height": 60, "angle": 0,
      "strokeColor": "transparent", "backgroundColor": "transparent", "fillStyle": "solid",
      "strokeWidth": 2, "strokeStyle": "solid", "roughness": 1, "opacity": 100, "seed": 1,
      "roundness": null, "groupIds": [], "frameId": null, "boundElements": [], "locked": false, "version": 1,
      "link": null, "fileId": "895f5e0c2916b23aeedf2085d1839bb0759fa235", "status": "saved", "scale": [1, 1], "crop": null
    }
  ],
  "files": {
    "895f5e0c2916b23aeedf2085d1839bb0759fa235": {
      "id": "895f5e0c2916b23aeedf2085d1839bb0759fa235",
      "mimeType": "image/png",
      "dataURL": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8DAxMDAAAAHCQEClNBcOwAAAABJRU5ErkJggg=="
    }
  },
  "appState": {},
  "frame": { "x": -20, "y": -20, "width": 280, "height": 110, "scale": 1 }
}
```

## Rules that the schema can't check

*   No two elements have the same `id`, even in different canvases. Random text is the safest. If the user selects a line or an arrow, and then opens another canvas in the same tab, a shape with the same `id` can't be moved there.
*   In a canvas note, `appState` has `scrollX`, `scrollY`, `zoom` and `gridModeEnabled`. Without them, the canvas takes over the view of the canvas that was open in the same tab before, and its shapes can be out of sight.
*   `fileId` is a key in `files`, or the title of an attachment of the same note with the role `image`. Trilium uses attachments for a canvas note, and usually `files` for a drawing in a text note. Use the SHA-1 hash of the picture. If two canvases have different pictures with the same `fileId`, the second canvas that the user opens in a tab shows the picture of the first.
*   The `width` and the `height` of a text are large enough, because Trilium doesn't measure the text, and cuts off what doesn't fit. The height is the number of lines × `fontSize` × `lineHeight`. For the width, count 0.6 × `fontSize` for each character of the longest line, 0.7 for a capital letter, 1 for a Chinese, Japanese or Korean character, and 1.4 for an emoji.
*   The import [doesn't replace the identifier](../Links%20in%20an%20archive.md?bookmark=references-in-other-types-of-notes) in a `link` to a note.

## Schema

Give every shape all the fields of the examples. Trilium adds missing fields only to the first canvas that the user opens in a tab, and to a drawing that the user can edit in a text note, with `data-editable="true"`. In the next canvas of the tab, a shape without `angle` is invisible, for example, and so is a rectangle, a line or an arrow without `roughness`. In a drawing that the user can't edit, all shapes are at the wrong place if one of them has no `angle`, or if a line or an arrow has no `roughness`. The schema requires the fields that matter in these cases.

Canvases of older versions can lack some of these fields, such as `lineHeight`. In this case, use the defaults of Excalidraw:

| Field | Default |
| --- | --- |
| `x`, `y`, `width`, `height`, `angle` | `0` |
| `groupIds` | An empty array |
| `strokeColor`, `backgroundColor` | `#1e1e1e` and `transparent` |
| `strokeWidth`, `roughness` | `2` and `1` |
| `originalText` | The value of `text` |
| `lineHeight` | The `height`, divided by the number of lines and by `fontSize` |

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Content of a canvas note (type canvas) or of a drawing in a text note",
  "description": "A scene of Excalidraw, which has more fields. Only frame is Trilium's own.",
  "type": "object",
  "properties": {
    "type": {
      "type": "string",
      "description": "Always excalidraw. Other programs need it, Trilium does not."
    },
    "version": {
      "type": "integer",
      "description": "The version of the format of Excalidraw. Trilium writes 2."
    },
    "elements": {
      "type": "array",
      "description": "The shapes, from bottom to top.",
      "items": { "$ref": "#/$defs/element" }
    },
    "files": {
      "type": "object",
      "description": "The images that aren't attachments of the note, by fileId.",
      "additionalProperties": { "$ref": "#/$defs/file" }
    },
    "appState": {
      "type": "object",
      "properties": {
        "scrollX": { "type": "number" },
        "scrollY": { "type": "number" },
        "zoom": {
          "type": "object",
          "required": ["value"],
          "properties": {
            "value": {
              "type": "number",
              "description": "1 for 100%.",
              "exclusiveMinimum": 0
            }
          }
        },
        "gridModeEnabled": { "type": "boolean" },
        "viewBackgroundColor": { "type": "string", "description": "A CSS color." }
      }
    },
    "frame": {
      "type": "object",
      "description": "The part of a drawing that the text note shows. A canvas note has no frame.",
      "required": ["x", "y", "width", "height", "scale"],
      "properties": {
        "x": { "type": "number" },
        "y": { "type": "number" },
        "width": { "type": "number", "exclusiveMinimum": 0 },
        "height": { "type": "number", "exclusiveMinimum": 0 },
        "scale": {
          "type": "number",
          "description": "The size in the text note, 1 for 100%.",
          "exclusiveMinimum": 0
        }
      }
    }
  },
  "$defs": {
    "element": {
      "type": "object",
      "description": "A shape. Write all its fields, as Trilium does not always add missing ones.",
      "required": [
        "type", "id", "x", "y", "width", "height", "angle", "groupIds", "backgroundColor"
      ],
      "properties": {
        "type": {
          "type": "string",
          "description": "Such as rectangle, line, freedraw, text, image, or embeddable for a link."
        },
        "id": { "type": "string", "description": "Unique in the scene, and different from those of other canvases." },
        "index": {
          "type": ["string", "null"],
          "pattern": "^([aZ][0-9A-Za-z]|[bY][0-9A-Za-z]{2}|[cX][0-9A-Za-z]{3}|[dW][0-9A-Za-z]{4})([0-9A-Za-z]*[1-9A-Za-z])?$",
          "description": "A key for the order, such as a0. Leave it out in all elements, and Trilium creates it."
        },
        "x": { "type": "number" },
        "y": { "type": "number" },
        "width": { "type": "number" },
        "height": { "type": "number" },
        "angle": { "type": "number", "description": "The rotation in radians." },
        "groupIds": { "type": "array", "items": { "type": "string" } },
        "backgroundColor": { "type": "string", "description": "A CSS color, or transparent." },
        "strokeColor": { "type": "string", "description": "A CSS color." },
        "strokeWidth": { "type": "number" },
        "roughness": { "type": "number", "description": "0 to 2, from smooth to rough." },
        "isDeleted": { "type": "boolean" },
        "link": {
          "type": ["string", "null"],
          "description": "A web address, or root/<noteId> for a note."
        },
        "points": {
          "type": "array",
          "description": "The points of a line, relative to x and y.",
          "minItems": 2,
          "items": {
            "type": "array",
            "items": { "type": "number" },
            "minItems": 2
          }
        },
        "pressures": {
          "type": "array",
          "description": "The pen pressure at each point, or empty.",
          "items": { "type": "number" }
        },
        "text": { "type": "string", "description": "The text with all line breaks." },
        "originalText": {
          "type": "string",
          "description": "The text as the user typed it, without the breaks of long lines."
        },
        "fontSize": { "type": "number", "exclusiveMinimum": 0 },
        "fontFamily": { "type": "integer", "description": "The number of a font of Excalidraw." },
        "lineHeight": {
          "type": "number",
          "description": "The height of a line, as a factor of fontSize.",
          "exclusiveMinimum": 0
        },
        "fileId": {
          "type": ["string", "null"],
          "description": "The id in files, or the title of an image attachment of the note."
        }
      },
      "allOf": [
        {
          "if": { "properties": { "type": { "enum": ["rectangle", "diamond", "ellipse"] } } },
          "then": { "required": ["roughness"] }
        },
        {
          "if": { "properties": { "type": { "enum": ["line", "arrow"] } } },
          "then": { "required": ["points", "roughness"] }
        },
        {
          "if": { "properties": { "type": { "const": "freedraw" } } },
          "then": { "required": ["points", "pressures", "strokeWidth"] }
        },
        {
          "if": { "properties": { "type": { "const": "text" } } },
          "then": {
            "required": ["text", "originalText", "fontSize", "fontFamily", "lineHeight"]
          }
        },
        {
          "if": { "properties": { "type": { "const": "image" } } },
          "then": { "required": ["fileId"] }
        },
        {
          "if": { "properties": { "type": { "const": "embeddable" } } },
          "then": { "required": ["link", "roughness", "strokeColor"] }
        }
      ]
    },
    "file": {
      "type": "object",
      "required": ["id", "mimeType", "dataURL"],
      "properties": {
        "id": { "type": "string", "description": "The fileId of its elements." },
        "mimeType": { "type": "string" },
        "dataURL": {
          "type": "string",
          "description": "The image as data:<mimeType>;base64,<data>.",
          "pattern": "^data:[^;,]+;base64,"
        },
        "created": {
          "type": "number",
          "description": "In milliseconds since 1970-01-01 UTC."
        }
      }
    }
  }
}
```

## Library items

The library of a canvas has one attachment for each item, with the role `canvasLibraryItem` and the MIME type `application/json`. The title is the `id` and the `name` without a space between them, such as `plant-symbolPlant`. Without a `name`, it is the `id` and the word `undefined`. If one item isn't valid, Trilium doesn't show it. Up to v0.109.0, Trilium can delete all items of the library instead when the user opens the canvas.

Example:

```json
{
  "id": "plant-symbol",
  "status": "unpublished",
  "created": 1798243200000,
  "name": "Plant",
  "elements": [
    {
      "id": "leaf",
      "type": "ellipse",
      "x": 0,
      "y": 0,
      "width": 60,
      "height": 40,
      "angle": 0
    },
    {
      "id": "stem",
      "type": "line",
      "x": 30,
      "y": 40,
      "width": 0,
      "height": 60,
      "angle": 0,
      "points": [[0, 0], [0, 60]],
      "roughness": 1
    }
  ]
}
```

Schema:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Library item of a canvas (attachment with the role canvasLibraryItem)",
  "description": "An item of an Excalidraw library, one in each attachment.",
  "type": "object",
  "required": ["id", "elements"],
  "properties": {
    "id": {
      "type": "string",
      "description": "Unique in the library.",
      "minLength": 1
    },
    "elements": {
      "type": "array",
      "description": "The shapes, with the same fields as the elements of a canvas.",
      "minItems": 1,
      "items": {
        "type": "object",
        "required": ["type", "x", "y", "width", "height"],
        "allOf": [
          {
            "if": { "properties": { "type": { "enum": ["line", "arrow", "freedraw"] } } },
            "then": { "required": ["points"] }
          },
          {
            "if": { "properties": { "type": { "const": "freedraw" } } },
            "then": { "required": ["pressures"] }
          },
          {
            "if": { "properties": { "type": { "const": "text" } } },
            "then": { "required": ["text", "fontSize", "fontFamily"] }
          }
        ]
      }
    },
    "status": {
      "type": "string",
      "enum": ["published", "unpublished"],
      "default": "unpublished"
    },
    "created": {
      "type": "number",
      "description": "In milliseconds since 1970-01-01 UTC."
    },
    "name": { "type": "string" }
  }
}
```
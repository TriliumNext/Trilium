# Handwriting notes
The data file of a handwriting note is a drawing with ink, pictures and text boxes. The note has the type `code` and the MIME type `application/vnd.triliumnotes.handwriting+json`. The page about [handwriting in the database format](../../Trilium%20database%20format/Note%20types/Handwriting.md) explains the meaning of the fields. A note that was never used has an empty file.

## Example

```json
{
  "version": 4,
  "paper": "grid",
  "layout": "pages",
  "view": { "x": 397, "y": 420, "zoom": 1 },
  "pdfs": ["api/attachments/SeedCatalog1/open"],
  "sheets": [
    [794, 1123, 0, 0],
    [1122.5, 793.7]
  ],
  "objects": [
    {
      "o": "image", "id": "Vb3kQ8sLx1", "at": 1795003200000,
      "url": "api/attachments/LeafPhoto123/image/tomato%20leaf.png",
      "x": 440, "y": 60, "w": 300, "h": 200, "r": -4.5, "c": [0.1, 0, 0.75, 1]
    },
    {
      "id": "h4Kq9ZtB2x", "at": 1795003214500, "t": "h", "c": "#ffeb3b", "w": 30,
      "p": [780, 1100, 128, 1050, 6, 0, 1000, -8, 0]
    },
    {
      "id": "mT7cW0yRe5", "at": 1795003219800, "c": "#1971c2", "w": 4,
      "p": [900, 1900, 90, 40, 60, 45, 45, 70, 30, 50, -80, -10, 70, -130, -35, 85, -145, -40]
    },
    {
      "id": "a9XnJ2fDu6", "at": 1795003225100, "w": 3, "s": 1,
      "p": [3130, 2060, 128, 240, 8, 0, 230, -6, 0, 240, 10, 0]
    },
    {
      "o": "text", "id": "pL5gH1zSo8", "at": 1795003240000,
      "x": 122, "y": 170, "w": 300, "s": 24,
      "html": "<p>Sow tomatoes in <strong>March</strong></p>"
    },
    {
      "o": "note", "id": "Yc6uE4vNi3", "at": 1795003260000, "noteId": "Tomato123456",
      "x": 157, "y": 1200, "w": 480, "h": 320
    }
  ]
}
```

## Rules that the schema can't check

*   `version` is at least 3 if an object has `r`, and 4 if a picture has `c`. Otherwise, it is 2.
*   Every object has a different `id`.
*   In `p`, the first three values are a point. Each following group of three has the differences from the point before it. The number of values is a multiple of three.
*   Trilium smooths a stroke when it draws it. If the points of a curve are more than about 2 units apart, which is 20 in `p`, the ink runs visibly beside them.
*   A writer whose data has no pressure can write the pressure 128 for the first point and 0 for all differences after it, without `s`. The stroke then has the width `w` everywhere.
*   `url` and `pdfs` name attachments of the same note. The part after `/image/` is the title of the attachment, percent-encoded.
*   The import [doesn't replace the identifier](../Links%20in%20an%20archive.md?bookmark=references-in-other-types-of-notes) in the `noteId` of a box that shows a note. It replaces those in `url`, in `pdfs` and in the links of text boxes.
*   The third value of a sheet is an index in `pdfs`, and the fourth is a page that this PDF file has.
*   The file has `/`, `&` and quotes [in the form that the import finds](../Links%20in%20an%20archive.md?bookmark=characters-in-json-files).

## Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Content of a Trilium handwriting note",
  "description": "Lengths are in CSS pixels at 100% zoom, except in the `p` of a stroke.",
  "type": "object",
  "properties": {
    "version": {
      "type": "integer",
      "description": "2, or 3 with a rotated object, or 4 with a cropped image.",
      "maximum": 4,
      "default": 2
    },
    "paper": {
      "type": "string",
      "enum": ["ruled", "grid", "dots", "isometric_grid", "isometric_dots", "blank"],
      "default": "ruled"
    },
    "layout": {
      "type": "string",
      "description": "A column of sheets, or a canvas without bounds.",
      "enum": ["pages", "infinite"],
      "default": "pages"
    },
    "view": {
      "type": "object",
      "description": "What the note shows when it opens: the point in the middle, and the zoom.",
      "properties": {
        "x": { "type": "number" },
        "y": { "type": "number" },
        "zoom": { "type": "number", "description": "1 for 100%.", "exclusiveMinimum": 0 }
      },
      "required": ["x", "y", "zoom"]
    },
    "pdfs": {
      "type": "array",
      "description": "The PDF attachments of this note whose pages lie on its sheets.",
      "items": { "type": "string", "pattern": "^api/attachments/[a-zA-Z0-9_]+/open$" }
    },
    "sheets": {
      "type": "array",
      "description": "The first sheets, from the top. All sheets after them are A4 (794 by 1123).",
      "items": { "$ref": "#/$defs/sheet" },
      "maxItems": 10000
    },
    "objects": {
      "type": "array",
      "description": "The strokes, images and boxes, from bottom to top within each kind.",
      "items": { "$ref": "#/$defs/object" }
    }
  },
  "$defs": {
    "sheet": {
      "type": "array",
      "description": "The width and the height, then the PDF and its page on the sheet, if any.",
      "prefixItems": [
        { "$ref": "#/$defs/sheetSide" },
        { "$ref": "#/$defs/sheetSide" },
        { "type": "integer", "description": "The index of the PDF in `pdfs`.", "minimum": 0 },
        { "type": "integer", "description": "The page, from 0.", "minimum": 0, "maximum": 9999 }
      ],
      "minItems": 2,
      "if": { "minItems": 3 },
      "then": { "minItems": 4 }
    },
    "sheetSide": { "type": "number", "minimum": 16, "maximum": 20000 },
    "size": { "type": "number", "exclusiveMinimum": 0 },
    "object": {
      "type": "object",
      "properties": {
        "o": {
          "type": "string",
          "description": "`image`, `text` or `note`. A stroke has none. Trilium hides other kinds."
        },
        "id": { "type": "string", "description": "Unique in the note." },
        "at": {
          "type": "number",
          "description": "When the object was made, in milliseconds since 1970-01-01 UTC."
        }
      },
      "allOf": [
        {
          "if": { "not": { "required": ["o"] } },
          "then": { "$ref": "#/$defs/stroke" }
        },
        {
          "if": { "properties": { "o": { "const": "image" } }, "required": ["o"] },
          "then": { "$ref": "#/$defs/image" }
        },
        {
          "if": { "properties": { "o": { "const": "text" } }, "required": ["o"] },
          "then": { "$ref": "#/$defs/textBox" }
        },
        {
          "if": { "properties": { "o": { "const": "note" } }, "required": ["o"] },
          "then": { "$ref": "#/$defs/noteBox" }
        }
      ]
    },
    "stroke": {
      "type": "object",
      "properties": {
        "t": {
          "type": "string",
          "description": "The highlighter. The pen has no `t`.",
          "const": "h"
        },
        "c": {
          "type": "string",
          "description": "A CSS color. A stroke without one has the text color of the theme.",
          "minLength": 1
        },
        "w": {
          "type": "number",
          "description": "The width at a pressure of one half.",
          "exclusiveMinimum": 0,
          "maximum": 60,
          "default": 3
        },
        "s": {
          "type": "integer",
          "description": "1 when the width follows the speed of the stroke, not the pressure.",
          "enum": [0, 1]
        },
        "k": {
          "type": "integer",
          "description": "How much the pressure changes the width, in percent.",
          "minimum": 0,
          "maximum": 100,
          "default": 60
        },
        "g": {
          "type": "string",
          "description": "The same for all pieces of a highlighter stroke that the eraser cut.",
          "minLength": 1
        },
        "p": {
          "type": "array",
          "description": "Triples of x, y and pressure. After the first, each holds the changes.",
          "items": { "type": "number", "description": "x, y in tenths, pressure of 0 to 255." },
          "minItems": 3
        }
      },
      "required": ["p"]
    },
    "image": {
      "type": "object",
      "properties": {
        "url": {
          "type": "string",
          "description": "An image attachment of this note, by its ID and its title.",
          "pattern": "^api/attachments/[a-zA-Z0-9_]+/image/[^/?#]*$"
        },
        "x": { "type": "number" },
        "y": { "type": "number" },
        "w": { "$ref": "#/$defs/size" },
        "h": { "$ref": "#/$defs/size" },
        "r": {
          "type": "number",
          "description": "The rotation around the middle, in degrees clockwise."
        },
        "c": {
          "type": "array",
          "description": "The part of the picture to show, in shares of its width and height.",
          "prefixItems": [
            { "type": "number", "description": "x", "minimum": 0, "exclusiveMaximum": 1 },
            { "type": "number", "description": "y", "minimum": 0, "exclusiveMaximum": 1 },
            { "type": "number", "description": "width", "exclusiveMinimum": 0, "maximum": 1 },
            { "type": "number", "description": "height", "exclusiveMinimum": 0, "maximum": 1 }
          ],
          "minItems": 4,
          "maxItems": 4
        }
      },
      "required": ["url", "x", "y", "w", "h"]
    },
    "textBox": {
      "type": "object",
      "properties": {
        "x": { "type": "number" },
        "y": { "type": "number" },
        "w": { "$ref": "#/$defs/size" },
        "s": {
          "$ref": "#/$defs/size",
          "description": "The font size, clamped to 4 to 400. Without one, that of text notes."
        },
        "r": {
          "type": "number",
          "description": "The rotation around the top left corner, in degrees clockwise."
        },
        "html": { "type": "string", "description": "The text, in the HTML of text notes." }
      },
      "required": ["x", "y", "w", "html"]
    },
    "noteBox": {
      "type": "object",
      "properties": {
        "noteId": {
          "type": "string",
          "description": "The note that the box shows.",
          "pattern": "^[a-zA-Z0-9_]+$"
        },
        "x": { "type": "number" },
        "y": { "type": "number" },
        "w": { "$ref": "#/$defs/size" },
        "h": { "$ref": "#/$defs/size" },
        "r": {
          "type": "number",
          "description": "The rotation around the top left corner, in degrees clockwise."
        }
      },
      "required": ["noteId", "x", "y", "w", "h"]
    }
  }
}
```
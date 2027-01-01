# Spreadsheets
The data file of a note with the type `spreadsheet` has a workbook in the format of [Univer](https://docs.univer.ai/). The page about [spreadsheets in the database format](../../Trilium%20database%20format/Note%20types/Spreadsheets.md) explains the meaning of the fields.

A simple table doesn't need this JSON. The data file of a note with the type `spreadsheet` can also be a CSV file or an Excel file, which the import converts. The `mime` of the note is then `text/csv` or `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`.

## Example

```json
{
  "version": 1,
  "workbook": {
    "sheetOrder": ["plants"],
    "styles": { "head": { "bl": 1, "bg": { "rgb": "#dbeafe" } } },
    "sheets": {
      "plants": {
        "id": "plants",
        "name": "Plants",
        "cellData": {
          "0": {
            "0": { "v": "Plant", "t": 1, "s": "head" },
            "1": { "v": "Count", "t": 1, "s": "head" }
          },
          "1": {
            "0": { "v": "Tomato", "t": 1 },
            "1": { "v": 12, "t": 2 }
          },
          "2": {
            "0": { "v": "Basil", "t": 1 },
            "1": { "v": 30, "t": 2 }
          },
          "3": {
            "0": { "v": "Total", "t": 1 },
            "1": { "f": "=SUM(B2:B3)", "v": 42, "t": 2 }
          }
        }
      }
    }
  }
}
```

## Rules that the schema can't check

*   The `id` of each sheet is the same as its key in `sheets`. `sheetOrder` has the `id` of every sheet, and nothing else.
*   Every `s` that is a string is a key of `styles`.
*   `rowCount` and `columnCount` are large enough for all cells. Without them, a sheet has 1,000 rows and 20 columns, and the user doesn't see the cells outside of it.
*   A cell with a formula in `f` also has its result in `v`. If the result isn't known, `v` must be missing, and not `null`. If at least one formula of the workbook has no `v`, Trilium calculates all of them when it shows the note, and stores the results if the user can edit the note there. Until then, CSV files and the search have nothing for this cell. If every formula has a `v`, a `null` or a wrong result stays until somebody changes a cell that the formula uses.
*   The import [doesn't replace the identifiers](../Links%20in%20an%20archive.md?bookmark=references-in-other-types-of-notes) of pictures. A writer must store a picture as a `data:` address with the `imageSourceType` `BASE64`, and not as an attachment.

## Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Content of a spreadsheet note (type spreadsheet)",
  "type": "object",
  "required": ["version", "workbook"],
  "properties": {
    "version": {
      "type": "integer",
      "description": "Trilium writes 1.",
      "minimum": 0
    },
    "workbook": { "$ref": "#/$defs/workbook" }
  },
  "$defs": {
    "workbook": {
      "type": "object",
      "description": "A workbook of the library Univer, which has more fields than these.",
      "required": ["sheets"],
      "properties": {
        "sheets": {
          "type": "object",
          "description": "The sheets, by ID.",
          "additionalProperties": { "$ref": "#/$defs/sheet" }
        },
        "sheetOrder": {
          "type": "array",
          "description": "The IDs of all sheets, in the order of their tabs.",
          "items": { "type": "string" },
          "uniqueItems": true
        },
        "styles": {
          "type": "object",
          "description": "The formats that cells refer to, by ID.",
          "additionalProperties": { "type": ["object", "null"] }
        },
        "resources": {
          "type": "array",
          "description": "The data of the plugins of Univer, such as images, filters and rules.",
          "items": {
            "type": "object",
            "required": ["name", "data"],
            "properties": {
              "name": { "type": "string" },
              "data": { "type": "string", "description": "JSON as text." }
            }
          }
        }
      }
    },
    "sheet": {
      "type": "object",
      "required": ["id", "name", "cellData"],
      "properties": {
        "id": { "type": "string", "description": "The same as its key." },
        "name": { "type": "string" },
        "cellData": {
          "type": "object",
          "description": "The rows, by row number from 0.",
          "propertyNames": { "$ref": "#/$defs/index" },
          "additionalProperties": {
            "type": "object",
            "description": "The cells of a row, by column number from 0.",
            "propertyNames": { "$ref": "#/$defs/index" },
            "additionalProperties": { "$ref": "#/$defs/cell" }
          }
        },
        "hidden": {
          "type": "integer",
          "description": "1 or 2 for a hidden sheet.",
          "enum": [0, 1, 2],
          "default": 0
        },
        "rowCount": { "type": "integer", "minimum": 1, "default": 1000 },
        "columnCount": { "type": "integer", "minimum": 1, "default": 20 }
      }
    },
    "index": { "type": "string", "pattern": "^(0|[1-9][0-9]*)$" },
    "cell": {
      "type": "object",
      "properties": {
        "v": {
          "type": ["string", "number", "boolean", "null"],
          "description": "The value, or the last result of the formula."
        },
        "t": {
          "type": ["integer", "null"],
          "description": "The type of v: 1 text, 2 number, 3 boolean, 4 a number kept as text.",
          "enum": [1, 2, 3, 4, null]
        },
        "f": {
          "type": ["string", "null"],
          "description": "The formula, such as =SUM(B2:B3)."
        },
        "s": {
          "type": ["string", "object", "null"],
          "description": "The ID of a style, or the style itself."
        },
        "p": {
          "type": ["object", "null"],
          "description": "The formatted text of the cell, as a document of Univer."
        }
      }
    }
  }
}
```
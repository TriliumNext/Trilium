# Collections
A collection is a note of the type `book`. The label `#viewType` selects its view: `#viewType=board` makes it a board. The value is the title of the attachment in the table below without `.json`, or `list` or `grid`, which have no attachment. In archives from Trilium, the label is often missing, because the collection inherits it from a [built-in template](../../Trilium%20database%20format/Built-in%20notes.md?bookmark=built-in-templates): `~template=_template_board` makes it a board too. Without both, the view is `grid`. The other settings are in labels too, and in one attachment for each view that the collection has had. The page about [collections in the database format](../../Trilium%20database%20format/Note%20types/Collections.md) explains the meaning of the fields.

| `title` of the attachment | View | Built-in template |
| --- | --- | --- |
| `board.json` | [Board](#board) | `_template_board` |
| `calendar.json` | [Calendar](#calendar) | `_template_calendar` |
| `dashboard.json` | [Dashboard](#dashboard) | `_template_dashboard` |
| `geoMap.json` | [Geo map](#geo-map) | `_template_geo_map` |
| `presentation.json` | [Presentation](#presentation) | `_template_presentation` |
| `table.json` | [Table](#table) | `_template_table` |
| `tasks.json` | [Task list](#task-list) | `_template_tasks` |
| None | List | `_template_list_view` |
| None | Grid | `_template_grid_view` |
| `pdfHistory.json` | No view of a collection. It is an attachment of a file note, with the reading position in [a PDF file](#pdf-file). | None |

Every attachment has exactly this title, the role `viewConfig` and the MIME type `application/json`. A view without its attachment has default settings, so a writer can leave out all attachments of this kind. An empty file or invalid JSON leaves the collection blank. With such a `pdfHistory.json`, Trilium doesn't show the PDF file at all.

[Writing a collection](../../Trilium%20database%20format/Note%20types/Collections.md?bookmark=writing-a-collection) has the steps. Write both the label `#viewType` and the relation `~template` to the built-in template of the view, such as `_template_board`. With the relation, the collection has the icon of its view, and the items of a calendar or a geo map have fields for their dates or their location. The tree of notes then lists neither the cards of a board nor the slides of a presentation. If a board or a presentation has no children, leave out the relation. With the relation, [an import through ETAPI](../Importing%20an%20archive.md?bookmark=differences-between-the-app-and-etapi) adds the example notes of the template.

The import doesn't replace [the identifiers](../Links%20in%20an%20archive.md?bookmark=references-in-other-types-of-notes) in these files, so some settings have no effect after it. Leave out these parts:

*   `dashboard.json` and `presentation.json`.
*   The columns of a board that is grouped by a relation.
*   Entries in `templates` that name a note of the archive.

## Board

Example:

```json
{
  "columns": [
    { "value": "", "displayName": "Ideas", "icon": "bx bx-bulb", "nested": true },
    { "value": "To do", "id": "k3TzWm8QpL1x", "color": "#e64d4d" },
    { "value": "Doing", "id": "Vb7nYc2RsD9e", "limit": 3, "orderBy": "attr:dueDate" },
    { "value": "Done", "collapsed": true, "orderBy": "title", "descendingOrder": true }
  ],
  "priorityViewColumns": [
    { "value": "High", "icon": "bx bx-up-arrow" },
    { "value": "Low" }
  ],
  "templates": ["type:text:text/html", "type:code:text/x-markdown"],
  "template": "type:text:text/html",
  "promotedAttributes": [
    { "name": "dueDate" },
    { "name": "effort", "hidden": true }
  ]
}
```

The schema can't check these rules:

*   `columns` is only for a board that is grouped by the label `#status`, which is the default. For another label, the name of the field is this label with `ViewColumns`, such as `priorityViewColumns`. For a relation, it also has a `~`: `~ownerViewColumns`.
*   The list has every column once, with the `value` exactly as in the notes. When the user changes a column, Trilium removes the empty columns that aren't in the list.
*   A `value` has no `&`, `<` or `>`, because [Safe import](../Importing%20an%20archive.md?bookmark=safe-import) changes these characters in the labels of the cards, but not in this file. For a column with the name _R&D_, write `{ "value": "RD", "displayName": "R&D" }`.
*   The board needs no definition of `#status`. If it is missing, Trilium creates it from this list when the user opens the board. If a writer adds the definition, it must have the same columns in the same order.
*   The column with an empty `value` is the inbox, for the notes without a value. The board shows it only if the collection has the label `#board:showInbox`.
*   Up to v0.105, `columns` had the columns of every grouping. This form is also in newer archives, if nobody has opened the board since then. Such a file has no field that ends with `ViewColumns`.
*   Every `name` in `promotedAttributes` has a [definition](../../Trilium%20database%20format/Attributes.md?bookmark=definitions) that applies to the cards. Trilium ignores all other names, and never shows the label by which the board is grouped.

Schema:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "board.json: the columns and the settings of a board",
  "type": "object",
  "properties": {
    "columns": {
      "$ref": "#/$defs/columns",
      "description": "The columns of a board that is grouped by the label status, the default."
    },
    "templates": {
      "type": "array",
      "description": "What a new card can be made from. Default: a few note types.",
      "items": { "$ref": "#/$defs/templateId" }
    },
    "template": {
      "$ref": "#/$defs/templateId",
      "description": "The entry of templates that was used last. Default: the first one."
    },
    "promotedAttributes": {
      "type": "array",
      "description": "The attributes that the cards show, in this order. Others follow.",
      "items": { "$ref": "#/$defs/attribute" }
    },
    "filterQuery": { "type": "string", "description": "A search query that limits the cards." }
  },
  "patternProperties": {
    "^.+ViewColumns$": {
      "$ref": "#/$defs/columns",
      "description": "The columns of another grouping: priorityViewColumns, ~ownerViewColumns."
    }
  },
  "$defs": {
    "columns": {
      "type": "array",
      "description": "All columns, in order. Trilium later removes empty ones that are missing.",
      "items": { "$ref": "#/$defs/column" }
    },
    "column": {
      "type": "object",
      "properties": {
        "value": {
          "type": "string",
          "description": "The value of the label or the relation of the cards. Empty: the inbox."
        },
        "id": {
          "type": "string",
          "description": "Names the column in links. Trilium adds it when the user copies a link."
        },
        "displayName": { "type": "string", "description": "The heading, instead of value." },
        "icon": { "type": "string", "description": "The classes of an icon, such as bx bx-star." },
        "color": { "type": "string", "description": "A color, such as #e64d4d or teal." },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "description": "The board marks a column with more cards. Default: no limit."
        },
        "orderBy": {
          "type": "string",
          "description": "default, manual, title, creationDate, or attr:<name of an attribute>."
        },
        "descendingOrder": { "type": "boolean" },
        "archived": { "type": "boolean" },
        "collapsed": { "type": "boolean" },
        "keepCollapsed": {
          "type": "boolean",
          "description": "Whether the column folds again after it was opened."
        },
        "nested": {
          "type": "boolean",
          "description": "Whether the inbox also has notes from below the children of the board."
        }
      },
      "required": ["value"]
    },
    "templateId": {
      "type": "string",
      "pattern": "^[A-Za-z]+:.+",
      "description": "type:<note type>:<MIME type> or template:<note ID of a template>."
    },
    "attribute": {
      "type": "object",
      "properties": {
        "name": { "type": "string", "description": "Without the prefix label: or relation:." },
        "hidden": { "type": "boolean", "description": "Default: false." }
      },
      "required": ["name"]
    }
  }
}
```

## Calendar

Example:

```json
{
  "templates": ["type:text:text/html", "template:Market123456"],
  "template": "template:Market123456",
  "promotedAttributes": [
    { "name": "place" },
    { "name": "cost", "hidden": true }
  ]
}
```

The schema can't check these rules:

*   `template` is one of the entries in `templates`.
*   Every `name` in `promotedAttributes` has a definition that applies to the events.
*   A note in `templates` has the label `#template`.

Schema:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "calendar.json: the settings of a calendar",
  "type": "object",
  "properties": {
    "templates": {
      "type": "array",
      "description": "What a new event can be made from. Default: a text note.",
      "items": { "$ref": "#/$defs/templateId" }
    },
    "template": {
      "$ref": "#/$defs/templateId",
      "description": "The entry of templates that was used last. Default: the first one."
    },
    "promotedAttributes": {
      "type": "array",
      "description": "The attributes that the events show, in this order. Others are hidden.",
      "items": { "$ref": "#/$defs/attribute" }
    }
  },
  "$defs": {
    "templateId": {
      "type": "string",
      "pattern": "^[A-Za-z]+:.+",
      "description": "type:<note type>:<MIME type> or template:<note ID of a template>."
    },
    "attribute": {
      "type": "object",
      "properties": {
        "name": { "type": "string", "description": "Without the prefix label: or relation:." },
        "hidden": { "type": "boolean", "description": "Default: false." }
      },
      "required": ["name"]
    }
  }
}
```

## Dashboard

Example:

```json
{
  "widgets": {
    "Weather12345": { "x": 0, "y": 0, "w": 12, "h": 2 },
    "Plants123456": { "x": 0, "y": 2, "w": 7, "h": 5 },
    "Water1234567": { "x": 7, "y": 2, "w": 5, "h": 5 }
  }
}
```

The schema can't check these rules:

*   Every key in `widgets` is the identifier of a child note.
*   `x` and `w` together are at most 12, and the widgets don't overlap.

Schema:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "dashboard.json: the layout of a dashboard",
  "type": "object",
  "properties": {
    "widgets": {
      "type": "object",
      "description": "The widgets. Each key is the note ID of a child note of the dashboard.",
      "additionalProperties": { "$ref": "#/$defs/widget" }
    }
  },
  "$defs": {
    "widget": {
      "type": "object",
      "description": "The place of a widget on a grid of 12 columns.",
      "properties": {
        "x": {
          "type": "integer",
          "minimum": 0,
          "maximum": 11,
          "description": "The first column. The leftmost one is 0."
        },
        "y": { "type": "integer", "minimum": 0, "description": "The first row." },
        "w": {
          "type": "integer",
          "minimum": 1,
          "maximum": 12,
          "description": "The number of columns. Default: 4."
        },
        "h": {
          "type": "integer",
          "minimum": 1,
          "description": "The number of rows, 80 pixels each. Default: 3."
        }
      },
      "required": ["x", "y"]
    }
  }
}
```

## Geo map

Example:

```json
{
  "view": {
    "center": { "lat": 45.7494, "lng": 21.2272 },
    "zoom": 13.5
  }
}
```

In many other map programs, such as Leaflet, the world is 256 pixels wide at the zoom 0, and not 512. Subtract 1 from their zoom: their 10 is 9 here. Trilium itself used Leaflet up to v0.104, and doesn't convert the zoom of older maps. Until somebody moves such a map, its `zoom` is the one of Leaflet, and Trilium shows it one level closer than before.

Schema:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "geoMap.json: the part of a geo map that is shown",
  "type": "object",
  "properties": {
    "view": { "$ref": "#/$defs/view", "description": "The view of the world map." },
    "imageView": {
      "$ref": "#/$defs/view",
      "description": "The view of a map over an image, for a note with the relation map:image."
    }
  },
  "$defs": {
    "view": {
      "type": "object",
      "properties": {
        "center": {
          "description": "The point in the middle. Default: latitude 20, longitude 0.",
          "anyOf": [
            {
              "type": "object",
              "properties": {
                "lat": { "$ref": "#/$defs/latitude" },
                "lng": { "$ref": "#/$defs/longitude" }
              },
              "required": ["lat", "lng"]
            },
            {
              "type": "array",
              "description": "Latitude, longitude. Trilium reads this form, but writes the object.",
              "prefixItems": [{ "$ref": "#/$defs/latitude" }, { "$ref": "#/$defs/longitude" }],
              "minItems": 2,
              "maxItems": 2
            }
          ]
        },
        "zoom": {
          "type": "number",
          "description": "From 2 to 22 on the world map, which is 512 pixels wide at 0. Default: 2."
        }
      }
    },
    "latitude": { "type": "number", "minimum": -90, "maximum": 90 },
    "longitude": { "type": "number", "minimum": -180, "maximum": 180 }
  }
}
```

## Presentation

Example:

```json
{
  "currentSlideNoteId": "Tomato123456"
}
```

The note is a slide, which is a child of the presentation or a child of such a child.

Schema:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "presentation.json: the slide that a presentation opens on",
  "type": "object",
  "properties": {
    "currentSlideNoteId": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_]+$",
      "description": "The note ID of the slide that was shown last. Default: the first slide."
    }
  }
}
```

## Table

Example:

```json
{
  "tableData": {
    "columns": [
      { "title": "#", "width": 48, "visible": true },
      { "field": "title", "title": "Title", "width": 260, "visible": true },
      { "field": "labels.sunlight", "title": "Sunlight", "width": 120, "visible": true },
      { "field": "labels.height", "title": "Height", "width": 90, "visible": true },
      { "field": "relations.companion", "title": "Companion", "width": 150, "visible": true },
      { "field": "noteId", "title": "Note ID", "width": null, "visible": false }
    ],
    "sort": [
      { "column": "title", "dir": "asc" },
      { "column": "labels.height", "dir": "desc" }
    ]
  }
}
```

The schema can't check these rules:

*   The column with the title `#` has the numbers of the rows, and is the first one.
*   Every other `field` occurs once, and names a [definition](../../Trilium%20database%20format/Attributes.md?bookmark=definitions) that applies to the collection itself, or a property such as `title`. Trilium ignores a definition that only the rows have.
*   Every `column` in `sort` is the `field` of a column. The last entry has the highest priority.

Schema:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "table.json: the columns and the sorting of a table",
  "type": "object",
  "properties": {
    "tableData": {
      "type": "object",
      "properties": {
        "columns": {
          "type": "array",
          "description": "The columns in their order. The table adds missing ones at the end.",
          "items": { "$ref": "#/$defs/column" }
        },
        "sort": {
          "type": "array",
          "description": "The columns that sort the rows. The last entry has the highest priority.",
          "items": { "$ref": "#/$defs/sorter" }
        }
      }
    }
  },
  "$defs": {
    "column": {
      "type": "object",
      "properties": {
        "field": {
          "type": "string",
          "description": "title, noteId, dateCreated, dateModified, labels.<name>, relations.<name>"
        },
        "title": {
          "type": "string",
          "description": "The heading. Default: the current name of the column."
        },
        "width": {
          "type": ["number", "null"],
          "description": "The width in pixels. Null for a hidden column that was never shown."
        },
        "visible": { "type": "boolean" }
      },
      "anyOf": [
        { "required": ["field"] },
        {
          "description": "The column of the row numbers has no field.",
          "properties": { "title": { "const": "#" } },
          "required": ["title"]
        }
      ]
    },
    "sorter": {
      "type": "object",
      "properties": {
        "column": { "type": "string", "description": "The field of a column." },
        "dir": { "enum": ["asc", "desc"] }
      },
      "required": ["column", "dir"]
    }
  }
}
```

## Task list

Example:

```json
{
  "completedCollapsed": true
}
```

Schema:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "tasks.json: the state of a task list",
  "type": "object",
  "properties": {
    "completedCollapsed": {
      "type": "boolean",
      "description": "Whether the group of completed tasks is folded. Default: false."
    }
  }
}
```

## PDF file

Example:

```json
{
  "files": [
    {
      "fingerprint": "9f2c4e7a1b3d5068f7e6c5b4a3928170",
      "page": 3,
      "zoom": "page-width",
      "scrollLeft": 0,
      "scrollTop": 842,
      "rotation": 0
    }
  ]
}
```

The `fingerprint` must belong to this PDF file. It is the first string of the array `ID` in the trailer of the PDF, in lowercase hexadecimal digits. If this string is missing, isn't 16 bytes long or has only zero bytes, it is the MD5 hash of the first 1,024 bytes of the file.

Schema:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "pdfHistory.json: the reading position in a PDF",
  "description": "The view history of PDF.js. Fields that are missing here belong to that project.",
  "type": "object",
  "properties": {
    "files": { "type": "array", "items": { "$ref": "#/$defs/file" } }
  },
  "$defs": {
    "file": {
      "type": "object",
      "properties": {
        "fingerprint": {
          "type": "string",
          "pattern": "^[0-9a-f]{32}$",
          "description": "Identifies the PDF: the first ID in its trailer, in hexadecimal digits."
        },
        "page": { "type": "integer", "minimum": 1 },
        "zoom": {
          "description": "The zoom in percent, or a name. Default: auto.",
          "anyOf": [
            { "type": "number", "minimum": 10, "maximum": 2500 },
            { "enum": ["auto", "page-actual", "page-fit", "page-width", "page-height"] }
          ]
        },
        "scrollLeft": {
          "type": "number",
          "description": "The left edge of the window, in points from the left edge of the page."
        },
        "scrollTop": {
          "type": "number",
          "description": "The top edge of the window, in points from the bottom edge of the page."
        },
        "rotation": { "enum": [0, 90, 180, 270] },
        "scrollMode": {
          "enum": [0, 1, 2, 3],
          "description": "0: vertical, 1: horizontal, 2: wrapped, 3: page by page."
        },
        "spreadMode": {
          "enum": [0, 1, 2],
          "description": "0: single pages, 1: odd spreads, 2: even spreads."
        }
      },
      "required": ["fingerprint"],
      "dependentRequired": { "page": ["scrollTop"] }
    }
  }
}
```
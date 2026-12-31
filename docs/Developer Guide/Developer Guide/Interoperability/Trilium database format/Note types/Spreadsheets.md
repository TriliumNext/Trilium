# Spreadsheets
A spreadsheet note is a workbook: one or more sheets with values, formulas and formats. Its content is JSON text. The workbook in it has the format of [Univer](https://github.com/dream-num/univer), version 1.6.3 (Apache-2.0 license), the component with which Trilium shows and edits spreadsheets. This page defines everything in that format that carries data of the user, so a program needs neither Trilium nor Univer.

| Column | Value |
| --- | --- |
| `type` | `spreadsheet` |
| `mime` | `application/json`. A workbook that the user imported from an Excel or CSV file, or from Trilium's own format `.triliumsheet`, has `text/x-spreadsheet`, with the same kind of content. |

Only the `type` shows that a note is a spreadsheet: in a note of the type `code`, `text/x-spreadsheet` is the [language](Code%20notes.md?bookmark=known-mime-types) of the code. The [full-text search](Saved%20searches.md?bookmark=searched-content) reads the values of the cells when the MIME type of a spreadsheet is `application/json`. With `text/x-spreadsheet`, it reads the whole JSON text.

This page describes the format key by key. For what a program has to do, see [Reading a workbook](#reading-a-workbook), [Writing a workbook](#writing-a-workbook) and [Imported workbooks](#imported-workbooks).

## A complete example

The user sees this sheet, which has the name _January_:

|  | A | B | C | D |
| --- | --- | ---: | ---: | :---: |
| 1 | **Item** | **Due** | **Amount** | **Paid** |
| 2 | Rent | 2026-01-01 | 850.00 | TRUE |
| 3 | Groceries | 2026-01-05 | 240.50 | FALSE |
| 4 | Total |  | 1,090.50 |  |

Trilium saved it as this content, but on a single line and without spaces:

<details>
    <summary>The content of the workbook with the sheet January</summary>
    <pre><code class="language-application-json">{
  "version": 1,
  "workbook": {
    "sheetOrder": ["7chzUasmzWlGIj1TpQGtH"],
    "name": "",
    "appVersion": "1.6.3",
    "styles": {
      "cYGCcr": {"bl": 1},
      "wB_3DD": {"bl": 1, "bg": {"rgb": "#d0ebff"}},
      "2rAC8h": {"n": {"pattern": "yyyy-mm-dd"}},
      "qJBtNy": {"n": {"pattern": "#,##0.00"}}
    },
    "sheets": {
      "7chzUasmzWlGIj1TpQGtH": {
        "id": "7chzUasmzWlGIj1TpQGtH",
        "name": "January",
        "tabColor": "",
        "hidden": 0,
        "rowCount": 1000,
        "columnCount": 20,
        "zoomRatio": 1,
        "freeze": {"startRow": 1, "startColumn": -1, "ySplit": 1, "xSplit": 0},
        "scrollTop": 0,
        "scrollLeft": 0,
        "defaultColumnWidth": 88,
        "defaultRowHeight": 24,
        "mergeData": [],
        "cellData": {
          "0": {
            "0": {"v": "Item", "t": 1, "s": "wB_3DD"},
            "1": {"v": "Due", "t": 1, "s": "wB_3DD"},
            "2": {"v": "Amount", "t": 1, "s": "wB_3DD"},
            "3": {"v": "Paid", "t": 1, "s": "wB_3DD"}
          },
          "1": {
            "0": {"v": "Rent", "t": 1},
            "1": {"v": 46023, "t": 2, "s": "2rAC8h"},
            "2": {"v": 850, "t": 2, "s": "qJBtNy"},
            "3": {"v": 1, "t": 3}
          },
          "2": {
            "0": {"v": "Groceries", "t": 1},
            "1": {"v": 46027, "t": 2, "s": "2rAC8h"},
            "2": {"v": 240.5, "t": 2, "s": "qJBtNy"},
            "3": {"v": 0, "t": 3}
          },
          "3": {
            "0": {"v": "Total", "t": 1},
            "2": {"f": "=SUM(C2:C3)", "s": "qJBtNy", "v": 1090.5, "t": 2}
          }
        },
        "rowData": {},
        "columnData": {"0": {"w": 140}},
        "showGridlines": 1,
        "rowHeader": {"width": 46, "hidden": 0},
        "columnHeader": {"height": 20, "hidden": 0},
        "rightToLeft": 0
      }
    },
    "resources": [
      {"name": "UNIVER_OLE_ATTACHMENT_PLUGIN", "data": "{\"files\":{},\"objects\":{}}"},
      {"name": "SHEET_NOTE_PLUGIN", "data": "{\"7chzUasmzWlGIj1TpQGtH\":{\"2\":{\"2\":{\"id\":\"_GCgex\",\"row\":2,\"col\":2,\"width\":160,\"height\":80,\"note\":\"Receipts are in the red folder\"}}}}"}
    ],
    "calculationSettings": {"iterativeCalculation": false, "maxIterations": 100, "maxChange": 0.001}
  }
}</code></pre>
</details>

*   **Positions** start at 0. The cell `C4` is in `cellData` under the row `"3"` and the column `"2"`.
*   **Dates** are numbers. `46023` is the number of the day, and the style `2rAC8h` turns it into `2026-01-01`.
*   **`TRUE`** is the number `1`, with the type `3` in `t`.
*   **The total** has its formula in `f`, and the last result in `v`.
*   **The note** on the cell `C3` isn't in the cell. It is in `resources`, in a string that contains JSON.

## The structure of the content

```mermaid
flowchart LR
    content["Content"] --> version["version"]
    content --> workbook["workbook"]
    workbook --> order["sheetOrder:<br/>the tabs"]
    workbook --> sheets["sheets:<br/>one entry<br/>for each sheet"]
    workbook --> resources["resources:<br/>filters, rules, images,<br/>notes on cells"]
    workbook --> styles["styles:<br/>formats of cells"]
    sheets --> sizes["rowData, columnData:<br/>heights and widths"]
    sheets --> cellData["cellData:<br/>rows with their cells"]
    cellData -. "s" .-> styles
    resources -. "ID of the sheet" .-> sheets
```

The outer object is an envelope that Trilium adds to the workbook:

| Key | Type | Meaning |
| --- | --- | --- |
| `version` | Number | The version of the envelope, always `1`. A writer must write it, because Trilium's [AI tools](AI%20chats.md?bookmark=tools-of-trilium) refuse a workbook without this key. A reader ignores its value. |
| `workbook` | Object | The [workbook](#the-workbook) |

These rules apply to the whole content:

*   **Missing keys.** Almost every key is optional. A reader uses the default from the tables below. `null` instead of a row, a cell or a style means an empty one, but a writer [must not write it](#writing-a-workbook) for a row or a cell.
*   **Unknown keys.** A reader ignores them. Trilium keeps them when they are inside the workbook, a sheet, a row, a column, a cell or a style. When the editor saves the workbook, it drops the unknown keys of the envelope and every unknown [resource](#resources).
*   **Booleans** are the numbers `1` and `0` in the sheets, the cells and the styles. Most resources have `true` and `false`.
*   **Rows and columns** are counted from 0. As keys of an object, the numbers are text, such as `"3"`.
*   **Sizes** are in CSS pixels at a zoom of 100%. One pixel is 1/96 inch.
*   **Colors** have the form `#d0ebff` or `rgb(208,235,255)`. In a style, a color is an object with the key `rgb`. Everywhere else, it is the text itself. All colors are meant for a light background. In a dark theme, Trilium inverts the colors of the cells on the screen, unless the note has the label [`alwaysLight`](../Attribute%20reference.md?bookmark=state-and-look-of-a-note). The hue stays the same: the light blue `#d0ebff` becomes the dark blue `#00182c`. Trilium doesn't change the stored colors.
*   **`unitId`** is an ID that the editor gives to the workbook, a new one each time it opens the note. A reader ignores it wherever it occurs, and a writer leaves it out.

## The workbook

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `sheetOrder` | Array of strings | The order of the keys in `sheets` | The IDs of the sheets, from the first tab to the last |
| `sheets` | Object | None | The [sheets](#sheets). Each key is the ID of the sheet. |
| `styles` | Object | `{}` | The [styles](#styles) that the cells share. Each key is the ID of the style. |
| `resources` | Array | `[]` | Everything that isn't in the cells, such as filters and images. See [Resources](#resources). |
| `dateSystem` | String | `date1900` | The day from which the [dates](#dates-and-times) count: `date1900` or `date1904` |
| `calculationSettings` | Object | As in the example | How to calculate formulas that refer to themselves. `iterativeCalculation` is `true` when the user allows them, `maxIterations` limits the number of rounds, from 1 to 32,767, and `maxChange` is the difference at which the calculation ends. |
| `name` | String | `""` | Trilium doesn't use this key: the name of the workbook is the title of the note. The editor writes an empty string when the key is missing, and keeps any other value. |
| `appVersion` | String | None | The version of Univer that saved the workbook for the first time. A reader ignores it. |

*   The ID of a sheet is any text that is unique in the workbook. Trilium uses 21 random characters.
*   Every ID in `sheetOrder` must be a key of `sheets`, and every sheet must be in `sheetOrder`. With an ID that has no sheet, the editor shows no tabs, so the user reaches only the first sheet. A sheet that isn't in `sheetOrder` is the last one in the editor, and it is missing on shared pages and in exports.
*   The ID of a style can be any text too. Trilium uses six random characters. It keeps styles that no cell uses anymore.

## Sheets

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `id` | String | None | The ID of the sheet, the same as its key in `sheets`. It is required: when it is missing or differs from the key, the editor doesn't show the cells of the sheet, and the user can't change the sheet. |
| `name` | String | `Sheet1` | The name on the tab. Formulas use it. |
| `cellData` | Object | `{}` | The [cells](#cells): row number, then column number, then the cell. An empty cell is only there when it has a style. |
| `rowCount`, `columnCount` | Number | `1000`, `20` | The size of the sheet, at most 1,048,576 rows and 16,384 columns |
| `rowData`, `columnData` | Object | `{}` | [Heights and widths](#rows-and-columns) |
| `defaultRowHeight`, `defaultColumnWidth` | Number | `24`, `88` | The height and the width of all other rows and columns |
| `mergeData` | Array | `[]` | The [merged cells](#merged-cells) |
| `freeze` | Object | No frozen panes | The rows and columns that [stay visible](#frozen-panes) |
| `hidden` | Number | `0` | `1` when the user hid the sheet. `2` also hides it from the list in which the user can show it again. |
| `tabColor` | String | `""` | The color of the tab. An empty string means none. |
| `defaultStyle` | String or object | None | A [style](#styles) for all cells of the sheet |
| `zoomRatio` | Number | `1` | The zoom, where `1` is 100% |
| `showGridlines` | Number | `1` | `0` hides the lines between the cells. |
| `gridlinesColor` | String | None | The color of these lines |
| `backgroundImage` | Object | None | A [picture behind the cells](#pictures-behind-the-cells) |
| `rowHeader` | Object | `{"width":46,"hidden":0}` | The strip with the row numbers. Its width is a part of the [position of images](#images-over-the-cells). |
| `columnHeader` | Object | `{"height":20,"hidden":0}` | The strip with the column letters |
| `rightToLeft` | Number | `0` | `1` for a right-to-left sheet. Trilium keeps the value, but it doesn't mirror the sheet. |
| `scrollTop`, `scrollLeft` | Number | `0` | Always `0`. Trilium stores neither the scroll position nor which sheet was open. |

*   The name of a sheet must be unique in the workbook, ignoring uppercase and lowercase. When two sheets have the same name, Trilium adds a number to the name of the later one in `sheets`, whatever the order of the tabs is.
*   The user can enter only names with 1 to 31 characters, without `:`, `\`, `/`, `?`, `*`, `[` and `]`, and without an apostrophe at the start or at the end. Trilium also shows other names, and changes them only in an export as an Excel file.
*   Cells outside of `rowCount` and `columnCount` stay in the content, but the user doesn't see them. A writer makes both numbers large enough.
*   At least one sheet must be visible. Otherwise, the editor shows the first sheet, but no tabs.

### Rows and columns

`rowData` has an entry for each row that differs from the default, and `columnData` for each such column. The key is the number of the row or of the column:

```json
{
  "rowData": {"0": {"ah": 34.8}, "3": {"h": 50, "ia": 0}, "9": {"hd": 1}},
  "columnData": {"1": {"w": 150}, "8": {"hd": 1}}
}
```

| Key | In | Meaning |
| --- | --- | --- |
| `h` | Row | The height that the user or a program chose |
| `ah` | Row | The height that the editor measured, so that the text fits |
| `ia` | Row | `1` for a row that adapts to its text, `0` for a fixed height |
| `w` | Column | The width |
| `hd` | Both | `1` for a hidden row or column |
| `s` | Both | A [style](#styles) for the whole row or column |

The height of a row is `ah`, unless `ah` is missing or `ia` is `0`. In these two cases, it is `h`, and without `h`, it is `defaultRowHeight`. Trilium doesn't measure the rows when it opens a workbook. A writer that adds text with several lines therefore sets the height itself, with `h` and `"ia": 0`. Without `ia`, the editor makes the row higher when a later edit needs more room.

### Frozen panes

Frozen rows and columns stay in view when the user scrolls:

| Key | Type | Meaning |
| --- | --- | --- |
| `ySplit` | Number | How many rows are frozen |
| `startRow` | Number | The first row that scrolls. `-1` means that no rows are frozen. |
| `xSplit` | Number | How many columns are frozen |
| `startColumn` | Number | The first column that scrolls. `-1` means that no columns are frozen. |

The frozen rows are the `ySplit` rows before `startRow`. To freeze the first two rows, a writer needs `"ySplit": 2` and `"startRow": 2`. With a larger `startRow`, the rows before the frozen ones are out of reach for the user. Without `startRow` or without `ySplit`, nothing is frozen. The same applies to the columns.

### Ranges

Merged cells, filters, conditional formats and data validation rules refer to a rectangle of cells. This is `A6:C7`:

```json
{"startRow": 5, "endRow": 6, "startColumn": 0, "endColumn": 2}
```

*   **Both ends** belong to the range.
*   A range of whole columns has the first and the last row of the sheet, such as `"startRow": 0, "endRow": 999`. Any range can also have `rangeType`: `0` for a normal range, `1` for rows, `2` for columns and `3` for the whole sheet.
*   A reader ignores the other keys, such as `sheetId`, `unitId`, `startAbsoluteRefType` and `endAbsoluteRefType`.

### Merged cells

`mergeData` is an array of ranges. The user sees each range as one cell with the content and the style of its top left cell. When other cells of the range have a value, it isn't visible.

## Cells

| Key | Type | Meaning |
| --- | --- | --- |
| `v` | String, number or boolean | The value. In a cell with a formula, it is the last result. |
| `t` | Number | The [type of the value](#values-and-their-types) |
| `s` | String or object | The [style](#styles): the ID of a style of the workbook, or the style itself. A reader ignores an unknown ID. |
| `f` | String | The [formula](#formulas) |
| `si` | String | The ID of a [shared formula](#shared-formulas) |
| `p` | Object | [Formatted text, links and images](#formatted-text) |

A cell without `v`, `f`, `si` and `p` is empty, and so is one with an empty string in `v`. It can still have a style, for example the background of a table. When the user formats a whole column or a whole sheet, Trilium writes the style into each of its cells, so a small table can have thousands of empty cells.

A reader finds the text of a cell in this way:

```mermaid
flowchart TD
    cell["Cell"] --> p{"Does it have p?"}
    p -- "yes" --> rich["The text of p"]
    p -- "no" --> t{"t"}
    t -- "1 or 4" --> text["The text in v"]
    t -- "3" --> boolean["TRUE or FALSE"]
    t -- "2" --> n{"Number format<br/>in the style"}
    n -- "with a date or a time" --> date["The date or the time"]
    n -- "any other" --> number["The number in this format"]
    n -- "none" --> plain["The number as it is"]
```

When a cell has both `p` and `v`, they usually have the same text. If they differ, `p` wins, even for formulas that refer to the cell.

### Values and their types

| `t` | Type | `v` |
| --- | --- | --- |
| `1` | Text | A string |
| `2` | Number, including dates | A number. It can have an exponent, such as `7e+21`. |
| `3` | Boolean | `1` for `TRUE`, `0` for `FALSE`. In workbooks from Excel and CSV files, and in cells that Trilium's AI tools wrote, it is `true` or `false` instead. |
| `4` | Text that must stay text | A string, such as `"0012"`. Trilium uses this type for everything that the user typed after an apostrophe, even for `hello` and `=1+1`, and for a typed number that is greater than 9,007,199,254,740,991 or has 18 characters or more. |

A reader treats the types `1` and `4` in the same way. In content that the editor didn't write, `t` can be missing, or it can differ from the type of the JSON value. When `t` exists, it has priority:

| Cell | Meaning |
| --- | --- |
| `{"v":"5","t":2}` | The number 5 |
| `{"v":5,"t":1}` | The text `5` |
| `{"v":"TRUE","t":3}` | `TRUE` |
| `{"v":5}`, `{"v":true}`, `{"v":"abc"}` | A number, a boolean and text. Without `t`, a reader uses the type of the JSON value. |
| `{"v":"5"}` | Text that formulas count as the number 5 |

A writer always writes `t` together with `v`. In [conditional formats](#conditional-formats), for example, the rules for averages, ranks and time periods, the color scales, the data bars and the icon sets ignore numbers without `t`.

**Errors** are results of formulas, stored as text with a fixed form: `#DIV/0!`, `#N/A`, `#NAME?`, `#NUM!`, `#REF!`, `#SPILL!`, `#VALUE!`, and more rarely `#CALC!`, `#CYCLE!`, `#ERROR!`, `#GETTING_DATA` and `#NULL!`. Their type is `1`. In workbooks from Excel files, it is `4`. Formulas treat an error with the type `4` as normal text, so `=SUM()` of it is 0 and not an error.

### Dates and times

A date is a number of days, and the fraction is the time of the day. There is no time zone. A reader recognizes a date only by the [number format](#number-formats) of the cell.

| `v` | Format | Shown as |
| --- | --- | --- |
| `46381` | `yyyy-mm-dd` | 2026-12-25 |
| `46381.4375` | `yyyy-mm-dd hh:mm` | 2026-12-25 10:30 |
| `0.4375` | `hh:mm` | 10:30 |
| `1.5` | `[h]:mm` | 36:00, a duration |

The number of a day depends on `dateSystem` of the workbook:

*   **`date1900`** is the default. The day `1` is 1900-01-01, and the day `0` is shown as 1900-01-00. As in Excel, the day `60` is 1900-02-29, which never existed. For this reason, all numbers from `61` on, which is 1900-03-01, are the days since 1899-12-30. The numbers from `1` to `59` are the days since 1899-12-31.
*   **`date1904`** counts from 1904-01-01, which is the day `0`. The number of a day is 1,462 lower than in the other system. For example, 2026-12-25 is `44919`.

The last valid day is 9999-12-31, `2958465` in the default system. For a negative number or a later day, the user sees `######`, as in a column that is too narrow for a number.

### Formulas

A cell with a formula has the formula in `f`, and its last result in `v` and `t`:

```json
{"f": "=SUM(C2:C3)", "v": 1090.5, "t": 2}
```

The text starts with `=` and has the syntax of formulas in Excel, which the standard ECMA-376 defines in section 18.17 of part 1. It doesn't depend on the language of the interface: the names of the functions are in English, `,` separates the arguments, and `.` is the decimal point.

| Reference | Cells |
| --- | --- |
| `B2` | One cell. In formulas, rows are counted from 1. |
| `$B$2` | The same cell. The `$` has a meaning when one formula applies to several cells: when a formula is [copied](#shared-formulas), in [defined names](#defined-names), and in the rules of the [resources](#resources). |
| `A1:C3` | A range |
| `B:B`, `2:2` | A whole column, a whole row |
| `January!B2` | A cell of another sheet, with the name of the sheet |
| `'My data'!B2`, `'Ann''s data'!B2` | The same for a name with spaces or special characters. An apostrophe in the name is doubled. |
| `Prices` | A [defined name](#defined-names) |

*   **The result can be missing or out of date.** Trilium calculates the whole workbook when it opens a note in which at least one formula has no `v`, and saves it then. When every formula has a `v`, it trusts these values. For this reason, `TODAY()`, `NOW()` and `RAND()` have the results of the last calculation.
*   **A formula can fill several cells.** `=SEQUENCE(3,2)` in `A1` gives six numbers. Only `A1` is in the content, with the first number as its result. Trilium shows the other five only after it calculated the formula. When the user opens the note again, their cells are empty. A reader that needs them must calculate them.
*   **`=HYPERLINK()`** has its result in `p` and no `v`.
*   **Prefixes.** In workbooks from Excel files, newer functions can have the prefix `_xlfn.`, such as `_xlfn.CONCAT`. `SORT` and `FILTER` have `_xlfn._xlws.`, and the names inside `LET` and `LAMBDA` have `_xlpm.`. A reader removes all of them. Trilium knows only the first one. With the others, the result becomes an error when Trilium calculates the formula.

### Shared formulas

When the user copies a formula into the cells beside it, all of these cells get the same ID in `si`, but only one of them has the text in `f`. Here, `E3` and `E4` share a formula:

```json
{
  "2": {"4": {"si": "ZB9Koh", "f": "=B3*C3*$F$1", "v": 60, "t": 2}},
  "3": {"4": {"si": "ZB9Koh", "v": 96, "t": 2}}
}
```

For a cell without `f`, a reader looks for the cell of the same sheet that has the same `si` and a formula. It takes this formula, and moves each reference by the distance between the two cells. The parts after a `$` don't change. `E4` is one row below `E3`, so its formula is `=B4*C4*$F$1`.

When no cell with this `si` has a formula, a reader uses the result in `v`. A writer gives each cell its own `f`, without `si`.

### Formatted text

`p` is rich text in Univer's own format. A cell has it when a part of its text has its own format, and for line breaks, links and images. This cell has two lines, and the second word is bold:

```json
{
  "p": {
    "id": "d",
    "documentStyle": {},
    "body": {
      "dataStream": "line one\rline two\r\n",
      "textRuns": [{"st": 5, "ed": 8, "ts": {"bl": 1}}],
      "paragraphs": [{"startIndex": 8}, {"startIndex": 17}],
      "sectionBreaks": [{"startIndex": 18}]
    }
  }
}
```

Such a cell often has neither `v` nor `t`. The parts of `p` are:

| Key | Meaning |
| --- | --- |
| `body.dataStream` | The text. `\r` ends each paragraph, and `\n` ends the document, so the text always ends with `\r\n`. |
| `body.textRuns` | The formats of parts of the text. `st` is the first character, `ed` is the position after the last one, and `ts` has the format, with the keys of a [style](#styles). |
| `body.customRanges` | The [links](#links) |
| `body.customBlocks`, `drawings`, `drawingsOrder` | The [images](#images-in-cells) |
| `body.paragraphs`, `body.sectionBreaks` | The positions of each `\r` and of the `\n`. Other keys in them, such as `paragraphId`, are optional. |
| `documentStyle` | The key `textStyle` in it is the format of the whole text, with the keys of a [style](#styles). The format in `textRuns` wins over it, for each key separately. The other keys have no meaning for a reader. A writer can use the empty object of the example, except in a cell with an [image](#images-in-cells). |
| `id` | Without meaning for a reader. A writer uses the value of the example. |

*   In such a cell, the text has only the formats of `p`. The keys for characters in the style of the cell, such as `ff`, `fs`, `bl`, `it`, `ul` and `cl`, have no effect on it. The other keys of the style, such as `bg`, `bd`, `ht`, `vt`, `tb` and `tr`, apply as usual. When the user formats such a cell, Trilium writes the format both into `p` and into the style of the cell, and a writer does the same.
*   Positions count UTF-16 code units, starting with 0. An emoji, for example, counts as two or more.
*   To get the plain text, a reader removes every `\r` and `\n` at the end, turns every remaining `\r` into a line break, and removes all other characters below U+0020, except for the tab. The removed control characters mark images and other structures.
*   Trilium writes many more keys, such as `tables`, `customDecorations` and `renderConfig`. A reader ignores them.
*   A writer needs `p` only for a format inside the text, a line break, a link or an image. For several lines, the row must be high enough. In workbooks from Excel files, a line break is a `\n` in `v`. It is only visible with `"tb": 3` in the style, and the editor removes it when the user edits the cell.

### Links

A link is a part of the text in `p`. This is an entry of `body.customRanges`:

```json
{"rangeId": "link1", "rangeType": 0, "startIndex": 0, "endIndex": 4, "properties": {"url": "https://example.com/hotel"}}
```

The link goes from the character `startIndex` to the character `endIndex`, which **belongs to the link**, unlike in `textRuns`. `rangeId` is any text that is unique in the cell. A reader ignores entries with another `rangeType` than `0`.

`url` is a web address, or it leads to a place in the same workbook:

| `url` | Target |
| --- | --- |
| `https://example.com/hotel` | A web page |
| `mailto://ann@example.com` | An e-mail address that the user typed. A program that needs a valid address removes the `//`. |
| `#gid=7chzUasmzWlGIj1TpQGtH` | A sheet, by its ID |
| `#gid=7chzUasmzWlGIj1TpQGtH&range=A1:B2` | A range of a sheet |
| `#rangeid=FDfQ7N1yts` | A [defined name](#defined-names), by its ID |

When the user deletes the target cells, `url` ends with `range=err`. The editor shows every link in blue and underlined. This look isn't in the content.

A complete cell with a link has this form:

```json
{
  "v": "Hotel",
  "t": 1,
  "p": {
    "id": "d",
    "documentStyle": {},
    "body": {
      "dataStream": "Hotel\r\n",
      "paragraphs": [{"startIndex": 5}],
      "sectionBreaks": [{"startIndex": 6}],
      "customRanges": [{"rangeId": "link1", "rangeType": 0, "startIndex": 0, "endIndex": 4, "properties": {"url": "https://example.com/hotel"}}]
    }
  }
}
```

A cell with a link always has text. When the user adds a link to a number, Trilium turns the number into text.

## Styles

A style is an object. All of its keys are optional:

| Key | Type | Meaning |
| --- | --- | --- |
| `n` | Object | The [number format](#number-formats), such as `{"pattern":"0%"}` |
| `ff` | String | The name of the font |
| `fs` | Number | The size of the font in points. The default is 11. |
| `bl`, `it` | Number | `1` for bold, `1` for italic |
| `ul`, `st`, `ol` | Object | A line under the text, through it, and over it, such as `{"s":1}`. All three have the keys of the next two rows. A line over the text is only visible in [formatted text](#formatted-text). |
| `ul.s`, `ul.t` | Number | `s` is `1` for a line and `0` for no line. `t` is the kind of the line, for example `10` for a double line and `14` for a wave. |
| `ul.c`, `ul.cl` | Number, object | The line has the color of the text. With `"c":0`, it has the color in `cl` instead, as in `{"s":1,"c":0,"cl":{"rgb":"#ff0000"}}`. This works only in formatted text. |
| `cl` | Object | The color of the text, such as `{"rgb":"#ff0000"}` |
| `bg` | Object | The color of the cell, in the same form |
| `bd` | Object | The [borders](#borders) |
| `ht` | Number | Horizontal: `1` left, `2` center, `3` right, `4` to `6` justified. Without it, or with `0`, numbers are at the right, booleans in the center, and text at the left. |
| `vt` | Number | Vertical: `1` top, `2` middle, `3` bottom. The default is the bottom. |
| `tb` | Number | Text that is too long: `1` flows into the empty cells beside it, `2` is cut off, `3` continues on the next line. The default is `1`. |
| `tr` | Object | Rotated text. `{"a":45}` rotates it by 45 degrees clockwise, so it goes down. A negative number rotates it the other way. `{"v":1}` puts the letters one below the other. |
| `va` | Number | `2` for subscript, `3` for superscript. In the style of a cell, the text only gets smaller. In [formatted text](#formatted-text), it is also lower or higher. |
| `stf` | Number | `1` makes the text smaller until it fits. |
| `pd` | Object | The space around the text in pixels: `t`, `r`, `b`, `l`. The default is `{"t":0,"r":2,"b":2,"l":2}`. |
| `td` | Number | The direction of the text: `1` from left to right, `2` from right to left. Trilium keeps the value, but it doesn't change the text on the screen. |

*   **Several styles for one cell.** The `defaultStyle` of the sheet applies first, then the style of the row, then the style of the column, and the style of the cell last. A later style wins, for each key separately. Trilium itself writes only the styles of cells.
*   **Text color.** When the user types into a cell, Trilium usually adds its own text color to the style. In a light theme, it is `#1B1C1F`. In a dark theme, it is the background color of the theme, mixed with 15% black: `#1f1f1f` in the default theme, `#2b2b2b` in the theme `dark`, and another color in a custom theme. A reader with a dark theme inverts such a color like all [other colors](#the-structure-of-the-content), or treats it like a missing color.
*   **Switched-off formats** often stay as a key with the value `0`, such as `{"bl":0}`.
*   **Colors** can have the key `th` instead of `rgb`, the number of a color of a theme. Trilium never writes it.
*   **Writing.** A style in the cell is as good as an ID. For a style that many cells share, an entry in `styles` makes the content shorter.

### Borders

```json
{"bd": {"t": {"s": 1, "cl": {"rgb": "#000000"}}, "b": {"s": 13, "cl": {"rgb": "#0000ff"}}}}
```

The keys of `bd` are the lines: `t` top, `r` right, `b` bottom and `l` left. The diagonals are `tl_br` from the top left to the bottom right corner, and `bl_tr` from the bottom left to the top right corner. Four more diagonals lead to the middle of a side: `tl_bc`, `tl_mr`, `ml_tr` and `bc_tr`, where `m` is the middle of the left or right side, and `c` the center of the bottom.

`cl` is the color, and `s` is the kind of the line:

| `s` | Line | `s` | Line |
| --- | --- | --- | --- |
| `0` | None | `7` | Double |
| `1` | Thin | `8` | Medium |
| `2` | Hair, the thinnest one | `9` | Medium, dashed |
| `3` | Dotted | `10` | Medium, dash and dot |
| `4` | Dashed | `11` | Medium, dash and two dots |
| `5` | Dash and dot | `12` | Medium, slanted dash and dot |
| `6` | Dash and two dots | `13` | Thick |

The line between two cells can be in the style of either cell, or of both. A reader looks at the `b` of the upper and the `t` of the lower cell, and at the `r` of the left and the `l` of the right cell. When both cells have a line, the line of the lower or the right cell is on top.

### Number formats

`n` is an object with the key `pattern`, such as `{"pattern":"0.00"}`. The pattern only changes how the user sees the number, never the value. Patterns are the format codes of Excel, which the standard ECMA-376 defines in the sections 18.8.30 and 18.8.31 of part 1.

Without a pattern, or with `General`, the user sees a number of the type `2` with at most 12 significant digits: `0.30000000000000004` is shown as 0.3. When this rounding changes the number by 0.0000000001 or more, the user sees up to 15 digits instead, so the result of `=1000/3` is shown as 333.333333333333. A whole number below 10^21 is always complete. Larger numbers, and fractions below 0.000001, are shown with an exponent, such as `1E+21` and `1E-7`.

| Pattern | Value | Shown as | Rule |
| --- | --- | --- | --- |
| `0.00` | `1234.5` | 1234.50 | `0` is a digit that is always there. |
| `00000` | `42` | 00042 |  |
| `#.##` | `0.5` | .5 | `#` is a digit that is there only when it is needed. |
| `#,##0.00` | `1234.5` | 1,234.50 | `,` between the digits groups the thousands. |
| `#,##0,` | `1234567` | 1,235 | Each `,` at the end divides by 1,000. |
| `0%` | `0.15` | 15% | `%` multiplies by 100. |
| `0.00E+00` | `1000` | 1.00E+03 | Scientific notation |
| `# ?/?` | `1.5` | 1 1/2 | A fraction |
| `€#,##0.00` | `3.5` | €3.50 | Symbols of currencies, and `-`, `+`, `(`, `)`, `/`, `:` and spaces stand for themselves. |
| `0.0 "kg"` | `12` | 12.0 kg | Other text is in quotation marks. A `\` does the same for the next character. |
| `yyyy-mm-dd` | `46381` | 2026-12-25 | `yyyy` or `yy` is the year, `mm` or `m` the month, `dd` or `d` the day. |
| `dddd, d mmmm yyyy` | `46381` | Friday, 25 December 2026 | `mmmm` and `dddd` are the names of the month and the day, `mmm` and `ddd` their short forms. |
| `h:mm AM/PM` | `0.6041666666666666` | 2:30 PM | `hh` or `h` is the hour, `ss` or `s` the second. After an hour or before a second, `mm` or `m` is the minute. |
| `[h]:mm` | `1.5` | 36:00 | Hours of a duration, which can be more than 24. `[m]` and `[s]` do the same for minutes and seconds. |
| `@` or `@@@` | `"0012"` | 0012 | A cell for text. Trilium writes `@`. |

*   **Rounding.** Take the decimal number with 15 significant digits, not the binary value, and round it to the digits of the pattern. A 5 is rounded away from zero: with `0.00`, 0.125 is shown as 0.13, 1.005 as 1.01, and -0.125 as -0.13.
*   **Fractions.** The denominator has at most as many digits as there are placeholders after the `/`. Trilium computes the continued fraction of the number with double-precision numbers, and shows the last of its convergents with such a denominator. The convergents are fractions that come closer to the number with each step: for 0.14159, they are 1/7, 15/106, 16/113 and so on. So `# ??/??` shows 3.14159 as 3 1/7, and `# ???/???` shows it as 3 16/113. A number after the `/` is a fixed denominator: `# ?/8` shows 0.3 as 2/8. A `?` that needs no digit is shown as a space.
*   A pattern can have up to four parts, separated by `;`: for positive numbers, negative numbers, zero, and text. `#,##0;(#,##0);"none"` shows `(5)` for -5, and `none` for 0. With one part, negative numbers get a minus sign. When the last of several parts has an `@`, it is the part for text, as in `yyyy-mm-dd;@`. Trilium doesn't apply this part: the user sees the text without a change.
*   Square brackets at the start of a part contain a color or a condition: `[Red]`, `[>100]`. `[$€-407]` is the symbol of a currency with the number of a language, and `[$-407]` is a language alone. The number is the Windows language ID (LCID) in hexadecimal, such as `407` for German. The language sets the decimal sign, the sign between the thousands, and the names of the months and the days: `[$€-407]#,##0.00` shows 1234.5 as `€1.234,50`, as in German.
*   `_` and the character after it are shown as one space. `*` and the character after it aren't shown, unlike in Excel, which repeats this character until the cell is full.
*   **How to recognize a date.** Remove everything in quotation marks, each character after a `\`, `_` or `*`, and everything in square brackets, except for the brackets of a duration, such as `[h]` and `[mm]`. When one of the letters `y`, `m`, `d`, `h` and `s` is left, in lowercase or uppercase, the number is a date, a time or a duration.

## Resources

`resources` is an array of objects with two keys. `name` is the kind of the resource, and `data` is **a string with JSON inside**:

```json
{"name": "SHEET_DEFINED_NAME_PLUGIN", "data": "{\"n1\":{\"id\":\"n1\",\"name\":\"Prices\",\"formulaOrRefString\":\"January!$C$2:$C$3\"}}"}
```

| `name` | What it is |
| --- | --- |
| `SHEET_NOTE_PLUGIN` | [Notes on cells](#notes-on-cells) |
| `SHEET_DEFINED_NAME_PLUGIN` | [Defined names](#defined-names) |
| `SHEET_FILTER_PLUGIN` | [Filters](#filters-and-sorting) |
| `SHEET_CONDITIONAL_FORMATTING_PLUGIN` | [Conditional formats](#conditional-formats) |
| `SHEET_DATA_VALIDATION_PLUGIN` | [Data validation](#data-validation) rules, such as drop-down lists and check boxes |
| `SHEET_DRAWING_PLUGIN` | [Images](#images) that float over the cells |
| `SHEET_WORKSHEET_PROTECTION_PLUGIN`, `SHEET_WORKSHEET_PROTECTION_POINT_PLUGIN`, `SHEET_RANGE_PROTECTION_PLUGIN`, `SHEET_AuthzIoMockService_PLUGIN` | Sheets and ranges that the user protected against changes. This protection hides and encrypts nothing, so a reader ignores it. |
| `SHEET_RANGE_THEME_MODEL_PLUGIN` | Colors for tables. The interface of Trilium doesn't offer them. |
| `UNIVER_OLE_ATTACHMENT_PLUGIN` | Nothing. The editor adds it to every workbook that it saves, with the value from the first example. |

The order of the resources has no meaning. Each name occurs at most once, and the editor leaves out a resource that has no data. When `data` isn't valid JSON, or when the editor can't read an entry of it, Trilium loses the resource or a part of it at the next edit. Links, number formats and merged cells have no resource, because they are in the cells and in the sheets. The editor has no charts, pivot tables, Excel tables or comments with replies, so a workbook has no data for them.

The examples below show `data` after decoding, for a workbook with the sheet `s1`.

### Notes on cells

The keys are the ID of the sheet, the row and the column. This is a note on the cell `B3`:

```json
{"s1": {"2": {"1": {"id": "note1", "row": 2, "col": 1, "width": 160, "height": 80, "note": "Ask Ann", "show": false}}}}
```

`note` is plain text, and `width` and `height` are the size of its box. With `"show": true`, the box is always visible. Otherwise, it appears when the user points to the cell. `id` is unique in the sheet. A reader takes the position from the keys, not from `row` and `col`.

### Defined names

A defined name stands for a range or a formula, and formulas use it like a variable. The keys are the IDs of the names:

```json
{
  "n1": {"id": "n1", "name": "Prices", "formulaOrRefString": "'My data'!$A$1:$A$3"},
  "n2": {"id": "n2", "name": "TaxRate", "formulaOrRefString": "=0.19", "comment": "Since 2007"}
}
```

| Key | Meaning |
| --- | --- |
| `id` | The same as the key |
| `name` | The name. Formulas ignore uppercase and lowercase in it. |
| `formulaOrRefString` | A range with the name of its sheet, or a formula that starts with `=`. A writer puts a `$` before each column and row. Without it, the range is written for the cell `A1`, and it moves with the cell that uses the name. `#REF!` means that the user deleted the cells. |
| `localSheetId` | The ID of the sheet to which the name belongs. For a name of the whole workbook, the key is missing or `AllDefaultWorkbook`. |
| `comment` | Optional: a remark of the user |

A name starts with a letter or `_`, and is at most 255 characters long. It has no spaces and none of the characters `~ ! @ # $ % ^ & * ( ) + = - { } [ ] | : ; " ' < > , ? /`. It must not look like a cell, such as `A1`, and it must not be the name of a function or of a sheet.

### Filters and sorting

Sorting isn't stored: when the user sorts a table, Trilium moves the cells. A filter is stored, at most one for each sheet:

```json
{
  "s1": {
    "ref": {"startRow": 0, "endRow": 6, "startColumn": 0, "endColumn": 1},
    "filterColumns": [
      {"colId": 0, "filters": {"filters": ["Ann", "Bob"], "blank": true}},
      {"colId": 1, "customFilters": {"and": 1, "customFilters": [{"operator": "greaterThan", "val": 5}, {"operator": "lessThan", "val": 45}]}}
    ],
    "cachedFilteredOut": [1, 3, 4]
  }
}
```

| Key | Meaning |
| --- | --- |
| `ref` | The [range](#ranges) of the table. Its first row has the titles of the columns. It is required: when a filter doesn't have it, Trilium can't save the workbook. |
| `filterColumns` | The conditions, one entry for each column that has one. A row stays visible when it meets all of them. |
| `filterColumns[].colId` | The column, **counted from the first column of the sheet**, not of `ref`. It must be inside of `ref`. |
| `cachedFilteredOut` | The numbers of the rows that the filter hides. These rows have no mark in `rowData`. When the key is missing, Trilium calculates the rows. Otherwise, it uses the list without a check, so a writer that changes a condition or a value in the table removes the key. |

Each entry of `filterColumns` has one of these conditions:

| Key | Visible cells |
| --- | --- |
| `filters` | Cells with one of the values in `filters.filters`. The values are written as the user sees them, such as `€3.50` or `TRUE`, and uppercase and lowercase are different. With `"blank": true`, empty cells stay visible too. |
| `colorFilters` | Cells with one of the background colors in `cellFillColors`, or with one of the text colors in `cellTextColors`. The colors have the form `rgb(255,0,0)`. A cell without a color is `null` in `cellFillColors`, and `rgb(0,0,0)` in `cellTextColors`. When an entry has both keys, only `cellFillColors` is used. |
| `customFilters` | Cells that meet one or two comparisons with `val`. With `"and": 1`, a cell must meet both of them; otherwise, one is enough. |

The `operator` of a comparison is `equal`, `notEqual`, `greaterThan`, `greaterThanOrEqual`, `lessThan` or `lessThanOrEqual`. These comparisons need a number in `val`, and only numbers meet them: `equal` with the text `Ann` hides every row.

To compare text, a writer leaves out `operator`. `val` is then a pattern for the text of the cell, which ignores uppercase and lowercase. In a pattern, `*` stands for any number of characters, `?` for one character, and `~*`, `~?` and `~~` for the characters themselves. For example, `{"val":"*inn*"}` means that the cell contains `inn`, and `{"val":""}` finds the empty cells. `notEqual` accepts a pattern too: `{"val":"","operator":"notEqual"}` finds all cells that aren't empty.

### Conditional formats

A conditional format changes the look of the cells that meet a condition. Each sheet has an array of rules:

```json
{
  "s1": [
    {
      "cfId": "rule1",
      "ranges": [{"startRow": 1, "endRow": 9, "startColumn": 0, "endColumn": 0}],
      "stopIfTrue": false,
      "rule": {"type": "highlightCell", "subType": "number", "operator": "greaterThan", "value": 25, "style": {"bg": {"rgb": "#ffc9c9"}, "bl": 1}}
    }
  ]
}
```

`cfId` is unique in the sheet, and `ranges` has the [ranges](#ranges) to which the rule applies. The first rule of the array has the highest priority: when several rules match, their styles add up, and the earlier rule wins for each key. After a matching rule with `"stopIfTrue": true`, the following ones don't apply. The formats of the rule win over the style of the cell.

`rule.type` is one of four kinds:

*   **`highlightCell`** gives the matching cells the [style](#styles) in `style`. `subType` and the keys of the next table have the condition.
*   **`colorScale`** gives every number a color between two or three others.
*   **`dataBar`** shows a bar in the cell, whose length depends on the number.
*   **`iconSet`** shows an icon beside the number.

| `subType` | Other keys | Cells that match |
| --- | --- | --- |
| `number` | `operator`, `value` | Numbers that meet the comparison. The operators are the same as in a [filter](#filters-and-sorting), plus `between` and `notBetween`. For these two, `value` is an array with both bounds, such as `[15,25]`, which belong to the interval. A missing cell counts as 0. Text, booleans and an empty string in `v` are greater than every number. |
| `text` | `operator`, `value` | Cells whose text meets the comparison, ignoring uppercase and lowercase: `equal`, `notEqual`, `beginsWith`, `endsWith`, `containsText` or `notContainsText`. The text of a number or of a date is the stored number, not what the user sees. |
| `text` | `operator` | `containsBlanks`: empty cells and cells with only spaces. `containsErrors`: cells with an [error](#values-and-their-types). `notContainsBlanks` and `notContainsErrors` are the opposites. |
| `timePeriod` | `operator` | Dates in a period that depends on the current day: `yesterday`, `today`, `tomorrow`, `last7Days` with today, `lastWeek`, `thisWeek`, `nextWeek`, `lastMonth`, `thisMonth` or `nextMonth`. A week starts on Sunday. |
| `rank` | `value`, `isBottom`, `isPercent` | The highest numbers of the ranges, or the lowest ones with `"isBottom": true`. `value` is how many, or how many percent with `"isPercent": true`. Percentages are rounded down to whole cells, but to at least one. |
| `average` | `operator` | Numbers that meet the comparison with the average of the ranges. The operators are the same as in a filter. |
| `duplicateValues`, `uniqueValues` | None | Values that occur more than once in the ranges, or exactly once. Uppercase and lowercase make no difference. |
| `formula` | `value` | Cells for which the formula in `value` gives `TRUE`. Its references are written for the top left cell of the ranges. For the other cells, they move as in a [shared formula](#shared-formulas). |

Some rules have keys without a meaning, such as `operator` and `value` in a rule for duplicates.

The three other kinds have their settings in `config`. This array has one `rule` of each kind:

```json
[
  {"type": "colorScale", "config": [
    {"index": 0, "color": "#63be7b", "value": {"type": "min"}},
    {"index": 1, "color": "#ffeb84", "value": {"type": "percent", "value": 50}},
    {"index": 2, "color": "#f8696b", "value": {"type": "max"}}
  ]},
  {"type": "dataBar", "isShowValue": true, "config": {
    "min": {"type": "min"}, "max": {"type": "num", "value": 100},
    "isGradient": true, "positiveColor": "#ffbe38", "nativeColor": "#abd91a"
  }},
  {"type": "iconSet", "isShowValue": true, "config": [
    {"iconType": "3Arrows", "iconId": "0", "operator": "greaterThanOrEqual", "value": {"type": "percent", "value": 67}},
    {"iconType": "3Arrows", "iconId": "1", "operator": "greaterThanOrEqual", "value": {"type": "percent", "value": 33}},
    {"iconType": "3Arrows", "iconId": "2", "operator": "lessThanOrEqual", "value": {"type": "num", "value": 0}}
  ]}
]
```

*   **A color scale** has two or three points. `index` is the position of the point, starting with 0. Between two points, the colors are mixed in proportion. Numbers outside of the scale have the color of the nearest point.
*   **A data bar** has its full length at `max`, and without negative numbers it is empty at `min`. With negative numbers, the bars start at 0: positive ones go to the right, with the full length at `max`, and negative ones to the left, with the full length at `min`. A number below `min` has no bar. `positiveColor` is the color for positive numbers, and `nativeColor` the color for negative ones. With `"isGradient": true`, the bar fades out.
*   **An icon set** has its entries from the highest to the lowest level. The first entry whose comparison is true gives the icon. The last entry applies to all numbers that are left, whatever its comparison is.
*   With `"isShowValue": false`, the user sees only the bar or the icon, without the number.

Each limit is an object with a `type`:

| `type` | Limit |
| --- | --- |
| `min`, `max` | The lowest or the highest number of the ranges. When all numbers are negative, `max` is 0. |
| `num` | The number in `value` |
| `percent` | The number that lies `value` percent of the way from the lowest to the highest number. `value` is from 0 to 100. |
| `percentile` | The percentile of the numbers of the ranges, such as the median with the `value` 50. Its position in the sorted numbers, counted from 0, is `(count - 1) * value / 100`. Between two numbers, the limit lies between them in proportion. |
| `formula` | The result of the formula in `value` |

`iconType` is the set of an icon, and `iconId` is its position in the set, as a string. One rule can mix icons from several sets. `EMPTY_ICON_TYPE` means no icon.

| `iconType` | Icons, from `iconId` `0` on |
| --- | --- |
| `3Arrows`, `3ArrowsGray` | Arrow up, right, down. The colored ones are green, yellow and red. |
| `4Arrows`, `4ArrowsGray` | Arrow up, diagonal up, diagonal down, down |
| `5Arrows`, `5ArrowsGray` | Arrow up, diagonal up, right, diagonal down, down |
| `3Triangles` | Green triangle up, yellow bar, red triangle down |
| `3TrafficLights1` | Circle in green, yellow, red |
| `3TrafficLights2` | Circle in green, yellow, red, in a black frame |
| `4TrafficLights` | Circle in green, yellow, red, black |
| `4RedToBlack` | Circle in red, pink, gray, black |
| `3Signs` | Green circle, yellow triangle, red diamond |
| `3Symbols`, `3Symbols2` | Green check mark, yellow exclamation mark, red cross. In the first set, they are in circles. |
| `3Flags` | Flag in green, yellow, red |
| `4Rating` | Four bars, of which one, two, three, four are filled |
| `5Rating` | Four bars, of which none, one, two, three, four are filled |
| `5Quarters` | Circle, of which four, three, two, one, no quarters are filled |
| `5Boxes` | Four squares, of which four, three, two, one, none are filled |
| `3Stars` | Full, half, empty star |
| `_5Felling` | Face that laughs, smiles, is neutral, is unhappy, is angry |

### Data validation

Data validation rules limit what the user can enter, and they turn cells into drop-down lists and check boxes. Each sheet has an array of rules:

```json
{
  "s1": [
    {"uid": "r1", "type": "list", "formula1": "[\"open\",\"paid\"]", "formula2": "#ffc9c9,#b2f2bb", "ranges": [{"startRow": 1, "endRow": 9, "startColumn": 0, "endColumn": 0}]},
    {"uid": "r2", "type": "checkbox", "ranges": [{"startRow": 1, "endRow": 9, "startColumn": 1, "endColumn": 1}]},
    {"uid": "r3", "type": "date", "operator": "between", "formula1": "2026-01-01", "formula2": "2026-12-31", "errorStyle": 1, "ranges": [{"startRow": 1, "endRow": 9, "startColumn": 2, "endColumn": 2}]}
  ]
}
```

| Key | Type | Meaning |
| --- | --- | --- |
| `uid` | String | The ID of the rule, unique in the sheet |
| `type` | String | The kind of the rule, see the next table |
| `ranges` | Array | The [ranges](#ranges) to which the rule applies. A cell belongs to at most one rule. |
| `operator` | String | For numbers, dates and lengths: `equal`, `notEqual`, `greaterThan`, `greaterThanOrEqual`, `lessThan`, `lessThanOrEqual`, `between` or `notBetween`. Without it, every value of the kind is valid. Trilium writes date rules in this form, with an empty string in `formula1` and `formula2`. |
| `formula1`, `formula2` | String | What the rule compares with. It is always a string, even for a number. A formula starts with `=`. Its references are written for the top left cell of the first range, and they move for the other cells. In the types `list` and `listMultiple`, they are the same for all cells, even without a `$`. |
| `allowBlank` | Boolean | `false` when the cell must not be empty. The default is `true`. |
| `errorStyle` | Number | `1`: the editor refuses a wrong value in the cell. With any other number, or without the key, it accepts the wrong value and marks the cell. |
| `showErrorMessage`, `error` | Boolean, string | With `"showErrorMessage": true`, the user sees the message in `error` for a wrong value. With `false`, the editor doesn't refuse any value. |
| `renderMode` | Number | The look of a list: `0` for plain text, `1` for text with an arrow, `2` for a colored label, which is the default |
| `bizInfo` | Object | `{"showTime":true}` for a date with a time |

| `type` | `formula1` and `formula2` | The value of the cell |
| --- | --- | --- |
| `list` | `formula1` has the choices: as a JSON array inside the string, as `open,paid`, or as a reference such as `=January!$A$1:$A$3`. `formula2` can have the colors of the choices in the same order, separated by commas. | One of the choices, as text. Trilium ignores uppercase and lowercase. |
| `listMultiple` | As for `list` | A JSON array as text, such as `{"v":"[\"open\",\"late\"]","t":1}`. A reader also accepts `open,late`. |
| `checkbox` | The values for checked and for unchecked. The defaults are `1` and `0`. | One of the two values, such as `{"v":1,"t":2}`. An empty cell isn't checked. |
| `whole`, `decimal` | One or two numbers | A whole number, a number |
| `date` | One or two dates, in the form `2026-01-31`, with `bizInfo.showTime` also `2026-01-31 10:30:00`, or as the number of the day | A [date](#dates-and-times) |
| `textLength` | One or two numbers | Text of this length |
| `custom` | `formula1` is a formula that gives `TRUE` for a valid value. | Any |
| `any`, `none`, `time` | These rules have no effect. | Any |

Other keys, such as `showDropDown`, have no effect. A reader can ignore all of these rules, with one exception: only a rule of the type `listMultiple` shows that the text in a cell is a list of several values. Trilium also ignores the rules when it writes a CSV file, or the HTML that a shared page shows to a visitor without scripts. A check box is only its value there, such as `1`.

## Images

An image has one of three positions:

| Position | Where it is stored |
| --- | --- |
| Over the cells | In the resource `SHEET_DRAWING_PLUGIN` |
| Inside a cell | In `drawings` of the [formatted text](#formatted-text) of the cell |
| Behind all cells | In `backgroundImage` of the sheet |

In all of them, `source` has the picture or its address, and `imageSourceType` is the form of `source`:

| `imageSourceType` | `source` |
| --- | --- |
| `URL` | Usually `api/attachments/<attachmentId>/image/<name>`: an [attachment](../Content%20storage.md?bookmark=attachments) of the same note with the role `image`. A reader must also accept a `data:` URL and a web address. |
| `BASE64` | A `data:` URL with the whole picture, such as `data:image/png;base64,...`. Trilium uses this form for backgrounds and for workbooks from Excel files. |

A writer [adds an attachment](../Content%20storage.md?bookmark=adding-an-attachment), and writes its [address](Links%20and%20embeds.md?bookmark=addresses) into `source`. When the content no longer mentions the attachment, Trilium later [erases it](../Content%20storage.md?bookmark=attachments-that-are-no-longer-used). Trilium looks for the address in the stored text, without decoding the JSON, so a writer must not escape the slashes as `\/`.

### Images over the cells

```json
{
  "s1": {
    "data": {
      "image1": {
        "drawingId": "image1",
        "drawingType": 0,
        "imageSourceType": "URL",
        "source": "api/attachments/8ETWuE5ZuWTS/image/house.png",
        "transform": {"left": 310, "top": 44, "width": 120, "height": 60, "angle": 0},
        "axisAlignSheetTransform": {
          "from": {"row": 1, "rowOffset": 0, "column": 3, "columnOffset": 0},
          "to": {"row": 3, "rowOffset": 12, "column": 4, "columnOffset": 32}
        }
      }
    },
    "order": ["image1"]
  }
}
```

`order` has the IDs from the lowest to the topmost image. An image has these keys:

| Key | Meaning |
| --- | --- |
| `drawingId` | The same as the key in `data` |
| `drawingType` | `0` for an image, `6` for a [group](#groups-of-images) |
| `transform` | The position in pixels, and the size. `left` and `top` are the distances from the top left corner of the headers, not from the cell `A1`, so they **include both headers**. Here, `left` is 310, because the row header has 46 pixels and each of the three columns before the image has 88. |
| `transform.angle` | The rotation of the image around its center, in degrees clockwise. `left`, `top`, `width` and `height` describe the image before the rotation. |
| `transform.flipX`, `transform.flipY` | `true` for an image that is mirrored horizontally or vertically. The image is mirrored first, and then rotated. |
| `axisAlignSheetTransform` | The position in cells: the cells that have the top left and the bottom right corner, with the distance from the corner of the cell in pixels. A distance is at most the size of its cell: Trilium reduces a larger one to this size, so a writer must name the correct cell. |
| `anchorType` | What happens when the cells change: `"0"` moves the image with them, `"1"` also changes its size, `"2"` leaves it where it is. The default is `"0"`. |
| `srcRect` | For a cropped image: how many pixels are cut off at `left`, `top`, `right` and `bottom`. The whole picture is larger than `transform` by these amounts. |
| `opacity` | From 0 to 1. The default is `1`. |
| `hidden` | `true` for an image that the user doesn't see |

*   **Two positions.** `transform` and `axisAlignSheetTransform` normally describe the same position. When they differ, `axisAlignSheetTransform` wins: Trilium takes the top left corner from `from`, and the size from `transform`. With the `anchorType` `"1"`, it takes the size from the cells too. With `"2"`, it ignores the cells.
*   **Missing positions.** `transform` is required. Without `axisAlignSheetTransform`, the user sees the image, but it doesn't move with the cells.
*   **Rotated images.** When the angle is at least 45 and less than 135 degrees, or at least 225 and less than 315 degrees, `axisAlignSheetTransform` has the box of the image after a rotation by exactly 90 degrees. The width and the height are exchanged in it, and the center is the same. With all other angles, it has the box before the rotation.

### Groups of images

The user can join several images into a group, which moves and grows as one. The group is an entry in `data` with the `drawingType` `6`, and its members have its ID in `groupId`:

```json
{
  "group1": {
    "drawingId": "group1",
    "drawingType": 6,
    "groupBaseBound": {"left": 100, "top": 40, "width": 120, "height": 160},
    "transform": {"left": 500, "top": 100, "width": 240, "height": 320, "angle": 30}
  },
  "image2": {
    "drawingId": "image2",
    "drawingType": 0,
    "groupId": "group1",
    "imageSourceType": "URL",
    "source": "api/attachments/8ETWuE5ZuWTS/image/house.png",
    "transform": {"left": 100, "top": 40, "width": 120, "height": 60}
  }
}
```

The members have the positions that they had when the user made the group. `groupBaseBound` is the rectangle around them at that time, and `transform` of the group is where this rectangle is now. A reader moves and enlarges each member in the same way as the rectangle, and then rotates everything around the center of the group. Here, the rectangle is twice as large as before, so the image has a size of 240 × 120.

### Images in cells

The text of the cell has the character U+0008 in the place of the image, which JSON writes as `\b`. `customBlocks` connects this character with an entry in `drawings`:

```json
{
  "p": {
    "id": "d",
    "documentStyle": {"pageSize": {"width": null, "height": null}},
    "body": {
      "dataStream": "\b\r\n",
      "customBlocks": [{"startIndex": 0, "blockId": "image3"}],
      "paragraphs": [{"startIndex": 1}],
      "sectionBreaks": [{"startIndex": 2}]
    },
    "drawings": {
      "image3": {
        "drawingId": "image3",
        "drawingType": 0,
        "imageSourceType": "URL",
        "source": "api/attachments/8ETWuE5ZuWTS/image/house.png",
        "transform": {"left": 0, "top": 0, "width": 86, "height": 43},
        "docTransform": {
          "size": {"width": 86, "height": 43},
          "positionH": {"relativeFrom": 0, "posOffset": 0},
          "positionV": {"relativeFrom": 1, "posOffset": 0},
          "angle": 0
        }
      }
    },
    "drawingsOrder": ["image3"]
  }
}
```

A reader needs only `source` and the proportions of the size in `docTransform`. Trilium draws the image as large as the cell or the merged range allows, minus 2 pixels in the width and in the height, and `ht` and `vt` of the style set its position. The user sees only the image, even when the text has other characters, or when the cell still has a value in `v` from before. In a cell with an image that the user inserted, the text has one more `\r` before the `\b`.

A writer needs all of these keys: without `transform`, `docTransform` or `pageSize`, the editor can't show the sheet at all, and without `drawingsOrder`, the user doesn't see the image. It writes the two `null` values of `pageSize` as they are in the example.

### Pictures behind the cells

`backgroundImage` of a sheet is an object with `source` and `imageSourceType`. The picture starts at the cell `A1` and repeats in both directions. `scaleX` and `scaleY` change its size, and the default of both is `1`.

## Reading a workbook

*   **Empty content**, `{}` and content without `workbook` are an empty workbook. When the content isn't valid JSON, Trilium shows an empty workbook as well, but a reader that preserves data keeps the text.
*   **Hidden data.** Hidden sheets, rows and columns, and the rows that a filter hides, have their data as usual. The same applies to cells that are outside of the sheet or covered by a merged range.
*   **The picture.** The stored [picture of the note](../Note%20types.md?bookmark=pictures-of-notes), `spreadsheet-export.png`, doesn't show the cells, so a reader can't use it instead of the sheet.
*   **Labels.** With the label `alwaysLight`, the user sees the stored colors even in a dark theme. When the user imports an Excel or CSV file, the note gets the name of the file in the label `originalFileName`. The import doesn't add this label to workbooks from ZIP archives and from `.triliumsheet` files. The content gives the note no [derived attributes](../Attributes.md?bookmark=derived-attributes), not even for its links.

## Writing a workbook

Trilium accepts a workbook as small as this one, and adds the missing keys at the next edit:

```json
{"version":1,"workbook":{"sheetOrder":["s1"],"sheets":{"s1":{"id":"s1","name":"Data","cellData":{"0":{"0":{"v":"Hi","t":1},"1":{"f":"=1+2"}}}}}}}
```

An empty workbook has empty content. A writer that creates a note uses the MIME type `application/json`, which makes the content [text](../Content%20storage.md?bookmark=text-and-binary-content).

Follow these rules when you change an existing workbook:

*   **Keep everything else.** Read the whole content, change the parts that need a change, and write the rest back as it was, including the keys that aren't on this page.
*   **Delete old results.** After a change of a value, remove the keys `v` and `t` from all cells with a formula, on every sheet. Trilium calculates the results when the user opens the note, and stores them if the note isn't read-only. Don't write `null` or an empty string into `v` instead, because Trilium takes it for a result, and shows an empty cell. Until the results are stored, the exports and the full-text search have no values for these cells. On a shared page, the editor calculates them again in the browser of each visitor, but a visitor without scripts sees empty cells. If you know the right results, write them instead.
*   **Adapt all positions.** Many places refer to a cell by its position. When you insert, remove, move or sort rows or columns, you must change all of them: the keys in `cellData`, `rowData` and `columnData`, the ranges in `mergeData`, `freeze`, and the formulas on all sheets. The resources have such positions in ranges, in keys, in `colId` and `cachedFilteredOut`, in the positions of images, and in formulas. The [links](#links) have them after `range=`.
*   **Change names and IDs everywhere.** The name of a sheet is in formulas and in defined names. Its ID is in `sheetOrder`, `sheets`, the resources and the links.
*   **Write the envelope.** Trilium shows a workbook without it as an empty one, and the next edit overwrites the content.
*   **Leave out empty rows and cells.** `null` in the place of a row of `cellData` is forbidden, and so is a row with a key that isn't a number, such as `A1`. With one such row, the shared page and the exports of the note fail. If the MIME type of the note is `application/json`, the full-text search fails too, and it fails in the whole document. With `null` in the place of a cell, the shared page of the note fails.
*   **Write `name` and `cellData` for every sheet.** Only the editor uses their defaults. Without `cellData`, the shared page and the exports fail. Without `name`, the shared page of a workbook with several sheets fails.
*   **Delete the old picture.** Mark the [picture of the note](../Note%20types.md?bookmark=pictures-of-notes) as deleted, because Trilium replaces it only when it saves the workbook again.

The [steps for every type of note](../Writing%20to%20a%20database.md?bookmark=changing-the-content-of-a-note) apply too. Before a large change, start with the first of them, the revision, because the user might want the previous version back.

## Imported workbooks

Trilium converts Excel and CSV files into the same format. A few things in these workbooks differ from what the editor writes, and they stay until the user changes the cell:

*   The styles are in the cells, and `styles` is empty. Booleans are `true` and `false`.
*   A CSV file has no types. Trilium stores everything as text, except for `TRUE`, `FALSE` and the numbers whose text stays the same after a conversion to a number and back. For example, `007` and `1.50` are text.
*   In the [data validation](#data-validation) rules of an Excel file, the formulas lack the `=`, for example `$A$1:$A$3` for a list and `D1>0` for a custom rule. The editor marks every value of such a rule as wrong, but a reader can understand it. In rules for numbers and lengths, a reference is lost: the limit is the text `NaN`, and the editor accepts every value.
*   Dates in these rules have the time zone of the computer that imported the file, such as `Thu Jan 01 2026 02:00:00 GMT+0200 (Eastern European Standard Time)`. The day of the rule is the day in UTC, which can differ from the one in the text: `Wed Dec 31 2025 19:00:00 GMT-0500 (Eastern Standard Time)` is 2026-01-01.
*   Trilium doesn't import everything from an Excel file. Frozen panes, filters, conditional formats, notes on cells, defined names and formats inside the text of a cell are missing, even when the file had them. Rotated text is rotated in the opposite direction.

## Older forms

Trilium has had spreadsheets since v0.103. Workbooks from earlier versions of the editor have the same format, with these differences:

| Form | What a reader does |
| --- | --- |
| `id` and `locale` in the workbook | It ignores them. |
| Resources whose `data` is `""` or `"{}"` | It ignores them. |
| `sheetTransform` in an image instead of `axisAlignSheetTransform` | It has `from` and `to` too, but always for the box of the image before the rotation. When it also has `angle`, `flipX` or `flipY`, these are used instead of the ones in `transform`. When an image has both keys, `axisAlignSheetTransform` is used. |
| Images inside the content, as `data:` URLs | They are valid. |
| `row`, `column`, `width` and similar keys directly in an image, beside `transform` | It ignores them. |
| No `calculationSettings`, `rightToLeft`, `paragraphId` or `sectionId` | It uses the defaults. |

`appVersion` shows which version of Trilium saved the workbook for the first time: `0.20.1` belongs to v0.103, `0.25.1` to v0.104, v0.105 and v0.106, `1.3.1` to v0.107, `1.6.0` to v0.108, and `1.6.3` to v0.109 and v0.110. Later versions don't change it, so a workbook with an old value can have the current form.
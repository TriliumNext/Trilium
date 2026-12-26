# Spreadsheet notes

Use `create_note` with type `spreadsheet` and empty content to create a blank workbook.

Load sheet metadata with `read_note_data`:
```json
{"noteId":"NOTE_ID","query":{"kind":"info"}}
```
The response lists sheets (IDs, names, declared dimensions and visibility) and the current blobId. An untouched spreadsheet created in the editor is treated as a blank workbook.

Read a rectangle with:
```json
{"noteId":"NOTE_ID","query":{"kind":"range","sheet":"sheet-0","range":"A1:B2"}}
```
Use an exact sheet ID or unambiguous exact name. A1 addresses are case insensitive, accept dollar markers and normalize reversed endpoints. Whole rows and columns are unsupported. Reads are limited to 10,000 cells. The cells array is row-major; empty cells are null. Other cells have v (stored value), optionally f (formula), si (shared formula group) and t (value type: 1 string, 2 number, 3 boolean, 4 forced string). Formula results may be stale or absent.

Edit a rectangle with:
```json
{"noteId":"NOTE_ID","expectedBlobId":"BLOB_ID_FROM_READ","operations":[{"kind":"write_range","sheet":"sheet-0","range":"A1:B2","values":[["Product","Price"],["Laptop",1200]]}]}
```
Provide the exact range shape. Values are numbers, strings, booleans or null to clear a cell. To write a formula use an explicit object such as {"formula":"=SUM(A1:A3)"}. Plain strings starting with = are rejected; formula source is stored without a cached result. The tool checks that the formula begins with = and is nonempty, not that every function or expression is supported. Multiple operations run in order and are persisted only if all succeed; the total is limited to 10,000 cells. A stale blobId is refused. Read again before retrying. The response includes results, the new blobId and, when present, formulaRecalculationPending (true if formulas need recalculation).

Formatting and unrelated cells are preserved. Writes outside the grid, values hidden by merges and changes that would break shared formula groups are rejected. The tool invalidates cached formula results, including across sheets, because their dependencies can change. The spreadsheet editor recalculates missing results when the workbook is opened. Until then, formula values can be absent. Tell the user about the limitation when relevant. Do not use raw note-content tools on spreadsheets.

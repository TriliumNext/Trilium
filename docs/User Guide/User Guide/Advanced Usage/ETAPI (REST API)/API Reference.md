# API Reference
External Trilium API

## <span class="tn-icon bx bx-lock-alt"></span> Authentication

### `EtapiTokenAuth`

API key in the `Authorization` header.

### `EtapiBasicAuth`

HTTP `basic` authentication.

Basic Auth where username is arbitrary string (e.g. "trilium", not checked), username is the ETAPI token. To emphasize, do not use Trilium password here (won't work), only the generated ETAPI token (from Options -> ETAPI)

## <span class="tn-icon bx bx-note"></span> Notes

Notes and their content, and the import and export of whole subtrees.

### Create a note

`POST /create-note` · `createNote`

Create a note and place it into the note tree

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Request body** (required)

*   `application/json`: [`CreateNoteDef`](#schema-CreateNoteDef)

<div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
<div class="trilium-multicolumn-column">

| Property | Description |
| --- | --- |
| `parentNoteId`  <br>_required_ | [`EntityId`](#schema-EntityId)  <br>Note ID of the parent note in the tree |
| `title`  <br>_required_ | `string` |
| `type`  <br>_required_ | `string`  <br>One of `text`, `code`, `file`, `image`, `search`, `book`, `relationMap`, `render`. |
| `mime` | `string`  <br>this needs to be specified only for note types 'code', 'file', 'image'. |
| `content`  <br>_required_ | `string` |
| `notePosition` | `integer`  <br>Position of the note in the parent. Normal ordering is 10, 20, 30 ... So if you want to create a note on the first position, use e.g. 5, for second position 15, for last e.g. 1000000 |
| `prefix` | `string`  <br>Prefix is branch (placement) specific title prefix for the note. Let's say you have your note placed into two different places in the tree, but you want to change the title a bit in one of the placements. For this you can use prefix. |
| `isExpanded` | `boolean`  <br>true if this note (as a folder) should appear expanded |
| `noteId` | [`EntityId`](#schema-EntityId)  <br>DON'T specify unless you want to force a specific noteId. It must not belong to an existing note. |
| `branchId` | [`EntityId`](#schema-EntityId)  <br>DON'T specify unless you want to force a specific branchId |
| `dateCreated` | [`LocalDateTime`](#schema-LocalDateTime)  <br>Local timestap of the note creation. Specify only if you want to override the default (current datetime in the current timezone/offset). |
| `utcDateCreated` | [`UtcDateTime`](#schema-UtcDateTime)  <br>UTC timestap of the note creation. Specify only if you want to override the default (current datetime). |
| `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime)  <br>UTC timestamp of the note's last modification, e.g. to keep the date of a note being migrated from another application. The local dateModified is derived from it. Specify only if you want to override the default (current datetime). |

</div>
<div class="trilium-multicolumn-column">

```json
{
    "parentNoteId": "evnnmvHTCgIn",
    "title": "string",
    "type": "text",
    "mime": "application/json",
    "content": "string",
    "notePosition": 0,
    "prefix": "string",
    "isExpanded": true,
    "noteId": "evnnmvHTCgIn",
    "branchId": "evnnmvHTCgIn",
    "dateCreated": "2021-12-31 20:18:11.930+0100",
    "utcDateCreated": "2021-12-31 19:18:11.930Z",
    "utcDateModified": "2021-12-31 19:18:11.930Z"
}
```

</div>
</div>

**Responses**

=== "201: note created"

    *   `application/json; charset=utf-8`: [`NoteWithBranch`](#schema-NoteWithBranch)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `note` | [`Note`](#schema-Note) |
    | `branch` | [`Branch`](#schema-Branch)  <br>Branch places the note into the tree, it represents the relationship between a parent note and child note |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "note": {
            "noteId": "evnnmvHTCgIn",
            "title": "string",
            "type": "text",
            "mime": "string",
            "isProtected": true,
            "blobId": "string",
            "attributes": [
                {
                    "attributeId": "evnnmvHTCgIn",
                    "noteId": "evnnmvHTCgIn",
                    "type": "label",
                    "name": "shareCss",
                    "value": "string",
                    "position": 0,
                    "isInheritable": true,
                    "utcDateModified": "2021-12-31 19:18:11.930Z"
                }
            ],
            "parentNoteIds": [
                "evnnmvHTCgIn"
            ],
            "childNoteIds": [
                "evnnmvHTCgIn"
            ],
            "parentBranchIds": [
                "evnnmvHTCgIn"
            ],
            "childBranchIds": [
                "evnnmvHTCgIn"
            ],
            "dateCreated": "2021-12-31 20:18:11.930+0100",
            "dateModified": "2021-12-31 20:18:11.930+0100",
            "utcDateCreated": "2021-12-31 19:18:11.930Z",
            "utcDateModified": "2021-12-31 19:18:11.930Z"
        },
        "branch": {
            "branchId": "evnnmvHTCgIn",
            "noteId": "evnnmvHTCgIn",
            "parentNoteId": "evnnmvHTCgIn",
            "prefix": "string",
            "notePosition": 0,
            "isExpanded": true,
            "utcDateModified": "2021-12-31 19:18:11.930Z"
        }
    }
    ```

    </div>
    </div>

=== "409: a note with the given noteId already exists (NOTE\_ALREADY\_EXISTS)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Search notes

`GET /notes` · `searchNotes`

Search notes. Protected notes are left out, even while the protected session is open: a query neither returns them nor matches against their title, content or attributes.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Query parameters**

| Name | Description |
| --- | --- |
| `search`  <br>_required_ | `string`  <br>search query string as described in [https://triliumnext.github.io/Docs/Wiki/search.html](https://triliumnext.github.io/Docs/Wiki/search.html) |
| `fastSearch` | `boolean`  <br>enable fast search (fulltext doesn't look into content) |
| `includeArchivedNotes` | `boolean`  <br>search by default ignores archived notes. Set to 'true' to includes archived notes into search results. |
| `ancestorNoteId` | [`EntityId`](#schema-EntityId)  <br>search only in a subtree identified by the subtree noteId. By default whole tree is searched. |
| `ancestorDepth` | `string`  <br>define how deep in the tree should the notes be searched |
| `orderBy` | `string`  <br>name of the property/label to order search results by |
| `orderDirection` | `string`  <br>order direction, ascending or descending. One of `asc`, `desc`. |
| `limit` | `integer`  <br>limit the number of results you want to receive |
| `debug` | `boolean`  <br>set to true to get debug information in the response (search query parsing) |

**Responses**

=== "200: search response"

    *   `application/json; charset=utf-8`: [`SearchResponse`](#schema-SearchResponse)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `results`  <br>_required_ | array of [`Note`](#schema-Note) |
    | `debugInfo` | `object`  <br>debugging info on parsing the search query enabled with &debug=true parameter |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "results": [
            {
                "noteId": "evnnmvHTCgIn",
                "title": "string",
                "type": "text",
                "mime": "string",
                "isProtected": true,
                "blobId": "string",
                "attributes": [
                    {
                        "attributeId": "evnnmvHTCgIn",
                        "noteId": "evnnmvHTCgIn",
                        "type": "label",
                        "name": "shareCss",
                        "value": "string",
                        "position": 0,
                        "isInheritable": true,
                        "utcDateModified": "2021-12-31 19:18:11.930Z"
                    }
                ],
                "parentNoteIds": [
                    "evnnmvHTCgIn"
                ],
                "childNoteIds": [
                    "evnnmvHTCgIn"
                ],
                "parentBranchIds": [
                    "evnnmvHTCgIn"
                ],
                "childBranchIds": [
                    "evnnmvHTCgIn"
                ],
                "dateCreated": "2021-12-31 20:18:11.930+0100",
                "dateModified": "2021-12-31 20:18:11.930+0100",
                "utcDateCreated": "2021-12-31 19:18:11.930Z",
                "utcDateModified": "2021-12-31 19:18:11.930Z"
            }
        ],
        "debugInfo": {}
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Get a note

`GET /notes/{noteId}` · `getNoteById`

Returns a note identified by its ID

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `noteId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Responses**

=== "200: note response"

    *   `application/json; charset=utf-8`: [`Note`](#schema-Note)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `noteId` | [`EntityId`](#schema-EntityId) |
    | `title` | `string`  <br>Title of the note. Returned as "\[protected\]" for protected notes, even while the protected session is open. |
    | `type` | `string`  <br>One of `text`, `code`, `render`, `file`, `image`, `search`, `relationMap`, `book`, `noteMap`, `mermaid`, `webView`, `shortcut`, `doc`, `contentWidget`, `launcher`. |
    | `mime` | `string` |
    | `isProtected` | `boolean` |
    | `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
    | `attributes` | [`AttributeList`](#schema-AttributeList) |
    | `parentNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `childNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `parentBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `childBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `dateCreated` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `dateModified` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `utcDateCreated` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime)  <br>Writable through PATCH, e.g. to restore a migrated note's date after its content was rewritten. The local dateModified is derived from it. |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "noteId": "evnnmvHTCgIn",
        "title": "string",
        "type": "text",
        "mime": "string",
        "isProtected": true,
        "blobId": "string",
        "attributes": [
            {
                "attributeId": "evnnmvHTCgIn",
                "noteId": "evnnmvHTCgIn",
                "type": "label",
                "name": "shareCss",
                "value": "string",
                "position": 0,
                "isInheritable": true,
                "utcDateModified": "2021-12-31 19:18:11.930Z"
            }
        ],
        "parentNoteIds": [
            "evnnmvHTCgIn"
        ],
        "childNoteIds": [
            "evnnmvHTCgIn"
        ],
        "parentBranchIds": [
            "evnnmvHTCgIn"
        ],
        "childBranchIds": [
            "evnnmvHTCgIn"
        ],
        "dateCreated": "2021-12-31 20:18:11.930+0100",
        "dateModified": "2021-12-31 20:18:11.930+0100",
        "utcDateCreated": "2021-12-31 19:18:11.930Z",
        "utcDateModified": "2021-12-31 19:18:11.930Z"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Delete a note

`DELETE /notes/{noteId}` · `deleteNoteById`

deletes a single note based on the noteId supplied

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `noteId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Responses**

=== "204: note deleted"

    No content.

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Update a note

`PATCH /notes/{noteId}` · `patchNoteById`

patch a note identified by the noteId with changes in the body

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `noteId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Request body** (required)

*   `application/json`: [`Note`](#schema-Note)

<div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
<div class="trilium-multicolumn-column">

| Property | Description |
| --- | --- |
| `noteId` | [`EntityId`](#schema-EntityId) |
| `title` | `string`  <br>Title of the note. Returned as "\[protected\]" for protected notes, even while the protected session is open. |
| `type` | `string`  <br>One of `text`, `code`, `render`, `file`, `image`, `search`, `relationMap`, `book`, `noteMap`, `mermaid`, `webView`, `shortcut`, `doc`, `contentWidget`, `launcher`. |
| `mime` | `string` |
| `isProtected` | `boolean` |
| `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
| `attributes` | [`AttributeList`](#schema-AttributeList) |
| `parentNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
| `childNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
| `parentBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
| `childBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
| `dateCreated` | [`LocalDateTime`](#schema-LocalDateTime) |
| `dateModified` | [`LocalDateTime`](#schema-LocalDateTime) |
| `utcDateCreated` | [`UtcDateTime`](#schema-UtcDateTime) |
| `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime)  <br>Writable through PATCH, e.g. to restore a migrated note's date after its content was rewritten. The local dateModified is derived from it. |

</div>
<div class="trilium-multicolumn-column">

```json
{
    "title": "string",
    "type": "text",
    "mime": "string",
    "blobId": "string",
    "dateCreated": "2021-12-31 20:18:11.930+0100",
    "utcDateCreated": "2021-12-31 19:18:11.930Z",
    "utcDateModified": "2021-12-31 19:18:11.930Z"
}
```

</div>
</div>

**Responses**

=== "200: note updated"

    *   `application/json; charset=utf-8`: [`Note`](#schema-Note)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `noteId` | [`EntityId`](#schema-EntityId) |
    | `title` | `string`  <br>Title of the note. Returned as "\[protected\]" for protected notes, even while the protected session is open. |
    | `type` | `string`  <br>One of `text`, `code`, `render`, `file`, `image`, `search`, `relationMap`, `book`, `noteMap`, `mermaid`, `webView`, `shortcut`, `doc`, `contentWidget`, `launcher`. |
    | `mime` | `string` |
    | `isProtected` | `boolean` |
    | `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
    | `attributes` | [`AttributeList`](#schema-AttributeList) |
    | `parentNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `childNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `parentBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `childBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `dateCreated` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `dateModified` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `utcDateCreated` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime)  <br>Writable through PATCH, e.g. to restore a migrated note's date after its content was rewritten. The local dateModified is derived from it. |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "noteId": "evnnmvHTCgIn",
        "title": "string",
        "type": "text",
        "mime": "string",
        "isProtected": true,
        "blobId": "string",
        "attributes": [
            {
                "attributeId": "evnnmvHTCgIn",
                "noteId": "evnnmvHTCgIn",
                "type": "label",
                "name": "shareCss",
                "value": "string",
                "position": 0,
                "isInheritable": true,
                "utcDateModified": "2021-12-31 19:18:11.930Z"
            }
        ],
        "parentNoteIds": [
            "evnnmvHTCgIn"
        ],
        "childNoteIds": [
            "evnnmvHTCgIn"
        ],
        "parentBranchIds": [
            "evnnmvHTCgIn"
        ],
        "childBranchIds": [
            "evnnmvHTCgIn"
        ],
        "dateCreated": "2021-12-31 20:18:11.930+0100",
        "dateModified": "2021-12-31 20:18:11.930+0100",
        "utcDateCreated": "2021-12-31 19:18:11.930Z",
        "utcDateModified": "2021-12-31 19:18:11.930Z"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Get the content of a note

`GET /notes/{noteId}/content` · `getNoteContent`

Returns note content identified by its ID. The response carries the note's MIME type as its `Content-Type`.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `noteId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Responses**

=== "200: note content"

    *   `*/*`: `string (binary)`

### Replace the content of a note

`PUT /notes/{noteId}/content` · `putNoteContentById`

Updates note content identified by its ID

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `noteId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Request body** (required)

New content of the note, stored as sent. Send text (such as the HTML of a text note) as `text/plain`, JSON (such as a canvas or spreadsheet) as `text/plain` or `application/json`, and binary data (such as the file of an image or file note) as `application/octet-stream`; other content types are refused with `400 UNSUPPORTED_CONTENT_TYPE`.

=== "`text/plain`: `string`"

=== "`application/json`: `any`"

    ```json
    {
        "key": "value"
    }
    ```

=== "`application/octet-stream`: `string (binary)`"

**Responses**

=== "204: note content updated"

    No content.

### Export a subtree

`GET /notes/{noteId}/export` · `exportNoteSubtree`

Exports ZIP file export of a given note subtree. To export whole document, use "root" for noteId. Protected notes are exported as "\[protected\]", without their content or attachments, even while the protected session is open. The "share" format refuses a subtree that contains a protected note with NOTE\_IS\_PROTECTED.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `noteId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Query parameters**

| Name | Description |
| --- | --- |
| `format` | `any`  <br>One of `html`, `markdown`, `share`. |

**Responses**

=== "200: export ZIP file"

    *   `application/zip`: `string (binary)`

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Import a ZIP archive

`POST /notes/{noteId}/import` · `importZip`

Imports ZIP file into a given note. For a token without `notifications:write`, the labels that define a reminder, which raises notifications, are saved disabled with the prefix `disabled:`: `reminder`, the `reminder:` labels, `due`, the `due:` labels and `notificationGroup`. The labels `reminder:state`, `reminder:activated` and `reminder:mark`, which Trilium keeps for reminders, are never imported.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `noteId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Request body** (required)

The ZIP file, sent as `application/zip` or `application/octet-stream`; other content types are not accepted.

*   `application/zip`: `string (binary)`
*   `application/octet-stream`: `string (binary)`

**Responses**

=== "201: note created"

    *   `application/json; charset=utf-8`: [`NoteWithBranch`](#schema-NoteWithBranch)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `note` | [`Note`](#schema-Note) |
    | `branch` | [`Branch`](#schema-Branch)  <br>Branch places the note into the tree, it represents the relationship between a parent note and child note |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "note": {
            "noteId": "evnnmvHTCgIn",
            "title": "string",
            "type": "text",
            "mime": "string",
            "isProtected": true,
            "blobId": "string",
            "attributes": [
                {
                    "attributeId": "evnnmvHTCgIn",
                    "noteId": "evnnmvHTCgIn",
                    "type": "label",
                    "name": "shareCss",
                    "value": "string",
                    "position": 0,
                    "isInheritable": true,
                    "utcDateModified": "2021-12-31 19:18:11.930Z"
                }
            ],
            "parentNoteIds": [
                "evnnmvHTCgIn"
            ],
            "childNoteIds": [
                "evnnmvHTCgIn"
            ],
            "parentBranchIds": [
                "evnnmvHTCgIn"
            ],
            "childBranchIds": [
                "evnnmvHTCgIn"
            ],
            "dateCreated": "2021-12-31 20:18:11.930+0100",
            "dateModified": "2021-12-31 20:18:11.930+0100",
            "utcDateCreated": "2021-12-31 19:18:11.930Z",
            "utcDateModified": "2021-12-31 19:18:11.930Z"
        },
        "branch": {
            "branchId": "evnnmvHTCgIn",
            "noteId": "evnnmvHTCgIn",
            "parentNoteId": "evnnmvHTCgIn",
            "prefix": "string",
            "notePosition": 0,
            "isExpanded": true,
            "utcDateModified": "2021-12-31 19:18:11.930Z"
        }
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Restore a deleted note

`POST /notes/{noteId}/undelete` · `undeleteNote`

Restore a deleted note. The note must be deleted and must have at least one undeleted parent.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `noteId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Responses**

=== "200: note restored successfully"

    *   `application/json; charset=utf-8`: `object`

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `success` | `boolean` |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "success": true
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### List recent changes

`GET /notes/history` · `getNoteHistory`

Returns recent changes including note creations, modifications, and deletions

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Query parameters**

| Name | Description |
| --- | --- |
| `ancestorNoteId` | [`EntityId`](#schema-EntityId)  <br>Limit changes to a subtree identified by this note ID. Defaults to "root" (all notes). |

**Responses**

=== "200: list of recent changes"

    *   `application/json; charset=utf-8`: array of [`RecentChange`](#schema-RecentChange)

    ```json
    [
        {
            "noteId": "evnnmvHTCgIn",
            "title": "string",
            "current_title": "string",
            "current_isDeleted": true,
            "current_deleteId": "string",
            "current_isProtected": true,
            "utcDate": "2021-12-31 19:18:11.930Z",
            "date": "2021-12-31 20:18:11.930+0100",
            "canBeUndeleted": true
        }
    ]
    ```

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

## <span class="tn-icon bx bx-git-branch"></span> Branches

Branches place a note in the tree, under a parent note.

### Create a branch

`POST /branches` · `postBranch`

Create a branch (clone a note to a different location in the tree). In case there is a branch between parent note and child note already, then this will update the existing branch with prefix, notePosition and isExpanded.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Request body** (required)

*   `application/json`: [`Branch`](#schema-Branch)

<div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
<div class="trilium-multicolumn-column">

| Property | Description |
| --- | --- |
| `branchId` | [`EntityId`](#schema-EntityId) |
| `noteId` | [`EntityId`](#schema-EntityId)  <br>identifies the child note |
| `parentNoteId` | [`EntityId`](#schema-EntityId)  <br>identifies the parent note |
| `prefix` | `string` |
| `notePosition` | `integer (int32)` |
| `isExpanded` | `boolean` |
| `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |

</div>
<div class="trilium-multicolumn-column">

```json
{
    "branchId": "evnnmvHTCgIn",
    "prefix": "string",
    "notePosition": 0,
    "isExpanded": true
}
```

</div>
</div>

**Responses**

=== "200: existing branch updated"

    *   `application/json; charset=utf-8`: [`Branch`](#schema-Branch)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `branchId` | [`EntityId`](#schema-EntityId) |
    | `noteId` | [`EntityId`](#schema-EntityId)  <br>identifies the child note |
    | `parentNoteId` | [`EntityId`](#schema-EntityId)  <br>identifies the parent note |
    | `prefix` | `string` |
    | `notePosition` | `integer (int32)` |
    | `isExpanded` | `boolean` |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "branchId": "evnnmvHTCgIn",
        "noteId": "evnnmvHTCgIn",
        "parentNoteId": "evnnmvHTCgIn",
        "prefix": "string",
        "notePosition": 0,
        "isExpanded": true,
        "utcDateModified": "2021-12-31 19:18:11.930Z"
    }
    ```

    </div>
    </div>

=== "201: branch created"

    *   `application/json; charset=utf-8`: [`Branch`](#schema-Branch)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `branchId` | [`EntityId`](#schema-EntityId) |
    | `noteId` | [`EntityId`](#schema-EntityId)  <br>identifies the child note |
    | `parentNoteId` | [`EntityId`](#schema-EntityId)  <br>identifies the parent note |
    | `prefix` | `string` |
    | `notePosition` | `integer (int32)` |
    | `isExpanded` | `boolean` |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "branchId": "evnnmvHTCgIn",
        "noteId": "evnnmvHTCgIn",
        "parentNoteId": "evnnmvHTCgIn",
        "prefix": "string",
        "notePosition": 0,
        "isExpanded": true,
        "utcDateModified": "2021-12-31 19:18:11.930Z"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Get a branch

`GET /branches/{branchId}` · `getBranchById`

Returns a branch identified by its ID

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `branchId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Responses**

=== "200: branch response"

    *   `application/json; charset=utf-8`: [`Branch`](#schema-Branch)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `branchId` | [`EntityId`](#schema-EntityId) |
    | `noteId` | [`EntityId`](#schema-EntityId)  <br>identifies the child note |
    | `parentNoteId` | [`EntityId`](#schema-EntityId)  <br>identifies the parent note |
    | `prefix` | `string` |
    | `notePosition` | `integer (int32)` |
    | `isExpanded` | `boolean` |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "branchId": "evnnmvHTCgIn",
        "noteId": "evnnmvHTCgIn",
        "parentNoteId": "evnnmvHTCgIn",
        "prefix": "string",
        "notePosition": 0,
        "isExpanded": true,
        "utcDateModified": "2021-12-31 19:18:11.930Z"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Delete a branch

`DELETE /branches/{branchId}` · `deleteBranchById`

deletes a branch based on the branchId supplied. If this is the last branch of the (child) note, then the note is deleted as well.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `branchId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Responses**

=== "204: branch deleted"

    No content.

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Update a branch

`PATCH /branches/{branchId}` · `patchBranchById`

patch a branch identified by the branchId with changes in the body. Only prefix and notePosition can be updated. If you want to update other properties, you need to delete the old branch and create a new one.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `branchId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Request body** (required)

*   `application/json`: [`Branch`](#schema-Branch)

<div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
<div class="trilium-multicolumn-column">

| Property | Description |
| --- | --- |
| `branchId` | [`EntityId`](#schema-EntityId) |
| `noteId` | [`EntityId`](#schema-EntityId)  <br>identifies the child note |
| `parentNoteId` | [`EntityId`](#schema-EntityId)  <br>identifies the parent note |
| `prefix` | `string` |
| `notePosition` | `integer (int32)` |
| `isExpanded` | `boolean` |
| `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |

</div>
<div class="trilium-multicolumn-column">

```json
{
    "branchId": "evnnmvHTCgIn",
    "prefix": "string",
    "notePosition": 0,
    "isExpanded": true
}
```

</div>
</div>

**Responses**

=== "200: branch updated"

    *   `application/json; charset=utf-8`: [`Branch`](#schema-Branch)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `branchId` | [`EntityId`](#schema-EntityId) |
    | `noteId` | [`EntityId`](#schema-EntityId)  <br>identifies the child note |
    | `parentNoteId` | [`EntityId`](#schema-EntityId)  <br>identifies the parent note |
    | `prefix` | `string` |
    | `notePosition` | `integer (int32)` |
    | `isExpanded` | `boolean` |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "branchId": "evnnmvHTCgIn",
        "noteId": "evnnmvHTCgIn",
        "parentNoteId": "evnnmvHTCgIn",
        "prefix": "string",
        "notePosition": 0,
        "isExpanded": true,
        "utcDateModified": "2021-12-31 19:18:11.930Z"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Refresh the order of child notes

`POST /refresh-note-ordering/{parentNoteId}` · `postRefreshNoteOrdering`

notePositions in branches are not automatically pushed to connected clients and need a specific instruction. If you want your changes to be in effect immediately, call this service after setting branches' notePosition. Note that you need to supply "parentNoteId" of branch(es) with changed positions.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `parentNoteId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Responses**

=== "204: note ordering refreshed"

    No content.

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

## <span class="tn-icon bx bx-purchase-tag"></span> Attributes

Labels and relations of a note.

### Create an attribute

`POST /attributes` · `postAttribute`

create an attribute for a given note

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Request body** (required)

*   `application/json`: [`Attribute`](#schema-Attribute)

<div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
<div class="trilium-multicolumn-column">

| Property | Description |
| --- | --- |
| `attributeId` | [`EntityId`](#schema-EntityId) |
| `noteId` | [`EntityId`](#schema-EntityId)  <br>identifies the child note |
| `type` | `string`  <br>One of `label`, `relation`. |
| `name` | `string`  <br>Matches `^[^\s]+`. |
| `value` | `string` |
| `position` | `integer (int32)` |
| `isInheritable` | `boolean` |
| `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |

</div>
<div class="trilium-multicolumn-column">

```json
{
    "attributeId": "evnnmvHTCgIn",
    "type": "label",
    "name": "shareCss",
    "value": "string",
    "position": 0,
    "isInheritable": true
}
```

</div>
</div>

**Responses**

=== "201: attribute created"

    *   `application/json; charset=utf-8`: [`Attribute`](#schema-Attribute)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `attributeId` | [`EntityId`](#schema-EntityId) |
    | `noteId` | [`EntityId`](#schema-EntityId)  <br>identifies the child note |
    | `type` | `string`  <br>One of `label`, `relation`. |
    | `name` | `string`  <br>Matches `^[^\s]+`. |
    | `value` | `string` |
    | `position` | `integer (int32)` |
    | `isInheritable` | `boolean` |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "attributeId": "evnnmvHTCgIn",
        "noteId": "evnnmvHTCgIn",
        "type": "label",
        "name": "shareCss",
        "value": "string",
        "position": 0,
        "isInheritable": true,
        "utcDateModified": "2021-12-31 19:18:11.930Z"
    }
    ```

    </div>
    </div>

=== "400: a property is not known or has a wrong value (`PROPERTY_NOT_ALLOWED`, `PROPERTY_VALIDATION_ERROR`); or the label is `reminder:state`, `reminder:activated` or `reminder:mark`, which Trilium keeps for reminders (`ATTRIBUTE_RESERVED_NAME`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "403: the label defines a reminder, which raises notifications: `reminder`, a `reminder:` label, `due`, a `due:` label or `notificationGroup`; and the token lacks `notifications:write` (`PERMISSION_DENIED`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "409: an attribute with the given attributeId already exists (ATTRIBUTE\_ALREADY\_EXISTS)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Get an attribute

`GET /attributes/{attributeId}` · `getAttributeById`

Returns an attribute identified by its ID

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `attributeId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Responses**

=== "200: attribute response"

    *   `application/json; charset=utf-8`: [`Attribute`](#schema-Attribute)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `attributeId` | [`EntityId`](#schema-EntityId) |
    | `noteId` | [`EntityId`](#schema-EntityId)  <br>identifies the child note |
    | `type` | `string`  <br>One of `label`, `relation`. |
    | `name` | `string`  <br>Matches `^[^\s]+`. |
    | `value` | `string` |
    | `position` | `integer (int32)` |
    | `isInheritable` | `boolean` |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "attributeId": "evnnmvHTCgIn",
        "noteId": "evnnmvHTCgIn",
        "type": "label",
        "name": "shareCss",
        "value": "string",
        "position": 0,
        "isInheritable": true,
        "utcDateModified": "2021-12-31 19:18:11.930Z"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Delete an attribute

`DELETE /attributes/{attributeId}` · `deleteAttributeById`

deletes an attribute based on the attributeId supplied.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `attributeId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Responses**

=== "204: attribute deleted"

    No content.

=== "400: the label is `reminder:state`, `reminder:activated` or `reminder:mark`, which Trilium keeps for reminders (`ATTRIBUTE_RESERVED_NAME`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "403: the label defines a reminder, which raises notifications: `reminder`, a `reminder:` label, `due`, a `due:` label or `notificationGroup`; and the token lacks `notifications:write` (`PERMISSION_DENIED`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Update an attribute

`PATCH /attributes/{attributeId}` · `patchAttributeById`

patch an attribute identified by the attributeId with changes in the body. For labels, only value and position can be updated. For relations, only position can be updated. If you want to modify other properties, you need to delete the old attribute and create a new one.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `attributeId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Request body** (required)

*   `application/json`: [`Attribute`](#schema-Attribute)

<div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
<div class="trilium-multicolumn-column">

| Property | Description |
| --- | --- |
| `attributeId` | [`EntityId`](#schema-EntityId) |
| `noteId` | [`EntityId`](#schema-EntityId)  <br>identifies the child note |
| `type` | `string`  <br>One of `label`, `relation`. |
| `name` | `string`  <br>Matches `^[^\s]+`. |
| `value` | `string` |
| `position` | `integer (int32)` |
| `isInheritable` | `boolean` |
| `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |

</div>
<div class="trilium-multicolumn-column">

```json
{
    "attributeId": "evnnmvHTCgIn",
    "type": "label",
    "name": "shareCss",
    "value": "string",
    "position": 0,
    "isInheritable": true
}
```

</div>
</div>

**Responses**

=== "200: attribute updated"

    *   `application/json; charset=utf-8`: [`Attribute`](#schema-Attribute)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `attributeId` | [`EntityId`](#schema-EntityId) |
    | `noteId` | [`EntityId`](#schema-EntityId)  <br>identifies the child note |
    | `type` | `string`  <br>One of `label`, `relation`. |
    | `name` | `string`  <br>Matches `^[^\s]+`. |
    | `value` | `string` |
    | `position` | `integer (int32)` |
    | `isInheritable` | `boolean` |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "attributeId": "evnnmvHTCgIn",
        "noteId": "evnnmvHTCgIn",
        "type": "label",
        "name": "shareCss",
        "value": "string",
        "position": 0,
        "isInheritable": true,
        "utcDateModified": "2021-12-31 19:18:11.930Z"
    }
    ```

    </div>
    </div>

=== "400: a property is not known or has a wrong value (`PROPERTY_NOT_ALLOWED`, `PROPERTY_VALIDATION_ERROR`); or the label is `reminder:state`, `reminder:activated` or `reminder:mark`, which Trilium keeps for reminders (`ATTRIBUTE_RESERVED_NAME`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "403: the label defines a reminder, which raises notifications: `reminder`, a `reminder:` label, `due`, a `due:` label or `notificationGroup`; and the token lacks `notifications:write` (`PERMISSION_DENIED`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

## <span class="tn-icon bx bx-paperclip"></span> Attachments

Files attached to a note.

### List the attachments of a note

`GET /notes/{noteId}/attachments` · `getNoteAttachments`

Returns all attachments for a note identified by its ID

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `noteId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Responses**

=== "200: list of attachments"

    *   `application/json; charset=utf-8`: array of [`Attachment`](#schema-Attachment)

    ```json
    [
        {
            "attachmentId": "evnnmvHTCgIn",
            "ownerId": "evnnmvHTCgIn",
            "role": "string",
            "mime": "string",
            "title": "string",
            "position": 0,
            "blobId": "string",
            "dateModified": "2021-12-31 20:18:11.930+0100",
            "utcDateModified": "2021-12-31 19:18:11.930Z",
            "utcDateScheduledForErasureSince": "2021-12-31 19:18:11.930Z",
            "contentLength": 0
        }
    ]
    ```

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Create an attachment

`POST /attachments` · `postAttachment`

create an attachment

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Request body** (required)

*   `application/json`: [`CreateAttachment`](#schema-CreateAttachment)

<div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
<div class="trilium-multicolumn-column">

| Property | Description |
| --- | --- |
| `ownerId` | [`EntityId`](#schema-EntityId)  <br>identifies the owner of the attachment, is either noteId or revisionId |
| `role` | `string` |
| `mime` | `string` |
| `title` | `string` |
| `content` | `string`  <br>Text content of the attachment, stored as-is. To store binary content, create the attachment without it, then upload the data with `PUT /attachments/{attachmentId}/content`. |
| `position` | `integer (int32)` |

</div>
<div class="trilium-multicolumn-column">

```json
{
    "ownerId": "evnnmvHTCgIn",
    "role": "string",
    "mime": "string",
    "title": "string",
    "content": "string",
    "position": 0
}
```

</div>
</div>

**Responses**

=== "201: attachment created"

    *   `application/json; charset=utf-8`: [`Attachment`](#schema-Attachment)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `attachmentId` | [`EntityId`](#schema-EntityId) |
    | `ownerId` | [`EntityId`](#schema-EntityId)  <br>identifies the owner of the attachment, is either noteId or revisionId |
    | `role` | `string` |
    | `mime` | `string` |
    | `title` | `string`  <br>Title of the attachment. Returned as "\[protected\]" for protected attachments, even while the protected session is open. |
    | `position` | `integer (int32)` |
    | `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
    | `dateModified` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `utcDateScheduledForErasureSince` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `contentLength` | `integer (int32)` |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "attachmentId": "evnnmvHTCgIn",
        "ownerId": "evnnmvHTCgIn",
        "role": "string",
        "mime": "string",
        "title": "string",
        "position": 0,
        "blobId": "string",
        "dateModified": "2021-12-31 20:18:11.930+0100",
        "utcDateModified": "2021-12-31 19:18:11.930Z",
        "utcDateScheduledForErasureSince": "2021-12-31 19:18:11.930Z",
        "contentLength": 0
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Get an attachment

`GET /attachments/{attachmentId}` · `getAttachmentById`

Returns an attachment identified by its ID

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `attachmentId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Responses**

=== "200: attachment response"

    *   `application/json; charset=utf-8`: [`Attachment`](#schema-Attachment)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `attachmentId` | [`EntityId`](#schema-EntityId) |
    | `ownerId` | [`EntityId`](#schema-EntityId)  <br>identifies the owner of the attachment, is either noteId or revisionId |
    | `role` | `string` |
    | `mime` | `string` |
    | `title` | `string`  <br>Title of the attachment. Returned as "\[protected\]" for protected attachments, even while the protected session is open. |
    | `position` | `integer (int32)` |
    | `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
    | `dateModified` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `utcDateScheduledForErasureSince` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `contentLength` | `integer (int32)` |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "attachmentId": "evnnmvHTCgIn",
        "ownerId": "evnnmvHTCgIn",
        "role": "string",
        "mime": "string",
        "title": "string",
        "position": 0,
        "blobId": "string",
        "dateModified": "2021-12-31 20:18:11.930+0100",
        "utcDateModified": "2021-12-31 19:18:11.930Z",
        "utcDateScheduledForErasureSince": "2021-12-31 19:18:11.930Z",
        "contentLength": 0
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Delete an attachment

`DELETE /attachments/{attachmentId}` · `deleteAttachmentById`

deletes an attachment based on the attachmentId supplied.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `attachmentId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Responses**

=== "204: attachment deleted"

    No content.

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Update an attachment

`PATCH /attachments/{attachmentId}` · `patchAttachmentById`

patch an attachment identified by the attachmentId with changes in the body. Only role, mime, title, and position are patchable.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `attachmentId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Request body** (required)

*   `application/json`: [`Attachment`](#schema-Attachment)

<div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
<div class="trilium-multicolumn-column">

| Property | Description |
| --- | --- |
| `attachmentId` | [`EntityId`](#schema-EntityId) |
| `ownerId` | [`EntityId`](#schema-EntityId)  <br>identifies the owner of the attachment, is either noteId or revisionId |
| `role` | `string` |
| `mime` | `string` |
| `title` | `string`  <br>Title of the attachment. Returned as "\[protected\]" for protected attachments, even while the protected session is open. |
| `position` | `integer (int32)` |
| `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
| `dateModified` | [`LocalDateTime`](#schema-LocalDateTime) |
| `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |
| `utcDateScheduledForErasureSince` | [`UtcDateTime`](#schema-UtcDateTime) |
| `contentLength` | `integer (int32)` |

</div>
<div class="trilium-multicolumn-column">

```json
{
    "ownerId": "evnnmvHTCgIn",
    "role": "string",
    "mime": "string",
    "title": "string",
    "position": 0,
    "blobId": "string",
    "contentLength": 0
}
```

</div>
</div>

**Responses**

=== "200: attribute updated"

    *   `application/json; charset=utf-8`: [`Attachment`](#schema-Attachment)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `attachmentId` | [`EntityId`](#schema-EntityId) |
    | `ownerId` | [`EntityId`](#schema-EntityId)  <br>identifies the owner of the attachment, is either noteId or revisionId |
    | `role` | `string` |
    | `mime` | `string` |
    | `title` | `string`  <br>Title of the attachment. Returned as "\[protected\]" for protected attachments, even while the protected session is open. |
    | `position` | `integer (int32)` |
    | `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
    | `dateModified` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `utcDateScheduledForErasureSince` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `contentLength` | `integer (int32)` |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "attachmentId": "evnnmvHTCgIn",
        "ownerId": "evnnmvHTCgIn",
        "role": "string",
        "mime": "string",
        "title": "string",
        "position": 0,
        "blobId": "string",
        "dateModified": "2021-12-31 20:18:11.930+0100",
        "utcDateModified": "2021-12-31 19:18:11.930Z",
        "utcDateScheduledForErasureSince": "2021-12-31 19:18:11.930Z",
        "contentLength": 0
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Get the content of an attachment

`GET /attachments/{attachmentId}/content` · `getAttachmentContent`

Returns attachment content identified by its ID. The response carries the attachment's MIME type as its `Content-Type`.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `attachmentId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Responses**

=== "200: attachment content"

    *   `*/*`: `string (binary)`

### Replace the content of an attachment

`PUT /attachments/{attachmentId}/content` · `putAttachmentContentById`

Updates attachment content identified by its ID

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `attachmentId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Request body** (required)

New content of the attachment, stored as sent. Send text as `text/plain`, JSON as `text/plain` or `application/json`, and binary data (such as an image or a PDF) as `application/octet-stream`; other content types are refused with `400 UNSUPPORTED_CONTENT_TYPE`.

=== "`text/plain`: `string`"

=== "`application/json`: `any`"

    ```json
    {
        "key": "value"
    }
    ```

=== "`application/octet-stream`: `string (binary)`"

**Responses**

=== "204: attachment content updated"

    No content.

## <span class="tn-icon bx bx-history"></span> Revisions

Snapshots of a note's content.

### Create a revision

`POST /notes/{noteId}/revision` · `createRevision`

Create a note revision for the given note

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `noteId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Query parameters**

| Name | Description |
| --- | --- |
| `format` | `any`  <br>One of `html`, `markdown`. |

**Responses**

=== "204: revision has been created"

    No content.

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### List the revisions of a note

`GET /notes/{noteId}/revisions` · `getNoteRevisions`

Returns the revisions of a note identified by its ID. Protected revisions are omitted, since they cannot be read through ETAPI individually either.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `noteId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Responses**

=== "200: list of revisions"

    *   `application/json; charset=utf-8`: array of [`Revision`](#schema-Revision)

    ```json
    [
        {
            "revisionId": "evnnmvHTCgIn",
            "noteId": "evnnmvHTCgIn",
            "type": "text",
            "mime": "string",
            "isProtected": true,
            "title": "string",
            "blobId": "string",
            "dateLastEdited": "2021-12-31 20:18:11.930+0100",
            "dateCreated": "2021-12-31 20:18:11.930+0100",
            "utcDateLastEdited": "2021-12-31 19:18:11.930Z",
            "utcDateCreated": "2021-12-31 19:18:11.930Z",
            "utcDateModified": "2021-12-31 19:18:11.930Z",
            "contentLength": 0
        }
    ]
    ```

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Get a revision

`GET /revisions/{revisionId}` · `getRevisionById`

Returns a revision identified by its ID

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `revisionId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Responses**

=== "200: revision response"

    *   `application/json; charset=utf-8`: [`Revision`](#schema-Revision)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `revisionId` | [`EntityId`](#schema-EntityId) |
    | `noteId` | [`EntityId`](#schema-EntityId) |
    | `type` | `string`  <br>One of `text`, `code`, `render`, `file`, `image`, `search`, `relationMap`, `book`, `noteMap`, `mermaid`, `webView`, `shortcut`, `doc`, `contentWidget`, `launcher`. |
    | `mime` | `string` |
    | `isProtected` | `boolean` |
    | `title` | `string` |
    | `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
    | `dateLastEdited` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `dateCreated` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `utcDateLastEdited` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `utcDateCreated` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `contentLength` | `integer (int32)` |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "revisionId": "evnnmvHTCgIn",
        "noteId": "evnnmvHTCgIn",
        "type": "text",
        "mime": "string",
        "isProtected": true,
        "title": "string",
        "blobId": "string",
        "dateLastEdited": "2021-12-31 20:18:11.930+0100",
        "dateCreated": "2021-12-31 20:18:11.930+0100",
        "utcDateLastEdited": "2021-12-31 19:18:11.930Z",
        "utcDateCreated": "2021-12-31 19:18:11.930Z",
        "utcDateModified": "2021-12-31 19:18:11.930Z",
        "contentLength": 0
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Get the content of a revision

`GET /revisions/{revisionId}/content` · `getRevisionContent`

Returns revision content identified by its ID

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `revisionId`  <br>_required_ | [`EntityId`](#schema-EntityId) |

**Responses**

=== "200: revision content response"

    *   `text/html`: `string`

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

## <span class="tn-icon bx bx-calendar"></span> Calendar

Day, week, month and year notes of the journal, and the inbox note.

### Get the inbox note

`GET /inbox/{date}` · `getInboxNote`

returns an "inbox" note, into which note can be created. Date will be used depending on whether the inbox is a fixed note (identified with #inbox label) or a day note in a journal. A database with neither returns the root note, and ignores the date, rather than creating a journal to hold a day note.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `date`  <br>_required_ | `string (date)` |

**Responses**

=== "200: inbox note"

    *   `application/json; charset=utf-8`: [`Note`](#schema-Note)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `noteId` | [`EntityId`](#schema-EntityId) |
    | `title` | `string`  <br>Title of the note. Returned as "\[protected\]" for protected notes, even while the protected session is open. |
    | `type` | `string`  <br>One of `text`, `code`, `render`, `file`, `image`, `search`, `relationMap`, `book`, `noteMap`, `mermaid`, `webView`, `shortcut`, `doc`, `contentWidget`, `launcher`. |
    | `mime` | `string` |
    | `isProtected` | `boolean` |
    | `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
    | `attributes` | [`AttributeList`](#schema-AttributeList) |
    | `parentNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `childNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `parentBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `childBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `dateCreated` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `dateModified` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `utcDateCreated` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime)  <br>Writable through PATCH, e.g. to restore a migrated note's date after its content was rewritten. The local dateModified is derived from it. |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "noteId": "evnnmvHTCgIn",
        "title": "string",
        "type": "text",
        "mime": "string",
        "isProtected": true,
        "blobId": "string",
        "attributes": [
            {
                "attributeId": "evnnmvHTCgIn",
                "noteId": "evnnmvHTCgIn",
                "type": "label",
                "name": "shareCss",
                "value": "string",
                "position": 0,
                "isInheritable": true,
                "utcDateModified": "2021-12-31 19:18:11.930Z"
            }
        ],
        "parentNoteIds": [
            "evnnmvHTCgIn"
        ],
        "childNoteIds": [
            "evnnmvHTCgIn"
        ],
        "parentBranchIds": [
            "evnnmvHTCgIn"
        ],
        "childBranchIds": [
            "evnnmvHTCgIn"
        ],
        "dateCreated": "2021-12-31 20:18:11.930+0100",
        "dateModified": "2021-12-31 20:18:11.930+0100",
        "utcDateCreated": "2021-12-31 19:18:11.930Z",
        "utcDateModified": "2021-12-31 19:18:11.930Z"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Get a day note

`GET /calendar/days/{date}` · `getDayNote`

returns a day note for a given date. Gets created if doesn't exist.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `date`  <br>_required_ | `string (date)` |

**Responses**

=== "200: day note"

    *   `application/json; charset=utf-8`: [`Note`](#schema-Note)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `noteId` | [`EntityId`](#schema-EntityId) |
    | `title` | `string`  <br>Title of the note. Returned as "\[protected\]" for protected notes, even while the protected session is open. |
    | `type` | `string`  <br>One of `text`, `code`, `render`, `file`, `image`, `search`, `relationMap`, `book`, `noteMap`, `mermaid`, `webView`, `shortcut`, `doc`, `contentWidget`, `launcher`. |
    | `mime` | `string` |
    | `isProtected` | `boolean` |
    | `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
    | `attributes` | [`AttributeList`](#schema-AttributeList) |
    | `parentNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `childNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `parentBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `childBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `dateCreated` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `dateModified` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `utcDateCreated` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime)  <br>Writable through PATCH, e.g. to restore a migrated note's date after its content was rewritten. The local dateModified is derived from it. |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "noteId": "evnnmvHTCgIn",
        "title": "string",
        "type": "text",
        "mime": "string",
        "isProtected": true,
        "blobId": "string",
        "attributes": [
            {
                "attributeId": "evnnmvHTCgIn",
                "noteId": "evnnmvHTCgIn",
                "type": "label",
                "name": "shareCss",
                "value": "string",
                "position": 0,
                "isInheritable": true,
                "utcDateModified": "2021-12-31 19:18:11.930Z"
            }
        ],
        "parentNoteIds": [
            "evnnmvHTCgIn"
        ],
        "childNoteIds": [
            "evnnmvHTCgIn"
        ],
        "parentBranchIds": [
            "evnnmvHTCgIn"
        ],
        "childBranchIds": [
            "evnnmvHTCgIn"
        ],
        "dateCreated": "2021-12-31 20:18:11.930+0100",
        "dateModified": "2021-12-31 20:18:11.930+0100",
        "utcDateCreated": "2021-12-31 19:18:11.930Z",
        "utcDateModified": "2021-12-31 19:18:11.930Z"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Get the day note starting the week

`GET /calendar/week-first-day/{date}` · `getWeekFirstDayNote`

Returns the day note for the first day of the week containing the given date, honouring the configured first day of week. The note is created if it doesn't exist. This returns a day note, not a week note, so unlike /calendar/weeks/{week} it does not require the enableWeekNote label on the calendar root.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `date`  <br>_required_ | `string (date)`  <br>Any date within the week, in the format YYYY-MM-DD. |

**Responses**

=== "200: day note starting the week"

    *   `application/json; charset=utf-8`: [`Note`](#schema-Note)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `noteId` | [`EntityId`](#schema-EntityId) |
    | `title` | `string`  <br>Title of the note. Returned as "\[protected\]" for protected notes, even while the protected session is open. |
    | `type` | `string`  <br>One of `text`, `code`, `render`, `file`, `image`, `search`, `relationMap`, `book`, `noteMap`, `mermaid`, `webView`, `shortcut`, `doc`, `contentWidget`, `launcher`. |
    | `mime` | `string` |
    | `isProtected` | `boolean` |
    | `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
    | `attributes` | [`AttributeList`](#schema-AttributeList) |
    | `parentNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `childNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `parentBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `childBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `dateCreated` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `dateModified` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `utcDateCreated` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime)  <br>Writable through PATCH, e.g. to restore a migrated note's date after its content was rewritten. The local dateModified is derived from it. |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "noteId": "evnnmvHTCgIn",
        "title": "string",
        "type": "text",
        "mime": "string",
        "isProtected": true,
        "blobId": "string",
        "attributes": [
            {
                "attributeId": "evnnmvHTCgIn",
                "noteId": "evnnmvHTCgIn",
                "type": "label",
                "name": "shareCss",
                "value": "string",
                "position": 0,
                "isInheritable": true,
                "utcDateModified": "2021-12-31 19:18:11.930Z"
            }
        ],
        "parentNoteIds": [
            "evnnmvHTCgIn"
        ],
        "childNoteIds": [
            "evnnmvHTCgIn"
        ],
        "parentBranchIds": [
            "evnnmvHTCgIn"
        ],
        "childBranchIds": [
            "evnnmvHTCgIn"
        ],
        "dateCreated": "2021-12-31 20:18:11.930+0100",
        "dateModified": "2021-12-31 20:18:11.930+0100",
        "utcDateCreated": "2021-12-31 19:18:11.930Z",
        "utcDateModified": "2021-12-31 19:18:11.930Z"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Get a week note

`GET /calendar/weeks/{week}` · `getWeekNote`

Returns a week note for a given week (format YYYY-Www, e.g., 2025-W01). The note is created if it doesn't exist. Weeks are numbered according to the user's first day of week and first week of year settings, so by default the numbers can differ from ISO 8601. A week that doesn't exist under these settings is rejected with the error code WEEK\_INVALID.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `week`  <br>_required_ | `string`  <br>The week identifier (YYYY-Www), numbered according to the user's week settings. Matches `[0-9]{4}-W[0-9]{2}`. |

**Responses**

=== "200: week note"

    *   `application/json; charset=utf-8`: [`Note`](#schema-Note)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `noteId` | [`EntityId`](#schema-EntityId) |
    | `title` | `string`  <br>Title of the note. Returned as "\[protected\]" for protected notes, even while the protected session is open. |
    | `type` | `string`  <br>One of `text`, `code`, `render`, `file`, `image`, `search`, `relationMap`, `book`, `noteMap`, `mermaid`, `webView`, `shortcut`, `doc`, `contentWidget`, `launcher`. |
    | `mime` | `string` |
    | `isProtected` | `boolean` |
    | `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
    | `attributes` | [`AttributeList`](#schema-AttributeList) |
    | `parentNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `childNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `parentBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `childBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `dateCreated` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `dateModified` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `utcDateCreated` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime)  <br>Writable through PATCH, e.g. to restore a migrated note's date after its content was rewritten. The local dateModified is derived from it. |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "noteId": "evnnmvHTCgIn",
        "title": "string",
        "type": "text",
        "mime": "string",
        "isProtected": true,
        "blobId": "string",
        "attributes": [
            {
                "attributeId": "evnnmvHTCgIn",
                "noteId": "evnnmvHTCgIn",
                "type": "label",
                "name": "shareCss",
                "value": "string",
                "position": 0,
                "isInheritable": true,
                "utcDateModified": "2021-12-31 19:18:11.930Z"
            }
        ],
        "parentNoteIds": [
            "evnnmvHTCgIn"
        ],
        "childNoteIds": [
            "evnnmvHTCgIn"
        ],
        "parentBranchIds": [
            "evnnmvHTCgIn"
        ],
        "childBranchIds": [
            "evnnmvHTCgIn"
        ],
        "dateCreated": "2021-12-31 20:18:11.930+0100",
        "dateModified": "2021-12-31 20:18:11.930+0100",
        "utcDateCreated": "2021-12-31 19:18:11.930Z",
        "utcDateModified": "2021-12-31 19:18:11.930Z"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Get a month note

`GET /calendar/months/{month}` · `getMonthNote`

Returns a month note for a given month (format YYYY-MM, e.g., 2022-02). The note is created if it doesn't exist.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `month`  <br>_required_ | `string`  <br>Matches `[0-9]{4}-[0-9]{2}`. |

**Responses**

=== "200: month note"

    *   `application/json; charset=utf-8`: [`Note`](#schema-Note)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `noteId` | [`EntityId`](#schema-EntityId) |
    | `title` | `string`  <br>Title of the note. Returned as "\[protected\]" for protected notes, even while the protected session is open. |
    | `type` | `string`  <br>One of `text`, `code`, `render`, `file`, `image`, `search`, `relationMap`, `book`, `noteMap`, `mermaid`, `webView`, `shortcut`, `doc`, `contentWidget`, `launcher`. |
    | `mime` | `string` |
    | `isProtected` | `boolean` |
    | `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
    | `attributes` | [`AttributeList`](#schema-AttributeList) |
    | `parentNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `childNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `parentBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `childBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `dateCreated` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `dateModified` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `utcDateCreated` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime)  <br>Writable through PATCH, e.g. to restore a migrated note's date after its content was rewritten. The local dateModified is derived from it. |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "noteId": "evnnmvHTCgIn",
        "title": "string",
        "type": "text",
        "mime": "string",
        "isProtected": true,
        "blobId": "string",
        "attributes": [
            {
                "attributeId": "evnnmvHTCgIn",
                "noteId": "evnnmvHTCgIn",
                "type": "label",
                "name": "shareCss",
                "value": "string",
                "position": 0,
                "isInheritable": true,
                "utcDateModified": "2021-12-31 19:18:11.930Z"
            }
        ],
        "parentNoteIds": [
            "evnnmvHTCgIn"
        ],
        "childNoteIds": [
            "evnnmvHTCgIn"
        ],
        "parentBranchIds": [
            "evnnmvHTCgIn"
        ],
        "childBranchIds": [
            "evnnmvHTCgIn"
        ],
        "dateCreated": "2021-12-31 20:18:11.930+0100",
        "dateModified": "2021-12-31 20:18:11.930+0100",
        "utcDateCreated": "2021-12-31 19:18:11.930Z",
        "utcDateModified": "2021-12-31 19:18:11.930Z"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Get a year note

`GET /calendar/years/{year}` · `getYearNote`

Returns a year note for a given year (format YYYY, e.g., 2022). The note is created if it doesn't exist.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `year`  <br>_required_ | `string`  <br>Matches `^[0-9]{4}$`. |

**Responses**

=== "200: year note"

    *   `application/json; charset=utf-8`: [`Note`](#schema-Note)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `noteId` | [`EntityId`](#schema-EntityId) |
    | `title` | `string`  <br>Title of the note. Returned as "\[protected\]" for protected notes, even while the protected session is open. |
    | `type` | `string`  <br>One of `text`, `code`, `render`, `file`, `image`, `search`, `relationMap`, `book`, `noteMap`, `mermaid`, `webView`, `shortcut`, `doc`, `contentWidget`, `launcher`. |
    | `mime` | `string` |
    | `isProtected` | `boolean` |
    | `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
    | `attributes` | [`AttributeList`](#schema-AttributeList) |
    | `parentNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `childNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `parentBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `childBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
    | `dateCreated` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `dateModified` | [`LocalDateTime`](#schema-LocalDateTime) |
    | `utcDateCreated` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime)  <br>Writable through PATCH, e.g. to restore a migrated note's date after its content was rewritten. The local dateModified is derived from it. |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "noteId": "evnnmvHTCgIn",
        "title": "string",
        "type": "text",
        "mime": "string",
        "isProtected": true,
        "blobId": "string",
        "attributes": [
            {
                "attributeId": "evnnmvHTCgIn",
                "noteId": "evnnmvHTCgIn",
                "type": "label",
                "name": "shareCss",
                "value": "string",
                "position": 0,
                "isInheritable": true,
                "utcDateModified": "2021-12-31 19:18:11.930Z"
            }
        ],
        "parentNoteIds": [
            "evnnmvHTCgIn"
        ],
        "childNoteIds": [
            "evnnmvHTCgIn"
        ],
        "parentBranchIds": [
            "evnnmvHTCgIn"
        ],
        "childBranchIds": [
            "evnnmvHTCgIn"
        ],
        "dateCreated": "2021-12-31 20:18:11.930+0100",
        "dateModified": "2021-12-31 20:18:11.930+0100",
        "utcDateCreated": "2021-12-31 19:18:11.930Z",
        "utcDateModified": "2021-12-31 19:18:11.930Z"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

## <span class="tn-icon bx bx-bell"></span> Notifications

Notifications, the answers to reminders, and transient notifications that show the progress of an operation.

### List notifications

`GET /notifications` · `getNotifications`

Returns the notifications, newest first. `tag`, `category` and `state` select from them: a notification must match each one that is given.

Every answer has a `version`, which names its content: two answers with the same notifications in the same states have the same version. A request that sends that `version` is answered with 204 while the list has not changed. With `wait`, such a request is held until the list changes, for that many seconds at most: a long poll.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Query parameters**

| Name | Description |
| --- | --- |
| `tag` | [`NotificationId`](#schema-NotificationId)  <br>select the notifications with this tag |
| `category` | [`NotificationCategory`](#schema-NotificationCategory)  <br>select the notifications of this category |
| `state` | [`NotificationState`](#schema-NotificationState)  <br>select the notifications in this state |
| `version` | `string`  <br>the `version` of an earlier answer. While the list has that version, the answer is 204. An empty value counts as none. |
| `wait` | `integer`  <br>with `version`, the seconds to wait for another version before answering 204. Keep it below the timeout of a reverse proxy in front of Trilium. |

**Responses**

=== "200: the selected notifications"

    *   `application/json; charset=utf-8`: [`NotificationList`](#schema-NotificationList)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `notifications`  <br>_required_ | array of [`Notification`](#schema-Notification) |
    | `version`  <br>_required_ | `string`  <br>Names the content of this answer. Two answers with the same notifications in the same states have the same version. Send it as the `version` parameter to wait for a change. |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "notifications": [
            {
                "id": "backup",
                "raisedAt": "2021-12-31 19:18:11.930Z",
                "updatedAt": "2021-12-31 19:18:11.930Z",
                "state": "pending",
                "type": "standard",
                "category": "general",
                "attentionLevel": "low",
                "producer": "etapi:evnnmvHTCgIn",
                "tag": "backup",
                "noteId": "evnnmvHTCgIn",
                "title": "string",
                "description": "string",
                "icon": "string",
                "link": "string",
                "progress": 0,
                "progressLabel": "string",
                "actions": [
                    {
                        "id": "backup",
                        "caption": "string",
                        "icon": "bx bx-check"
                    }
                ],
                "handler": "backup",
                "sensitive": true
            }
        ],
        "version": "4Zb1yNqJf0TtQk2mXw8s"
    }
    ```

    </div>
    </div>

=== "204: the list still has the given version"

    No content.

=== "400: a parameter is not known or has a wrong value (`PROPERTY_NOT_ALLOWED`, `PROPERTY_VALIDATION_ERROR`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "429: the token, or the server, has as many waiting requests as it takes (`NOTIFICATION_WAIT_LIMIT`)"

    **Response headers**

    | Name | Description |
    | --- | --- |
    | `Retry-After` | `integer`  <br>an estimate of the seconds until a place can be free. Another client can take it first. |

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Raise a notification

`POST /notifications` · `createNotification`

Raises a notification, which syncs to every device. Its card names the token that raised it. A request with an `id` that is stored already, and without `raisedAt`, replaces that notification with a new, unread one.

A request with an `id` and a `raisedAt` can be sent again after its answer was lost: while that notification is stored, the answer is 200 with it, nothing is stored and no budget is counted.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Request body** (required)

*   `application/json`: [`CreateNotification`](#schema-CreateNotification)

<div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
<div class="trilium-multicolumn-column">

| Property | Description |
| --- | --- |
| `id` | [`NotificationId`](#schema-NotificationId)  <br>Your own id for the notification, to read, change or dismiss it later, other than `.` and `..`. Without it, an id is generated. |
| `title` | `string`  <br>One line of plain text. Without it, the title of the note of noteId shows. |
| `description` | `string`  <br>Plain text, which can have line breaks. |
| `icon` | `string`  <br>An icon class. By default, the icon of the note of noteId or link, or the icon of the category when there is no note. |
| `noteId` | [`EntityId`](#schema-EntityId)  <br>The note that the notification is about. A click opens it. The note must exist. |
| `link` | `string`  <br>A place inside a note, as an internal link. Use it instead of noteId. The note must exist. |
| `tag` | [`NotificationId`](#schema-NotificationId)  <br>A name shared by a group of notifications. |
| `category` | [`NotificationCategory`](#schema-NotificationCategory)  <br>Defaults to general. A notification of a category that the user turned off is not stored. One of `general`, `reminder`, `security`. |
| `type` | `string`  <br>A persistent notification stays until its handler or a request dismisses it by its id. One of `standard`, `persistent`. |
| `attentionLevel` | `string`  <br>low only counts on the bell; medium adds a toast and a sound; high adds a toast that stays, and the enabled notification channels forward it. They also forward a persistent notification of the category reminder at any level. One of `low`, `medium`, `high`. |
| `progress` | `number`  <br>From 0 to 1. A negative value shows a moving bar. |
| `progressLabel` | `string` |
| `actions` | array of [`NotificationAction`](#schema-NotificationAction) |
| `handler` | [`NotificationId`](#schema-NotificationId)  <br>The name of the handler of the actions, which a frontend script registers. |
| `raisedAt` | [`UtcDateTime`](#schema-UtcDateTime)  <br>When the event happened, at most an hour ahead. With it, a second request with the same id stores nothing new, also after the notification was dismissed, so the request can be sent again. |

</div>
<div class="trilium-multicolumn-column">

```json
{
    "id": "backup",
    "title": "string",
    "description": "string",
    "icon": "bx bx-calendar",
    "noteId": "evnnmvHTCgIn",
    "link": "#root/evnnmvHTCgIn?block=xyz",
    "tag": "backup",
    "category": "general",
    "type": "standard",
    "attentionLevel": "medium",
    "progress": 0,
    "progressLabel": "string",
    "actions": [
        {
            "id": "backup",
            "caption": "string",
            "icon": "bx bx-check"
        }
    ],
    "handler": "backup",
    "raisedAt": "2021-12-31 19:18:11.930Z"
}
```

</div>
</div>

**Responses**

=== "200: a notification with the given id and raisedAt is stored already; it is returned, and nothing is written"

    *   `application/json; charset=utf-8`: [`Notification`](#schema-Notification)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `id` | [`NotificationId`](#schema-NotificationId) |
    | `raisedAt` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `updatedAt` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `state` | [`NotificationState`](#schema-NotificationState)  <br>A PATCH can set seen or read. A state never goes back. One of `pending`, `seen`, `read`. |
    | `type` | `string`  <br>One of `standard`, `persistent`. |
    | `category` | [`NotificationCategory`](#schema-NotificationCategory)  <br>One of `general`, `reminder`, `security`. |
    | `attentionLevel` | `string`  <br>One of `low`, `medium`, `high`. |
    | `producer` | `string`  <br>What raised the notification: `etapi:<tokenId>`, `script:<noteId>`, `client` for a frontend script, or `trilium:<area>` for Trilium itself. |
    | `tag` | [`NotificationId`](#schema-NotificationId) |
    | `noteId` | [`EntityId`](#schema-EntityId) |
    | `title` | `string` |
    | `description` | `string` |
    | `icon` | `string` |
    | `link` | `string` |
    | `progress` | `number` |
    | `progressLabel` | `string` |
    | `actions` | array of [`NotificationAction`](#schema-NotificationAction) |
    | `handler` | [`NotificationId`](#schema-NotificationId) |
    | `sensitive` | `boolean`  <br>true for a notification whose text is private. |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "id": "backup",
        "raisedAt": "2021-12-31 19:18:11.930Z",
        "updatedAt": "2021-12-31 19:18:11.930Z",
        "state": "pending",
        "type": "standard",
        "category": "general",
        "attentionLevel": "low",
        "producer": "etapi:evnnmvHTCgIn",
        "tag": "backup",
        "noteId": "evnnmvHTCgIn",
        "title": "string",
        "description": "string",
        "icon": "string",
        "link": "string",
        "progress": 0,
        "progressLabel": "string",
        "actions": [
            {
                "id": "backup",
                "caption": "string",
                "icon": "bx bx-check"
            }
        ],
        "handler": "backup",
        "sensitive": true
    }
    ```

    </div>
    </div>

=== "201: notification raised"

    *   `application/json; charset=utf-8`: [`Notification`](#schema-Notification)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `id` | [`NotificationId`](#schema-NotificationId) |
    | `raisedAt` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `updatedAt` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `state` | [`NotificationState`](#schema-NotificationState)  <br>A PATCH can set seen or read. A state never goes back. One of `pending`, `seen`, `read`. |
    | `type` | `string`  <br>One of `standard`, `persistent`. |
    | `category` | [`NotificationCategory`](#schema-NotificationCategory)  <br>One of `general`, `reminder`, `security`. |
    | `attentionLevel` | `string`  <br>One of `low`, `medium`, `high`. |
    | `producer` | `string`  <br>What raised the notification: `etapi:<tokenId>`, `script:<noteId>`, `client` for a frontend script, or `trilium:<area>` for Trilium itself. |
    | `tag` | [`NotificationId`](#schema-NotificationId) |
    | `noteId` | [`EntityId`](#schema-EntityId) |
    | `title` | `string` |
    | `description` | `string` |
    | `icon` | `string` |
    | `link` | `string` |
    | `progress` | `number` |
    | `progressLabel` | `string` |
    | `actions` | array of [`NotificationAction`](#schema-NotificationAction) |
    | `handler` | [`NotificationId`](#schema-NotificationId) |
    | `sensitive` | `boolean`  <br>true for a notification whose text is private. |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "id": "backup",
        "raisedAt": "2021-12-31 19:18:11.930Z",
        "updatedAt": "2021-12-31 19:18:11.930Z",
        "state": "pending",
        "type": "standard",
        "category": "general",
        "attentionLevel": "low",
        "producer": "etapi:evnnmvHTCgIn",
        "tag": "backup",
        "noteId": "evnnmvHTCgIn",
        "title": "string",
        "description": "string",
        "icon": "string",
        "link": "string",
        "progress": 0,
        "progressLabel": "string",
        "actions": [
            {
                "id": "backup",
                "caption": "string",
                "icon": "bx bx-check"
            }
        ],
        "handler": "backup",
        "sensitive": true
    }
    ```

    </div>
    </div>

=== "400: a property is not known or has a wrong value (`PROPERTY_NOT_ALLOWED`, `PROPERTY_VALIDATION_ERROR`); the notification has no title, noteId or link (`NOTIFICATION_INVALID_INPUT`); its id, tag or handler starts with `trilium:` (`NOTIFICATION_RESERVED_NAME`); its raisedAt is more than an hour ahead (`NOTIFICATION_RAISED_AHEAD`); or it is over 8 KiB (`NOTIFICATION_TOO_LARGE`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "409: nothing was stored: the notification, or a later one with its id, was dismissed (`NOTIFICATION_DISMISSED`); a later one with its id is stored (`NOTIFICATION_SUPERSEDED`); its category is turned off (`NOTIFICATION_CATEGORY_OFF`); the instance stores as many notifications as it takes (`NOTIFICATION_FULL`); or the database of the server is read-only (`NOTIFICATION_READ_ONLY`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "429: the token raised or changed 30 notifications in a minute (`NOTIFICATION_BUDGET`) or 500 in a day (`NOTIFICATION_DAILY_BUDGET`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Clear notifications

`DELETE /notifications` · `deleteNotifications`

Dismisses the selected notifications, on every device. Persistent notifications stay, as with _Clear all_ in the application: dismiss one of them by its id. The notifications of Trilium itself stay too. The request selects with `tag`, `category` and `state`, as the list does, or names every notification with `all=true`.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Query parameters**

| Name | Description |
| --- | --- |
| `tag` | [`NotificationId`](#schema-NotificationId)  <br>select the notifications with this tag |
| `category` | [`NotificationCategory`](#schema-NotificationCategory)  <br>select the notifications of this category |
| `state` | [`NotificationState`](#schema-NotificationState)  <br>select the notifications in this state |
| `all` | `boolean`  <br>select every notification. A request that marks or clears notifications needs it, or one of tag, category and state. |

**Responses**

=== "200: notifications cleared"

    *   `application/json; charset=utf-8`: `object`

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `dismissed` | `integer`  <br>the number of dismissed notifications |
    | `kept` | `integer`  <br>the number of selected notifications that stay, which are the persistent ones and those of Trilium itself |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "dismissed": 12,
        "kept": 1
    }
    ```

    </div>
    </div>

=== "400: the request selects nothing and has no `all=true` (`NOTIFICATION_SELECTION_REQUIRED`), or a parameter is not known or has a wrong value (`PROPERTY_NOT_ALLOWED`, `PROPERTY_VALIDATION_ERROR`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "409: the database of the server is read-only (`NOTIFICATION_READ_ONLY`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Mark notifications

`PATCH /notifications` · `patchNotifications`

Marks every selected notification as seen or as read. The request selects with `tag`, `category` and `state`, as the list does, or names every notification with `all=true`. The notifications of Trilium itself are left as they are.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Query parameters**

| Name | Description |
| --- | --- |
| `tag` | [`NotificationId`](#schema-NotificationId)  <br>select the notifications with this tag |
| `category` | [`NotificationCategory`](#schema-NotificationCategory)  <br>select the notifications of this category |
| `state` | [`NotificationState`](#schema-NotificationState)  <br>select the notifications in this state |
| `all` | `boolean`  <br>select every notification. A request that marks or clears notifications needs it, or one of tag, category and state. |

**Request body** (required)

*   `application/json`: `object`

<div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
<div class="trilium-multicolumn-column">

| Property | Description |
| --- | --- |
| `state`  <br>_required_ | `string`  <br>One of `seen`, `read`. |

</div>
<div class="trilium-multicolumn-column">

```json
{
    "state": "seen"
}
```

</div>
</div>

**Responses**

=== "200: notifications marked"

    *   `application/json; charset=utf-8`: `object`

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `marked` | `integer`  <br>the number of selected notifications, those that were marked already included |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "marked": 3
    }
    ```

    </div>
    </div>

=== "400: the request selects nothing and has no `all=true` (`NOTIFICATION_SELECTION_REQUIRED`), or a parameter or a property is not known or has a wrong value (`PROPERTY_NOT_ALLOWED`, `PROPERTY_VALIDATION_ERROR`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "409: the database of the server is read-only (`NOTIFICATION_READ_ONLY`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Get a notification

`GET /notifications/{id}` · `getNotificationById`

Returns the notification with the given id

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `id`  <br>_required_ | [`NotificationId`](#schema-NotificationId)  <br>the id of the notification. No notification has the id `.` or `..`, which a client would resolve as steps of the path. |

**Responses**

=== "200: notification response"

    *   `application/json; charset=utf-8`: [`Notification`](#schema-Notification)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `id` | [`NotificationId`](#schema-NotificationId) |
    | `raisedAt` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `updatedAt` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `state` | [`NotificationState`](#schema-NotificationState)  <br>A PATCH can set seen or read. A state never goes back. One of `pending`, `seen`, `read`. |
    | `type` | `string`  <br>One of `standard`, `persistent`. |
    | `category` | [`NotificationCategory`](#schema-NotificationCategory)  <br>One of `general`, `reminder`, `security`. |
    | `attentionLevel` | `string`  <br>One of `low`, `medium`, `high`. |
    | `producer` | `string`  <br>What raised the notification: `etapi:<tokenId>`, `script:<noteId>`, `client` for a frontend script, or `trilium:<area>` for Trilium itself. |
    | `tag` | [`NotificationId`](#schema-NotificationId) |
    | `noteId` | [`EntityId`](#schema-EntityId) |
    | `title` | `string` |
    | `description` | `string` |
    | `icon` | `string` |
    | `link` | `string` |
    | `progress` | `number` |
    | `progressLabel` | `string` |
    | `actions` | array of [`NotificationAction`](#schema-NotificationAction) |
    | `handler` | [`NotificationId`](#schema-NotificationId) |
    | `sensitive` | `boolean`  <br>true for a notification whose text is private. |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "id": "backup",
        "raisedAt": "2021-12-31 19:18:11.930Z",
        "updatedAt": "2021-12-31 19:18:11.930Z",
        "state": "pending",
        "type": "standard",
        "category": "general",
        "attentionLevel": "low",
        "producer": "etapi:evnnmvHTCgIn",
        "tag": "backup",
        "noteId": "evnnmvHTCgIn",
        "title": "string",
        "description": "string",
        "icon": "string",
        "link": "string",
        "progress": 0,
        "progressLabel": "string",
        "actions": [
            {
                "id": "backup",
                "caption": "string",
                "icon": "bx bx-check"
            }
        ],
        "handler": "backup",
        "sensitive": true
    }
    ```

    </div>
    </div>

=== "404: no notification has the given id (`NOTIFICATION_NOT_FOUND`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Dismiss a notification

`DELETE /notifications/{id}` · `deleteNotificationById`

Dismisses the notification with the given id, on every device. A persistent notification is dismissed too. A notification of Trilium itself is not. A reminder is answered with `/notifications/{id}/snooze` and `/notifications/{id}/dismiss`.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `id`  <br>_required_ | [`NotificationId`](#schema-NotificationId)  <br>the id of the notification. No notification has the id `.` or `..`, which a client would resolve as steps of the path. |

**Responses**

=== "204: notification dismissed, or no notification had the given id"

    No content.

=== "400: the id starts with `trilium:` (`NOTIFICATION_RESERVED_NAME`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "409: the database of the server is read-only (`NOTIFICATION_READ_ONLY`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Update a notification

`PATCH /notifications/{id}` · `patchNotificationById`

Changes the text, the icon, the progress and the buttons of a notification, marks it as seen or read, or both. A change of the text shows no new toast and keeps the state. Every other field needs a new raise.

The text can be changed only by the token that raised the notification. A notification of Trilium itself, whose id starts with `trilium:`, can be read and cannot be changed, marked or dismissed. A reminder is answered with `/notifications/{id}/snooze` and `/notifications/{id}/dismiss`.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `id`  <br>_required_ | [`NotificationId`](#schema-NotificationId)  <br>the id of the notification. No notification has the id `.` or `..`, which a client would resolve as steps of the path. |

**Request body** (required)

*   `application/json`: [`PatchNotification`](#schema-PatchNotification)

<div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
<div class="trilium-multicolumn-column">

| Property | Description |
| --- | --- |
| `title` | `string`  <br>An empty text clears the title. |
| `description` | `string`  <br>An empty text clears the description. |
| `icon` | `string` |
| `progress` | `number` |
| `progressLabel` | `string` |
| `actions` | array of [`NotificationAction`](#schema-NotificationAction) |
| `state` | `string`  <br>One of `seen`, `read`. |

</div>
<div class="trilium-multicolumn-column">

```json
{
    "title": "string",
    "description": "string",
    "icon": "string",
    "progress": 0,
    "progressLabel": "string",
    "actions": [
        {
            "id": "backup",
            "caption": "string",
            "icon": "bx bx-check"
        }
    ],
    "state": "seen"
}
```

</div>
</div>

**Responses**

=== "200: notification updated"

    *   `application/json; charset=utf-8`: [`Notification`](#schema-Notification)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `id` | [`NotificationId`](#schema-NotificationId) |
    | `raisedAt` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `updatedAt` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `state` | [`NotificationState`](#schema-NotificationState)  <br>A PATCH can set seen or read. A state never goes back. One of `pending`, `seen`, `read`. |
    | `type` | `string`  <br>One of `standard`, `persistent`. |
    | `category` | [`NotificationCategory`](#schema-NotificationCategory)  <br>One of `general`, `reminder`, `security`. |
    | `attentionLevel` | `string`  <br>One of `low`, `medium`, `high`. |
    | `producer` | `string`  <br>What raised the notification: `etapi:<tokenId>`, `script:<noteId>`, `client` for a frontend script, or `trilium:<area>` for Trilium itself. |
    | `tag` | [`NotificationId`](#schema-NotificationId) |
    | `noteId` | [`EntityId`](#schema-EntityId) |
    | `title` | `string` |
    | `description` | `string` |
    | `icon` | `string` |
    | `link` | `string` |
    | `progress` | `number` |
    | `progressLabel` | `string` |
    | `actions` | array of [`NotificationAction`](#schema-NotificationAction) |
    | `handler` | [`NotificationId`](#schema-NotificationId) |
    | `sensitive` | `boolean`  <br>true for a notification whose text is private. |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "id": "backup",
        "raisedAt": "2021-12-31 19:18:11.930Z",
        "updatedAt": "2021-12-31 19:18:11.930Z",
        "state": "pending",
        "type": "standard",
        "category": "general",
        "attentionLevel": "low",
        "producer": "etapi:evnnmvHTCgIn",
        "tag": "backup",
        "noteId": "evnnmvHTCgIn",
        "title": "string",
        "description": "string",
        "icon": "string",
        "link": "string",
        "progress": 0,
        "progressLabel": "string",
        "actions": [
            {
                "id": "backup",
                "caption": "string",
                "icon": "bx bx-check"
            }
        ],
        "handler": "backup",
        "sensitive": true
    }
    ```

    </div>
    </div>

=== "400: the id starts with `trilium:` (`NOTIFICATION_RESERVED_NAME`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "404: no notification has the given id (`NOTIFICATION_NOT_FOUND`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "409: the request changes the text of a notification that another producer raised (`NOTIFICATION_NOT_OWNER`), or the database of the server is read-only (`NOTIFICATION_READ_ONLY`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "429: the token raised or changed too many notifications (`NOTIFICATION_BUDGET`, `NOTIFICATION_DAILY_BUDGET`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Get the reminder of a notification

`GET /notifications/{id}/reminder` · `getNotificationReminder`

Returns what an answer to the notification of a reminder needs: whether it waits for an answer, the duration of a snooze without one, whether a dismissal takes a new date, and the start of the reminder.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `id`  <br>_required_ | [`NotificationId`](#schema-NotificationId)  <br>the id of the notification of a reminder, such as `trilium:reminders:Xb7qkK2mWcZ1aP0yT4sE` |

**Responses**

=== "200: the reminder of the notification"

    *   `application/json; charset=utf-8`: [`NotificationReminder`](#schema-NotificationReminder)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `id`  <br>_required_ | [`NotificationId`](#schema-NotificationId) |
    | `raisedAt`  <br>_required_ | [`UtcDateTime`](#schema-UtcDateTime) |
    | `noteId`  <br>_required_ | [`EntityId`](#schema-EntityId) |
    | `class`  <br>_required_ | `string \| null`  <br>`due` for a due date, `reminder` for another reminder, and null while the instance does not have the reminder, which changed or was removed. One of `reminder`, `due`, `null`. |
    | `occurrence`  <br>_required_ | `string`  <br>the occurrence of the notification, in the zone of the reminders. Matches `[0-9]{4}-[0-9]{2}-[0-9]{2}(T[0-9]{2}:[0-9]{2})?`. |
    | `isWaiting`  <br>_required_ | `boolean`  <br>whether a program can answer the notification, which an answer that the instance knows covers no longer; false also for a date that counts no more, since its task is done or canceled, or moved on to its next date, or since the reminder lost the date, for example through `#recurrenceException` |
    | `answer` | `string`  <br>how the occurrence was answered, as it counts now, for a notification that does not wait; the entry in the list can show another device's answer. One of `snoozed`, `dismissed`. |
    | `until` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `isHeld`  <br>_required_ | `boolean`  <br>whether the instance holds the notification back from toasts and channels |
    | `snooze`  <br>_required_ | `string`  <br>the duration of a snooze without one, in days and minutes |
    | `asksForReschedule`  <br>_required_ | `boolean`  <br>whether a dismissal takes a new start, which a reminder that repeats or a calendar entry whose dates other notes read does not; for a reminder that notifies about the start and about the end, only the notification that is scheduled last takes one |
    | `isEntryDate`  <br>_required_ | `boolean`  <br>whether the date is the one of a calendar entry or of a task, which a new start moves with all of its reminders |
    | `start` | `string`  <br>the start of the reminder, left out while the instance does not have the reminder. Matches `[0-9]{4}-[0-9]{2}-[0-9]{2}( [0-9]{2}:[0-9]{2})?`. |
    | `notifyBefore` | `string`  <br>whether the notification is about the start or the end of the event, left out while the instance does not have the reminder. One of `start`, `end`. |
    | `zone`  <br>_required_ | `string`  <br>the time zone of the reminders |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "id": "backup",
        "raisedAt": "2021-12-31 19:18:11.930Z",
        "noteId": "evnnmvHTCgIn",
        "class": "reminder",
        "occurrence": "2026-12-14T09:00",
        "isWaiting": true,
        "answer": "snoozed",
        "until": "2021-12-31 19:18:11.930Z",
        "isHeld": true,
        "snooze": "10m",
        "asksForReschedule": true,
        "isEntryDate": true,
        "start": "2026-12-14 09:00",
        "notifyBefore": "start",
        "zone": "Europe/Bucharest"
    }
    ```

    </div>
    </div>

=== "404: no notification of a reminder that the list shows has the given id, also after an answer that the list could not keep (`REMINDER_NOT_FOUND`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Snooze a reminder

`POST /notifications/{id}/snooze` · `snoozeNotificationReminder`

Snoozes the notification of a reminder, as its Snooze button does, on every device, and the notification comes back at `until`. The request names the notification that it answers by its `raisedAt`. The notification is replaced by a read entry where the list can keep one; while the category of reminders is turned off, it is removed instead. The answer counts either way, so a later 404 for the id says nothing about it.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `id`  <br>_required_ | [`NotificationId`](#schema-NotificationId)  <br>the id of the notification of a reminder |

**Request body** (required)

*   `application/json`: [`SnoozeReminder`](#schema-SnoozeReminder)

<div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
<div class="trilium-multicolumn-column">

| Property | Description |
| --- | --- |
| `raisedAt`  <br>_required_ | [`UtcDateTime`](#schema-UtcDateTime) |
| `duration` | `string`  <br>from 1m to 366d, in days, hours and minutes; without it, the snooze duration of the reminder, or 10 minutes |

</div>
<div class="trilium-multicolumn-column">

```json
{
    "raisedAt": "2021-12-31 19:18:11.930Z",
    "duration": "1h30m"
}
```

</div>
</div>

**Responses**

=== "200: reminder snoozed"

    *   `application/json; charset=utf-8`: [`ReminderAnswer`](#schema-ReminderAnswer)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `answer`  <br>_required_ | `string`  <br>One of `snoozed`, `dismissed`. |
    | `occurrence`  <br>_required_ | `string` |
    | `until` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `start` | `string`  <br>the new start, after a dismissal that moved the reminder |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "answer": "snoozed",
        "occurrence": "2026-12-14T09:00",
        "until": "2021-12-31 19:18:11.930Z",
        "start": "2027-06-30 09:00"
    }
    ```

    </div>
    </div>

=== "400: a property is not known or has a wrong value (`PROPERTY_NOT_ALLOWED`, `PROPERTY_VALIDATION_ERROR`), or the body is not a JSON object (`NOTIFICATION_INVALID_INPUT`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "404: no notification of a reminder that the list shows has the given id, also after an answer that the list could not keep (`REMINDER_NOT_FOUND`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "409: the notification with the given raisedAt no longer waits for an answer, also when an answer that the instance knows already covers it (`REMINDER_NOT_WAITING`), or the database of the server is read-only (`NOTIFICATION_READ_ONLY`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "429: programs answered 10 reminders in the last minute, or the reminders used their budget of the minute (`REMINDER_BUDGET`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Dismiss a reminder

`POST /notifications/{id}/dismiss` · `dismissNotificationReminder`

Dismisses the notification of a reminder, as its Dismiss button does, on every device. With `start`, the reminder also moves to that date, for a reminder that asks for a new date, does not repeat, and is no calendar entry or task whose dates other notes read; a date that the reminder cannot take is refused before anything is written, and the date that the reminder already has moves nothing. The request names the notification that it answers by its `raisedAt`. The notification is replaced by a read entry where the list can keep one; while the category of reminders is turned off, it is removed instead. The answer counts either way, so a later 404 for the id says nothing about it.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `id`  <br>_required_ | [`NotificationId`](#schema-NotificationId)  <br>the id of the notification of a reminder |

**Request body** (required)

*   `application/json`: [`DismissReminder`](#schema-DismissReminder)

<div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
<div class="trilium-multicolumn-column">

| Property | Description |
| --- | --- |
| `raisedAt`  <br>_required_ | [`UtcDateTime`](#schema-UtcDateTime) |
| `start` | `string`  <br>a new start, in the zone of the reminders, for a reminder that asks for one. Matches `[0-9]{4}-[0-9]{2}-[0-9]{2}( [0-9]{2}:[0-9]{2})?`. |

</div>
<div class="trilium-multicolumn-column">

```json
{
    "raisedAt": "2021-12-31 19:18:11.930Z",
    "start": "2027-06-30 09:00"
}
```

</div>
</div>

**Responses**

=== "200: reminder dismissed"

    *   `application/json; charset=utf-8`: [`ReminderAnswer`](#schema-ReminderAnswer)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `answer`  <br>_required_ | `string`  <br>One of `snoozed`, `dismissed`. |
    | `occurrence`  <br>_required_ | `string` |
    | `until` | [`UtcDateTime`](#schema-UtcDateTime) |
    | `start` | `string`  <br>the new start, after a dismissal that moved the reminder |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "answer": "snoozed",
        "occurrence": "2026-12-14T09:00",
        "until": "2021-12-31 19:18:11.930Z",
        "start": "2027-06-30 09:00"
    }
    ```

    </div>
    </div>

=== "400: a property is not known or has a wrong value (`PROPERTY_NOT_ALLOWED`, `PROPERTY_VALIDATION_ERROR`), the body is not a JSON object (`NOTIFICATION_INVALID_INPUT`), the new start has passed (`REMINDER_DATE_PASSED`), or the reminder cannot take the new start (`REMINDER_DATE_UNWRITABLE`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "404: no notification of a reminder that the list shows has the given id, also after an answer that the list could not keep (`REMINDER_NOT_FOUND`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "409: the notification with the given raisedAt no longer waits for an answer, also when an answer that the instance knows already covers it (`REMINDER_NOT_WAITING`); start was given for a reminder that asks for no new date, repeats, is a calendar entry whose dates other notes read, or is not on this instance, which includes a reminder changed a moment ago whose notification is not withdrawn yet (`REMINDER_NO_RESCHEDULE`); or the database of the server is read-only (`NOTIFICATION_READ_ONLY`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "429: programs answered 10 reminders in the last minute, or the reminders used their budget of the minute (`REMINDER_BUDGET`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Show a transient notification

`PUT /transient-notifications/{id}` · `putTransientNotification`

Shows a transient notification, or replaces the one with the given id. A transient notification shows the progress of an operation at the top of the list, without a toast. It is never stored, shows only in the windows of the instance that received the request, and ends a minute after its last `PUT`. Send it again every 20 to 30 seconds while the operation runs.

Only the token that showed a transient notification can replace or end it.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `id`  <br>_required_ | [`NotificationId`](#schema-NotificationId)  <br>an id of the caller's choice, other than `.` and `..` |

**Request body** (required)

*   `application/json`: [`TransientNotification`](#schema-TransientNotification)

<div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
<div class="trilium-multicolumn-column">

| Property | Description |
| --- | --- |
| `title` | `string`  <br>One line of plain text. Without it, the title of the note of noteId shows. |
| `description` | `string`  <br>Plain text, which can have line breaks. |
| `icon` | `string`  <br>An icon class. |
| `noteId` | [`EntityId`](#schema-EntityId)  <br>The note that the operation works on. A click opens it. The note must exist. |
| `progress` | `number`  <br>From 0 to 1. A negative value shows a moving bar. |
| `progressLabel` | `string` |
| `actions` | array of [`NotificationAction`](#schema-NotificationAction) |
| `handler` | [`NotificationId`](#schema-NotificationId)  <br>The name of the handler of the actions, which a frontend script registers. |

</div>
<div class="trilium-multicolumn-column">

```json
{
    "title": "string",
    "description": "string",
    "icon": "bx bx-import",
    "noteId": "evnnmvHTCgIn",
    "progress": 0,
    "progressLabel": "40 of 100",
    "actions": [
        {
            "id": "backup",
            "caption": "string",
            "icon": "bx bx-check"
        }
    ],
    "handler": "backup"
}
```

</div>
</div>

**Responses**

=== "204: transient notification shown"

    No content.

=== "400: a property is not known or has a wrong value (`PROPERTY_NOT_ALLOWED`, `PROPERTY_VALIDATION_ERROR`); the notification has no title or noteId, or the id is not valid (`NOTIFICATION_INVALID_INPUT`); its id or handler starts with `trilium:` (`NOTIFICATION_RESERVED_NAME`); or it is over 2 KiB (`NOTIFICATION_TOO_LARGE`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "409: another token, a script or Trilium itself shows a transient notification with the given id (`NOTIFICATION_NOT_OWNER`); or the token shows 10 transient notifications, or the instance shows as many as it takes (`NOTIFICATION_TRANSIENT_LIMIT`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### End a transient notification

`DELETE /transient-notifications/{id}` · `deleteTransientNotification`

Ends the transient notification with the given id, which the token showed.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `id`  <br>_required_ | [`NotificationId`](#schema-NotificationId)  <br>an id of the caller's choice, other than `.` and `..` |

**Responses**

=== "204: transient notification ended, or none had the given id"

    No content.

=== "409: another token, a script or Trilium itself shows the transient notification with the given id (`NOTIFICATION_NOT_OWNER`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

## <span class="tn-icon bx bx-alarm"></span> Reminders

The reminders of notes, found by the dates of their occurrences.

### Search reminders

`GET /reminders` · `searchReminders`

Returns the reminders that have an occurrence in a range of dates, each with the note that reminds and the occurrence that was found: the earliest one that is not dismissed, which can be one that is still going on. The due dates that notify are among them, with the class `due`. A program creates and removes a reminder by writing its `#reminder` or `#due` label through the attribute routes.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Query parameters**

| Name | Description |
| --- | --- |
| `range`  <br>_required_ | `string`  <br>a date (`2027-03-16`), a date and a time, a time, a month, a year or a relative date (`TODAY+6`), alone or two joined by an arrow (`TODAY -> TODAY+6`); `TODAY` and `NOW` follow the clock of the server |
| `class` | `string`  <br>only the reminders of one class: `due` for the due dates that notify, or `reminder` for the others; without it, both. One of `reminder`, `due`. |
| `includeDismissed` | `boolean`  <br>set to 'true' to include the occurrences that were dismissed |
| `includeAdvanceNotification` | `boolean`  <br>set to 'true' to also find a reminder at the calculated time of each of its notifications: the start minus the lead time of the notification about the start, and the end minus the lead time of the notification about the end |
| `startsAfter` | `string`  <br>only an occurrence that starts after this date or time counts, such as `NOW` for the next start of each reminder; a date counts until its end |
| `ancestorNoteId` | [`EntityId`](#schema-EntityId)  <br>search only in the subtree of this note. By default the whole tree is searched. |
| `ancestorDepth` | `string`  <br>how deep under the ancestor the notes can lie, such as `eq1` or `lt4` |
| `orderBy` | `string`  <br>a property of the note to order the reminders by, such as `title`; without it, the reminders are ordered by their occurrence |
| `orderDirection` | `string`  <br>order direction, ascending or descending. One of `asc`, `desc`. |
| `limit` | `integer`  <br>the largest number of reminders to return |

**Responses**

=== "200: the reminders, ordered by occurrence unless orderBy is given"

    *   `application/json; charset=utf-8`: [`ReminderSearchResponse`](#schema-ReminderSearchResponse)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `results`  <br>_required_ | array of [`Reminder`](#schema-Reminder) |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "results": [
            {
                "noteId": "evnnmvHTCgIn",
                "class": "due",
                "definition": "reminder:aBcDeFgHiJkL@2027-03-16 14:30 notifyBeforeStart=30m | Dentist",
                "notifyBefore": "start",
                "startDate": "2027-03-16",
                "startTime": "14:30",
                "endDate": "string",
                "endTime": "string",
                "recurrence": "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR",
                "description": "string",
                "notifyBeforeStartMinutes": 30,
                "notifyBeforeEndMinutes": 10,
                "priority": "low",
                "snoozeMinutes": 0,
                "askForReschedule": true,
                "trackOngoingProgress": true,
                "isSuppressed": true,
                "occurrence": {
                    "date": "2027-03-16",
                    "time": "14:30",
                    "notifyDate": "2027-03-16",
                    "notifyTime": "14:00",
                    "isDismissed": true
                }
            }
        ]
    }
    ```

    </div>
    </div>

=== "400: no range (`REMINDER_RANGE_MANDATORY`), a range or a `startsAfter` that cannot be read, or a range that ends before it starts (`REMINDER_RANGE_INVALID`), or another parameter with a wrong value (`SEARCH_PARAM_VALIDATION_ERROR`)"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

## <span class="tn-icon bx bx-key"></span> Tokens

Obtaining and revoking ETAPI tokens with the password.

### Log in

`POST /auth/login` · `login`

get an ETAPI token based on password for further use with ETAPI. Too many requests from one IP address within a short time, such as failed logins, block that address for a while.

**Authorization**: none

**Request body** (required)

*   `application/json`: `object`

<div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
<div class="trilium-multicolumn-column">

| Property | Description |
| --- | --- |
| `password` | `string`  <br>user's password used to e.g. login to Trilium server and/or protect notes |
| `totpToken` | `string`  <br>the current TOTP code, or one of the recovery codes; required when multi-factor authentication with TOTP is enabled. Each code is accepted once. |
| `tokenName` | `string`  <br>name of the created token, shown in the list of ETAPI tokens |

</div>
<div class="trilium-multicolumn-column">

```json
{
    "password": "string",
    "totpToken": "string",
    "tokenName": "string"
}
```

</div>
</div>

**Responses**

=== "201: auth token"

    *   `application/json; charset=utf-8`: `object`

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `authToken` | `string` |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "authToken": "Bc4bFn0Ffiok_4NpbVCDnFz7B2WU+pdhW8B5Ne3DiR5wXrEyqdjgRIsk="
    }
    ```

    </div>
    </div>

=== "401: wrong credentials: `WRONG_PASSWORD`, `TOTP_REQUIRED` (TOTP is enabled and no `totpToken` was sent) or `WRONG_TOTP`"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "429: too many requests"

    No content.

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Log out

`POST /auth/logout` · `logout`

logout (delete/deactivate) an ETAPI token

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Responses**

=== "204: logout successful"

    No content.

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

## <span class="tn-icon bx bx-server"></span> Application

Information about the instance, backups and metrics.

### Get application info

`GET /app-info` · `getAppInfo`

returns information about the running Trilium instance

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Responses**

=== "200: app info"

    *   `application/json; charset=utf-8`: [`AppInfo`](#schema-AppInfo)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `appVersion` | `string`  <br>Trilium version |
    | `dbVersion` | `integer (int32)`  <br>DB version |
    | `syncVersion` | `integer (int32)`  <br>Sync protocol version |
    | `buildDate` | `string (date-time)`  <br>build date |
    | `buildRevision` | `string`  <br>git build revision |
    | `dataDirectory` | `string`  <br>data directory where Trilium stores files |
    | `clipperProtocolVersion` | `string`  <br>version of the supported Trilium Web Clipper protocol |
    | `utcDateTime` | `string`  <br>current UTC date time |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "appVersion": "0.50.2",
        "dbVersion": 194,
        "syncVersion": 25,
        "buildDate": "2022-02-09T22:52:36+01:00",
        "buildRevision": "23daaa2387a0655685377f0a541d154aeec2aae8",
        "dataDirectory": "/home/user/data",
        "clipperProtocolVersion": 1.1,
        "utcDateTime": "2022-03-07T21:54:25.277Z"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Create a backup

`PUT /backup/{backupName}` · `createBackup`

Create a database backup under a given name

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Path parameters**

| Name | Description |
| --- | --- |
| `backupName`  <br>_required_ | [`StringId`](#schema-StringId)  <br>If the backupName is e.g. "now", then the backup will be written to "backup-now.db" file |

**Responses**

=== "204: backup has been created"

    No content.

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Install a plugin

`POST /plugins` · `installPlugin`

Installs a plugin package (a `.triliumplugin` file), replacing an installed plugin of the same ID. Plugins are experimental, and the instance refuses the package unless `[Security] pluginsEnabled` is set in its `config.ini`.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Query parameters**

| Name | Description |
| --- | --- |
| `reload` | `string`  <br>If "true", every connected client reloads once the plugin is installed. Meant for plugin development. One of `true`, `false`. |

**Request body** (required)

*   `application/octet-stream`: `string (binary)`

**Responses**

=== "200: the manifest of the installed plugin"

    *   `application/json; charset=utf-8`: `object`

    ```json
    {}
    ```

=== "403: plugins are disabled on this instance"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

### Get instance metrics

`GET /metrics` · `getMetrics`

Returns instance and database metrics for monitoring: note, attachment, revision, branch, attribute and blob counts, note and attachment type breakdowns, version information and database size. Counts only — no note titles, content or attributes.

The same data is served by GET /api/metrics to the web session.

**Authorization**: `EtapiTokenAuth` or `EtapiBasicAuth`

**Query parameters**

| Name | Description |
| --- | --- |
| `format` | `string`  <br>Response format. Defaults to Prometheus text. One of `prometheus`, `json`. |

**Responses**

=== "200: instance metrics"

    === "`text/plain`: `string`"

        ```plaintext
        # HELP trilium_info Trilium instance information
        # TYPE trilium_info gauge
        trilium_info{version="0.99.3",db_version="231"} 1 1701432000

        # HELP trilium_notes_total Total number of notes including deleted
        # TYPE trilium_notes_total gauge
        trilium_notes_total 1234 1701432000
        ```

    === "`application/json`: `Metrics`"

        <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
        <div class="trilium-multicolumn-column">

        | Property | Description |
        | --- | --- |
        | `version` | `object` |
        | `version.app` | `string` |
        | `version.db` | `integer` |
        | `version.node` | `string` |
        | `version.sync` | `integer` |
        | `version.buildDate` | `string` |
        | `version.buildRevision` | `string` |
        | `database` | `object` |
        | `database.totalNotes` | `integer` |
        | `database.deletedNotes` | `integer` |
        | `database.activeNotes` | `integer` |
        | `database.protectedNotes` | `integer` |
        | `database.totalAttachments` | `integer` |
        | `database.deletedAttachments` | `integer` |
        | `database.activeAttachments` | `integer` |
        | `database.totalRevisions` | `integer` |
        | `database.totalBranches` | `integer` |
        | `database.totalAttributes` | `integer` |
        | `database.totalBlobs` | `integer` |
        | `database.totalEtapiTokens` | `integer` |
        | `database.totalRecentNotes` | `integer` |
        | `noteTypes` | `object`  <br>Number of active notes per note type |
        | `attachmentTypes` | `object`  <br>Number of active attachments per MIME type |
        | `statistics` | `object` |
        | `statistics.oldestNote` | `string \| null` |
        | `statistics.newestNote` | `string \| null` |
        | `statistics.lastModified` | `string \| null` |
        | `statistics.databaseSizeBytes` | `integer \| null` |
        | `timestamp` | `string` |

        </div>
        <div class="trilium-multicolumn-column">

        ```json
        {
            "version": {
                "app": "0.99.3",
                "db": 231,
                "node": "v22.14.0",
                "sync": 35,
                "buildDate": "2024-09-07T18:36:34Z",
                "buildRevision": "7c0d6930fa8f20d269dcfbcbc8f636a25f6bb9a7"
            },
            "database": {
                "totalNotes": 0,
                "deletedNotes": 0,
                "activeNotes": 0,
                "protectedNotes": 0,
                "totalAttachments": 0,
                "deletedAttachments": 0,
                "activeAttachments": 0,
                "totalRevisions": 0,
                "totalBranches": 0,
                "totalAttributes": 0,
                "totalBlobs": 0,
                "totalEtapiTokens": 0,
                "totalRecentNotes": 0
            },
            "noteTypes": {
                "text": 800,
                "code": 200
            },
            "attachmentTypes": {
                "image/png": 45,
                "application/pdf": 14
            },
            "statistics": {
                "oldestNote": "string",
                "newestNote": "string",
                "lastModified": "string",
                "databaseSizeBytes": 0
            },
            "timestamp": "2024-12-01T12:00:00.000Z"
        }
        ```

        </div>
        </div>

=== "default: unexpected error"

    *   `application/json; charset=utf-8`: [`Error`](#schema-Error)

    <div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-1">
    <div class="trilium-multicolumn-column">

    | Property | Description |
    | --- | --- |
    | `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
    | `code`  <br>_required_ | `string`  <br>stable string constant |
    | `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

    </div>
    <div class="trilium-multicolumn-column">

    ```json
    {
        "status": 400,
        "code": "NOTE_IS_PROTECTED",
        "message": "Note 'evnnmvHTCgIn' is protected and cannot be modified through ETAPI"
    }
    ```

    </div>
    </div>

## <span class="tn-icon bx bx-cube"></span> Schemas

### <a id="schema-CreateNoteDef"></a>`CreateNoteDef`

| Property | Description |
| --- | --- |
| `parentNoteId`  <br>_required_ | [`EntityId`](#schema-EntityId)  <br>Note ID of the parent note in the tree |
| `title`  <br>_required_ | `string` |
| `type`  <br>_required_ | `string`  <br>One of `text`, `code`, `file`, `image`, `search`, `book`, `relationMap`, `render`. |
| `mime` | `string`  <br>this needs to be specified only for note types 'code', 'file', 'image'. |
| `content`  <br>_required_ | `string` |
| `notePosition` | `integer`  <br>Position of the note in the parent. Normal ordering is 10, 20, 30 ... So if you want to create a note on the first position, use e.g. 5, for second position 15, for last e.g. 1000000 |
| `prefix` | `string`  <br>Prefix is branch (placement) specific title prefix for the note. Let's say you have your note placed into two different places in the tree, but you want to change the title a bit in one of the placements. For this you can use prefix. |
| `isExpanded` | `boolean`  <br>true if this note (as a folder) should appear expanded |
| `noteId` | [`EntityId`](#schema-EntityId)  <br>DON'T specify unless you want to force a specific noteId. It must not belong to an existing note. |
| `branchId` | [`EntityId`](#schema-EntityId)  <br>DON'T specify unless you want to force a specific branchId |
| `dateCreated` | [`LocalDateTime`](#schema-LocalDateTime)  <br>Local timestap of the note creation. Specify only if you want to override the default (current datetime in the current timezone/offset). |
| `utcDateCreated` | [`UtcDateTime`](#schema-UtcDateTime)  <br>UTC timestap of the note creation. Specify only if you want to override the default (current datetime). |
| `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime)  <br>UTC timestamp of the note's last modification, e.g. to keep the date of a note being migrated from another application. The local dateModified is derived from it. Specify only if you want to override the default (current datetime). |

### <a id="schema-Note"></a>`Note`

| Property | Description |
| --- | --- |
| `noteId` | [`EntityId`](#schema-EntityId) |
| `title` | `string`  <br>Title of the note. Returned as "\[protected\]" for protected notes, even while the protected session is open. |
| `type` | `string`  <br>One of `text`, `code`, `render`, `file`, `image`, `search`, `relationMap`, `book`, `noteMap`, `mermaid`, `webView`, `shortcut`, `doc`, `contentWidget`, `launcher`. |
| `mime` | `string` |
| `isProtected` | `boolean` |
| `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
| `attributes` | [`AttributeList`](#schema-AttributeList) |
| `parentNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
| `childNoteIds` | [`EntityIdList`](#schema-EntityIdList) |
| `parentBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
| `childBranchIds` | [`EntityIdList`](#schema-EntityIdList) |
| `dateCreated` | [`LocalDateTime`](#schema-LocalDateTime) |
| `dateModified` | [`LocalDateTime`](#schema-LocalDateTime) |
| `utcDateCreated` | [`UtcDateTime`](#schema-UtcDateTime) |
| `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime)  <br>Writable through PATCH, e.g. to restore a migrated note's date after its content was rewritten. The local dateModified is derived from it. |

### <a id="schema-Branch"></a>`Branch`

Branch places the note into the tree, it represents the relationship between a parent note and child note

| Property | Description |
| --- | --- |
| `branchId` | [`EntityId`](#schema-EntityId) |
| `noteId` | [`EntityId`](#schema-EntityId)  <br>identifies the child note |
| `parentNoteId` | [`EntityId`](#schema-EntityId)  <br>identifies the parent note |
| `prefix` | `string` |
| `notePosition` | `integer (int32)` |
| `isExpanded` | `boolean` |
| `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |

### <a id="schema-NoteWithBranch"></a>`NoteWithBranch`

| Property | Description |
| --- | --- |
| `note` | [`Note`](#schema-Note) |
| `branch` | [`Branch`](#schema-Branch)  <br>Branch places the note into the tree, it represents the relationship between a parent note and child note |

### <a id="schema-Attachment"></a>`Attachment`

Attachment is owned by a note, has title and content

| Property | Description |
| --- | --- |
| `attachmentId` | [`EntityId`](#schema-EntityId) |
| `ownerId` | [`EntityId`](#schema-EntityId)  <br>identifies the owner of the attachment, is either noteId or revisionId |
| `role` | `string` |
| `mime` | `string` |
| `title` | `string`  <br>Title of the attachment. Returned as "\[protected\]" for protected attachments, even while the protected session is open. |
| `position` | `integer (int32)` |
| `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
| `dateModified` | [`LocalDateTime`](#schema-LocalDateTime) |
| `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |
| `utcDateScheduledForErasureSince` | [`UtcDateTime`](#schema-UtcDateTime) |
| `contentLength` | `integer (int32)` |

### <a id="schema-CreateAttachment"></a>`CreateAttachment`

| Property | Description |
| --- | --- |
| `ownerId` | [`EntityId`](#schema-EntityId)  <br>identifies the owner of the attachment, is either noteId or revisionId |
| `role` | `string` |
| `mime` | `string` |
| `title` | `string` |
| `content` | `string`  <br>Text content of the attachment, stored as-is. To store binary content, create the attachment without it, then upload the data with `PUT /attachments/{attachmentId}/content`. |
| `position` | `integer (int32)` |

### <a id="schema-Attribute"></a>`Attribute`

Attribute (Label, Relation) is a key-value record attached to a note.

| Property | Description |
| --- | --- |
| `attributeId` | [`EntityId`](#schema-EntityId) |
| `noteId` | [`EntityId`](#schema-EntityId)  <br>identifies the child note |
| `type` | `string`  <br>One of `label`, `relation`. |
| `name` | `string`  <br>Matches `^[^\s]+`. |
| `value` | `string` |
| `position` | `integer (int32)` |
| `isInheritable` | `boolean` |
| `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |

### <a id="schema-AttributeList"></a>`AttributeList`

Type: array of [`Attribute`](#schema-Attribute)

### <a id="schema-SearchResponse"></a>`SearchResponse`

| Property | Description |
| --- | --- |
| `results`  <br>_required_ | array of [`Note`](#schema-Note) |
| `debugInfo` | `object`  <br>debugging info on parsing the search query enabled with &debug=true parameter |

### <a id="schema-EntityId"></a>`EntityId`

Type: `string`

Matches `[a-zA-Z0-9_]{4,32}`.

Example: `evnnmvHTCgIn`

### <a id="schema-StringId"></a>`StringId`

Type: `string`

Matches `[a-zA-Z0-9_]{1,32}`.

Example: `my_ID`

### <a id="schema-EntityIdList"></a>`EntityIdList`

Type: array of [`EntityId`](#schema-EntityId)

### <a id="schema-LocalDateTime"></a>`LocalDateTime`

Type: `string`

Matches `[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}[\+\-][0-9]{4}`.

Example: `2021-12-31 20:18:11.930+0100`

### <a id="schema-UtcDateTime"></a>`UtcDateTime`

Type: `string`

Matches `[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z`.

Example: `2021-12-31 19:18:11.930Z`

### <a id="schema-AppInfo"></a>`AppInfo`

| Property | Description |
| --- | --- |
| `appVersion` | `string`  <br>Trilium version |
| `dbVersion` | `integer (int32)`  <br>DB version |
| `syncVersion` | `integer (int32)`  <br>Sync protocol version |
| `buildDate` | `string (date-time)`  <br>build date |
| `buildRevision` | `string`  <br>git build revision |
| `dataDirectory` | `string`  <br>data directory where Trilium stores files |
| `clipperProtocolVersion` | `string`  <br>version of the supported Trilium Web Clipper protocol |
| `utcDateTime` | `string`  <br>current UTC date time |

### <a id="schema-Error"></a>`Error`

| Property | Description |
| --- | --- |
| `status`  <br>_required_ | `integer (int32)`  <br>HTTP status, identical to the one given in HTTP response |
| `code`  <br>_required_ | `string`  <br>stable string constant |
| `message`  <br>_required_ | `string`  <br>Human readable error, potentially with more details, |

### <a id="schema-Revision"></a>`Revision`

Revision represents a snapshot of note's title and content at some point in the past.

| Property | Description |
| --- | --- |
| `revisionId` | [`EntityId`](#schema-EntityId) |
| `noteId` | [`EntityId`](#schema-EntityId) |
| `type` | `string`  <br>One of `text`, `code`, `render`, `file`, `image`, `search`, `relationMap`, `book`, `noteMap`, `mermaid`, `webView`, `shortcut`, `doc`, `contentWidget`, `launcher`. |
| `mime` | `string` |
| `isProtected` | `boolean` |
| `title` | `string` |
| `blobId` | `string`  <br>ID of the blob object which effectively serves as a content hash |
| `dateLastEdited` | [`LocalDateTime`](#schema-LocalDateTime) |
| `dateCreated` | [`LocalDateTime`](#schema-LocalDateTime) |
| `utcDateLastEdited` | [`UtcDateTime`](#schema-UtcDateTime) |
| `utcDateCreated` | [`UtcDateTime`](#schema-UtcDateTime) |
| `utcDateModified` | [`UtcDateTime`](#schema-UtcDateTime) |
| `contentLength` | `integer (int32)` |

### <a id="schema-RecentChange"></a>`RecentChange`

Represents a recent change event (creation, modification, or deletion).

| Property | Description |
| --- | --- |
| `noteId` | [`EntityId`](#schema-EntityId) |
| `title` | `string`  <br>Title at the time of the change, or "\[protected\]" for protected notes |
| `current_title` | `string`  <br>Current title of the note, or "\[protected\]" for protected notes |
| `current_isDeleted` | `boolean`  <br>Whether the note is currently deleted |
| `current_deleteId` | `string`  <br>Delete ID if the note is deleted |
| `current_isProtected` | `boolean`  <br>Whether the note is protected |
| `utcDate` | [`UtcDateTime`](#schema-UtcDateTime)  <br>UTC timestamp of the change |
| `date` | [`LocalDateTime`](#schema-LocalDateTime)  <br>Local timestamp of the change |
| `canBeUndeleted` | `boolean`  <br>Whether the note can be undeleted (only present for deleted notes) |

### <a id="schema-Metrics"></a>`Metrics`

Instance and database metrics, as served by GET /etapi/metrics?format=json

| Property | Description |
| --- | --- |
| `version` | `object` |
| `version.app` | `string` |
| `version.db` | `integer` |
| `version.node` | `string` |
| `version.sync` | `integer` |
| `version.buildDate` | `string` |
| `version.buildRevision` | `string` |
| `database` | `object` |
| `database.totalNotes` | `integer` |
| `database.deletedNotes` | `integer` |
| `database.activeNotes` | `integer` |
| `database.protectedNotes` | `integer` |
| `database.totalAttachments` | `integer` |
| `database.deletedAttachments` | `integer` |
| `database.activeAttachments` | `integer` |
| `database.totalRevisions` | `integer` |
| `database.totalBranches` | `integer` |
| `database.totalAttributes` | `integer` |
| `database.totalBlobs` | `integer` |
| `database.totalEtapiTokens` | `integer` |
| `database.totalRecentNotes` | `integer` |
| `noteTypes` | `object`  <br>Number of active notes per note type |
| `attachmentTypes` | `object`  <br>Number of active attachments per MIME type |
| `statistics` | `object` |
| `statistics.oldestNote` | `string \| null` |
| `statistics.newestNote` | `string \| null` |
| `statistics.lastModified` | `string \| null` |
| `statistics.databaseSizeBytes` | `integer \| null` |
| `timestamp` | `string` |

### <a id="schema-NotificationId"></a>`NotificationId`

Type: `string`

Matches `^[A-Za-z0-9_.:-]{1,100}$`.

Example: `backup`

### <a id="schema-NotificationCategory"></a>`NotificationCategory`

Type: `string`

One of `general`, `reminder`, `security`.

### <a id="schema-NotificationState"></a>`NotificationState`

Type: `string`

One of `pending`, `seen`, `read`.

### <a id="schema-NotificationAction"></a>`NotificationAction`

A button of a notification. It shows only where a frontend script registered the handler of the notification.

| Property | Description |
| --- | --- |
| `id`  <br>_required_ | [`NotificationId`](#schema-NotificationId) |
| `caption`  <br>_required_ | `string` |
| `icon` | `string` |

### <a id="schema-CreateNotification"></a>`CreateNotification`

A notification needs a title, a noteId or a link.

| Property | Description |
| --- | --- |
| `id` | [`NotificationId`](#schema-NotificationId)  <br>Your own id for the notification, to read, change or dismiss it later, other than `.` and `..`. Without it, an id is generated. |
| `title` | `string`  <br>One line of plain text. Without it, the title of the note of noteId shows. |
| `description` | `string`  <br>Plain text, which can have line breaks. |
| `icon` | `string`  <br>An icon class. By default, the icon of the note of noteId or link, or the icon of the category when there is no note. |
| `noteId` | [`EntityId`](#schema-EntityId)  <br>The note that the notification is about. A click opens it. The note must exist. |
| `link` | `string`  <br>A place inside a note, as an internal link. Use it instead of noteId. The note must exist. |
| `tag` | [`NotificationId`](#schema-NotificationId)  <br>A name shared by a group of notifications. |
| `category` | [`NotificationCategory`](#schema-NotificationCategory)  <br>Defaults to general. A notification of a category that the user turned off is not stored. One of `general`, `reminder`, `security`. |
| `type` | `string`  <br>A persistent notification stays until its handler or a request dismisses it by its id. One of `standard`, `persistent`. |
| `attentionLevel` | `string`  <br>low only counts on the bell; medium adds a toast and a sound; high adds a toast that stays, and the enabled notification channels forward it. They also forward a persistent notification of the category reminder at any level. One of `low`, `medium`, `high`. |
| `progress` | `number`  <br>From 0 to 1. A negative value shows a moving bar. |
| `progressLabel` | `string` |
| `actions` | array of [`NotificationAction`](#schema-NotificationAction) |
| `handler` | [`NotificationId`](#schema-NotificationId)  <br>The name of the handler of the actions, which a frontend script registers. |
| `raisedAt` | [`UtcDateTime`](#schema-UtcDateTime)  <br>When the event happened, at most an hour ahead. With it, a second request with the same id stores nothing new, also after the notification was dismissed, so the request can be sent again. |

### <a id="schema-Notification"></a>`Notification`

A stored notification. The text of a notification about a protected note is private: ETAPI does not return it, and marks the notification as sensitive.

| Property | Description |
| --- | --- |
| `id` | [`NotificationId`](#schema-NotificationId) |
| `raisedAt` | [`UtcDateTime`](#schema-UtcDateTime) |
| `updatedAt` | [`UtcDateTime`](#schema-UtcDateTime) |
| `state` | [`NotificationState`](#schema-NotificationState)  <br>A PATCH can set seen or read. A state never goes back. One of `pending`, `seen`, `read`. |
| `type` | `string`  <br>One of `standard`, `persistent`. |
| `category` | [`NotificationCategory`](#schema-NotificationCategory)  <br>One of `general`, `reminder`, `security`. |
| `attentionLevel` | `string`  <br>One of `low`, `medium`, `high`. |
| `producer` | `string`  <br>What raised the notification: `etapi:<tokenId>`, `script:<noteId>`, `client` for a frontend script, or `trilium:<area>` for Trilium itself. |
| `tag` | [`NotificationId`](#schema-NotificationId) |
| `noteId` | [`EntityId`](#schema-EntityId) |
| `title` | `string` |
| `description` | `string` |
| `icon` | `string` |
| `link` | `string` |
| `progress` | `number` |
| `progressLabel` | `string` |
| `actions` | array of [`NotificationAction`](#schema-NotificationAction) |
| `handler` | [`NotificationId`](#schema-NotificationId) |
| `sensitive` | `boolean`  <br>true for a notification whose text is private. |

### <a id="schema-PatchNotification"></a>`PatchNotification`

| Property | Description |
| --- | --- |
| `title` | `string`  <br>An empty text clears the title. |
| `description` | `string`  <br>An empty text clears the description. |
| `icon` | `string` |
| `progress` | `number` |
| `progressLabel` | `string` |
| `actions` | array of [`NotificationAction`](#schema-NotificationAction) |
| `state` | `string`  <br>One of `seen`, `read`. |

### <a id="schema-NotificationList"></a>`NotificationList`

| Property | Description |
| --- | --- |
| `notifications`  <br>_required_ | array of [`Notification`](#schema-Notification) |
| `version`  <br>_required_ | `string`  <br>Names the content of this answer. Two answers with the same notifications in the same states have the same version. Send it as the `version` parameter to wait for a change. |

### <a id="schema-NotificationReminder"></a>`NotificationReminder`

| Property | Description |
| --- | --- |
| `id`  <br>_required_ | [`NotificationId`](#schema-NotificationId) |
| `raisedAt`  <br>_required_ | [`UtcDateTime`](#schema-UtcDateTime) |
| `noteId`  <br>_required_ | [`EntityId`](#schema-EntityId) |
| `class`  <br>_required_ | `string \| null`  <br>`due` for a due date, `reminder` for another reminder, and null while the instance does not have the reminder, which changed or was removed. One of `reminder`, `due`, `null`. |
| `occurrence`  <br>_required_ | `string`  <br>the occurrence of the notification, in the zone of the reminders. Matches `[0-9]{4}-[0-9]{2}-[0-9]{2}(T[0-9]{2}:[0-9]{2})?`. |
| `isWaiting`  <br>_required_ | `boolean`  <br>whether a program can answer the notification, which an answer that the instance knows covers no longer; false also for a date that counts no more, since its task is done or canceled, or moved on to its next date, or since the reminder lost the date, for example through `#recurrenceException` |
| `answer` | `string`  <br>how the occurrence was answered, as it counts now, for a notification that does not wait; the entry in the list can show another device's answer. One of `snoozed`, `dismissed`. |
| `until` | [`UtcDateTime`](#schema-UtcDateTime) |
| `isHeld`  <br>_required_ | `boolean`  <br>whether the instance holds the notification back from toasts and channels |
| `snooze`  <br>_required_ | `string`  <br>the duration of a snooze without one, in days and minutes |
| `asksForReschedule`  <br>_required_ | `boolean`  <br>whether a dismissal takes a new start, which a reminder that repeats or a calendar entry whose dates other notes read does not; for a reminder that notifies about the start and about the end, only the notification that is scheduled last takes one |
| `isEntryDate`  <br>_required_ | `boolean`  <br>whether the date is the one of a calendar entry or of a task, which a new start moves with all of its reminders |
| `start` | `string`  <br>the start of the reminder, left out while the instance does not have the reminder. Matches `[0-9]{4}-[0-9]{2}-[0-9]{2}( [0-9]{2}:[0-9]{2})?`. |
| `notifyBefore` | `string`  <br>whether the notification is about the start or the end of the event, left out while the instance does not have the reminder. One of `start`, `end`. |
| `zone`  <br>_required_ | `string`  <br>the time zone of the reminders |

### <a id="schema-ReminderSearchResponse"></a>`ReminderSearchResponse`

| Property | Description |
| --- | --- |
| `results`  <br>_required_ | array of [`Reminder`](#schema-Reminder) |

### <a id="schema-Reminder"></a>`Reminder`

one notification of a reminder of a note, about its start or its end; a reminder that notifies about both is two of them. The fields are those of the label as written, without an option that the reminder ignores, and a field at its default is left out

| Property | Description |
| --- | --- |
| `noteId`  <br>_required_ | [`EntityId`](#schema-EntityId) |
| `class` | `string`  <br>`due` for a due date that notifies, left out for another reminder. One of `due`. |
| `definition`  <br>_required_ | `string`  <br>the labels that define the reminder: `reminder:<noteId>` for the reminder of a calendar entry, and `reminder:<noteId>@<value>` for a `#reminder` label with that value; `due:<noteId>` for the due date of a task, and `due:<noteId>@<value>` for a `#due` label |
| `notifyBefore`  <br>_required_ | `string`  <br>whether the notification is about the start or the end of the event. One of `start`, `end`. |
| `startDate`  <br>_required_ | `string`  <br>the date of the reminder, as its label writes it; for a repeating reminder, its first date |
| `startTime` | `string`  <br>the time of the reminder; without it, the reminder comes at the time of the All-day reminders setting |
| `endDate` | `string`  <br>the last day of the event, where the label writes one |
| `endTime` | `string`  <br>the time at which the event ends, where the label writes one |
| `recurrence` | `string`  <br>the rule that repeats the reminder |
| `description` | `string`  <br>the text of the notification |
| `notifyBeforeStartMinutes` | `integer \| boolean`  <br>how many minutes before the start the notification about the start comes, each 1,440 minutes counted as one calendar day; false for no notification about the start, left out for the start itself |
| `notifyBeforeEndMinutes` | `integer \| boolean`  <br>how many minutes before the end the notification about the end comes, 0 for the end itself; left out for no notification about the end |
| `priority` | `string`  <br>the attention level of the notifications, left out for medium. One of `low`, `high`. |
| `snoozeMinutes` | `integer`  <br>how many minutes Custom starts from, in the list that the Snooze button opens |
| `askForReschedule` | `boolean`  <br>whether Dismiss asks for a new date |
| `trackOngoingProgress` | `boolean`  <br>whether the reminder shows the progress of an ongoing event, an upcoming feature which has no effect yet |
| `isSuppressed` | `boolean`  <br>true for a reminder of a task that is done or canceled, while no date of it is left that notifies; left out otherwise |
| `occurrence` | [`ReminderOccurrence`](#schema-ReminderOccurrence)  <br>the occurrence of a reminder that the search found, on the wall clock of the reminder zone |

### <a id="schema-ReminderOccurrence"></a>`ReminderOccurrence`

the occurrence of a reminder that the search found, on the wall clock of the reminder zone

| Property | Description |
| --- | --- |
| `date`  <br>_required_ | `string`  <br>the start date of the occurrence; a year outside 0000 to 9999 has a sign and six digits |
| `time` | `string`  <br>the start time of the occurrence, left out for a reminder without a time |
| `notifyDate`  <br>_required_ | `string`  <br>the date on which the notification of this result, about the start or the end, is calculated to come |
| `notifyTime`  <br>_required_ | `string`  <br>the time at which the notification of this result is calculated to come |
| `isDismissed`  <br>_required_ | `boolean`  <br>whether the last answer of the reminder covers the occurrence |

### <a id="schema-SnoozeReminder"></a>`SnoozeReminder`

| Property | Description |
| --- | --- |
| `raisedAt`  <br>_required_ | [`UtcDateTime`](#schema-UtcDateTime) |
| `duration` | `string`  <br>from 1m to 366d, in days, hours and minutes; without it, the snooze duration of the reminder, or 10 minutes |

### <a id="schema-DismissReminder"></a>`DismissReminder`

| Property | Description |
| --- | --- |
| `raisedAt`  <br>_required_ | [`UtcDateTime`](#schema-UtcDateTime) |
| `start` | `string`  <br>a new start, in the zone of the reminders, for a reminder that asks for one. Matches `[0-9]{4}-[0-9]{2}-[0-9]{2}( [0-9]{2}:[0-9]{2})?`. |

### <a id="schema-ReminderAnswer"></a>`ReminderAnswer`

| Property | Description |
| --- | --- |
| `answer`  <br>_required_ | `string`  <br>One of `snoozed`, `dismissed`. |
| `occurrence`  <br>_required_ | `string` |
| `until` | [`UtcDateTime`](#schema-UtcDateTime) |
| `start` | `string`  <br>the new start, after a dismissal that moved the reminder |

### <a id="schema-TransientNotification"></a>`TransientNotification`

A transient notification needs a title or a noteId. It holds 2 KiB at most.

| Property | Description |
| --- | --- |
| `title` | `string`  <br>One line of plain text. Without it, the title of the note of noteId shows. |
| `description` | `string`  <br>Plain text, which can have line breaks. |
| `icon` | `string`  <br>An icon class. |
| `noteId` | [`EntityId`](#schema-EntityId)  <br>The note that the operation works on. A click opens it. The note must exist. |
| `progress` | `number`  <br>From 0 to 1. A negative value shows a moving bar. |
| `progressLabel` | `string` |
| `actions` | array of [`NotificationAction`](#schema-NotificationAction) |
| `handler` | [`NotificationId`](#schema-NotificationId)  <br>The name of the handler of the actions, which a frontend script registers. |
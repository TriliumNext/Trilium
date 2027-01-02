# Version change log
The other pages describe the database as Trilium v0.110.0 writes and reads it, with version 250 of the database. This page lists every change after version 249, with the newest version first. It shows the developer of an existing program what to adapt. The links after a change lead to every section that describes it.

*   v250 (released in Trilium v0.110.0)
    *   Replaced the indexes on `isDeleted` of the tables `notes`, `branches`, `attributes` and `attachments` with indexes of the deleted rows only ([Indexes](Tables.md?bookmark=indexes), [Index selection in large documents](Reading%20a%20database.md?bookmark=index-selection-in-large-documents))
    *   Writing the extracted text of a blob now updates `dateModified` and `utcDateModified` of the blob, and the date of its entity change ([Blobs](Content%20storage.md?bookmark=blobs), [Extracted text](Content%20storage.md?bookmark=extracted-text))
    *   Added the options `leftPaneWidthInPixels` and `rightPaneWidthInPixels`, which replace `leftPaneWidth` and `rightPaneWidth` once the user resizes a pane ([Window and lists](Option%20reference.md?bookmark=window-and-lists))
    *   The icon that the user picks for a workspace is now stored in `#iconClass` instead of `#workspaceIconClass`, which only counts when `#iconClass` is absent ([Opening a note](Attribute%20reference.md?bookmark=opening-a-note))
    *   Added the value `preact-note-tree` of the option `experimentalFeatures` ([Backups and maintenance](Option%20reference.md?bookmark=backups-and-maintenance))
*   v249 (released in Trilium v0.109.0)
    *   Baseline of these pages ([Versions](../Trilium%20database%20format.md?bookmark=versions))

Each entry starts with the version of the database, which a program reads in the option `dbVersion`. The text in parentheses has one of two forms:

*   _Released in_ names the first version of Trilium with this version of the database.
*   _Changed in_ names a later version of Trilium, which changed the format but kept the version of the database. A program can't recognize such a change by the option `dbVersion`.

Trilium usually writes the content of a note in a new form only when the note is saved again. A database can therefore have the old form and the new form side by side, and a reader must accept both. The old form stays on its page, usually in the section _Older forms_.

Every pull request that changes the database format or the format of the stored content updates these pages. It also adds the change to this list, with a link to every section that it updated.
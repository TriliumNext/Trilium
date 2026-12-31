# Version change log
The other pages describe archives as Trilium v0.110.0 writes and imports them, with version 2 of the format. This page lists every change after that, with the newest version first. It shows the developer of an existing program what to adapt. The links after a change lead to every section that describes it.

*   v0.110.0 (version 2 of the format)
    *   Baseline of these pages ([Versions](../Trilium%20ZIP%20export%20format.md?bookmark=versions))

Each entry starts with the first version of Trilium that has the changes. The text in parentheses is the version of the format, which is in the field `formatVersion` of an archive. This number has been `2` since Trilium v0.60.0, although later versions changed details, so a program needs the version of Trilium to recognize a change:

*   **Readers** find it in the field [`appVersion`](Metadata%20file.md?bookmark=top-level-fields), which names the version that wrote the archive.
*   **Writers** need the version that will import the archive. A program that uses ETAPI gets it from the request `GET /etapi/app-info`, whose response also has a field `appVersion`.

Most content is in the archive as Trilium stores it, and Trilium usually writes the content of a note in a new form only when the note is saved again. An archive from a later version can therefore have the old form and the new form side by side, and a reader must accept both. [Versions](../Trilium%20ZIP%20export%20format.md?bookmark=versions) lists the differences of archives from earlier versions.

The names of labels and relations with a meaning in Trilium are part of the database format. Changes of these names are in the [version change log of the database format](../Trilium%20database%20format/Version%20change%20log.md).

Every pull request that changes the content of an exported ZIP, or how Trilium imports one, updates these pages. It also adds the change to this list, with a link to every section that it updated.
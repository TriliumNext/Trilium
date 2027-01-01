# Reading an archive
To read an archive, you need a ZIP library and a JSON parser, and for the text notes also an HTML or a Markdown parser. Trilium itself isn't necessary.

## Steps for reading an archive

1.  **Open the ZIP file** through its central directory. Most libraries do this by default. A library that reads the file from its beginning, such as Java's `ZipInputStream`, can fail at an empty file, because [its sizes aren't in front of the data](Archive%20layout.md?bookmark=zip-file-features).
2.  **Read `!!!meta.json`** from the root, decode it as UTF-8 and parse it. An archive without this file isn't a Trilium export.
3.  **Check the version.** If `appVersion` is a release of Trilium, such as `0.109.0`, it shows which of the [differences between versions](../Trilium%20ZIP%20export%20format.md?bookmark=versions) apply, even when `formatVersion` is `2`. In such an archive, an extra file `icon-color.svg` in the metadata means that the archive is [a static website](Static%20website.md), with other rules. If the field has [another text](Metadata%20file.md?bookmark=top-level-fields) or is missing, the version isn't known. Then read the archive by the rules of these pages, and ignore unknown fields.
4.  **Read the tree of notes**, as [below](#reading-the-tree-of-notes), and collect the notes and their [branches](../Trilium%20ZIP%20export%20format.md?bookmark=terms).
5.  **Read the content** of each note [by its type](Note%20content.md?bookmark=note-types). For a text note, [HTML files](Note%20content.md?bookmark=html-files) and [Markdown files](Note%20content.md?bookmark=markdown-files) have the steps. If you only need plain text, see [Converting a note to text](../Trilium%20database%20format/Note%20types/Text%20notes.md?bookmark=converting-a-note-to-text).
6.  **Replace the links** in the content with those of your program. Do this when all notes are known, because a link can lead to a note that comes later. [Finding the target of a link](Links%20in%20an%20archive.md?bookmark=finding-the-target-of-a-link) has the rules.
7.  **Take the attributes** that your program can use. [Attribute reference](../Trilium%20database%20format/Attribute%20reference.md) lists the names that have a meaning in Trilium, and the user chose all others. Some attributes of a note [aren't in its note object](#inherited-attributes).

## Reading the tree of notes

This procedure visits every note once, and every branch of a note. It starts with `read(metadata.files, "", nothing)`:

```
read(objects, folder, parent):
    for each object in objects, in their order:
        if object.noImport is true:
            continue with the next object

        add a branch: the note object.noteId below parent, with object.prefix
        if object.isClone is true:
            continue with the next object

        add a note with the fields of object
        if object has dataFileName:
            its content is the file folder + object.dataFileName
        for each attachment in object.attachments:
            the content of the attachment is the file folder + attachment.dataFileName
        if object has children:
            read(object.children, folder + object.dirFileName + "/", object.noteId)
```

*   `folder` is empty at the root, and otherwise ends with `/`. For the top note, `parent` is `nothing`, so your program decides where this note goes.
*   A note object without `dataFileName` is a note with empty content. If its title is `[protected]`, the content is unknown, because Trilium [couldn't read the note](Note%20content.md?bookmark=protected-notes). For some notes without `dataFileName`, the ZIP file has [no entry at all](Archive%20layout.md?bookmark=files-and-folders-of-a-note), so take the notes from the metadata, and not from the entries.
*   A `dataFileName` whose file is missing is a different case, because then [the content is lost](#irregular-archives).
*   A clone object only adds a branch to its note. The note has the same children below every parent.
*   Read every note only once. If your program can't have a note below two parents, keep the branch of the note object, because the links lead to the file of this object.

## Inherited attributes

The metadata has only the attributes that the notes have themselves. A note also [inherits](../Trilium%20database%20format/Attributes.md?bookmark=inheritance) attributes from the notes above it and from its template. If these notes are in the archive, you can compute the inherited attributes.

The attributes of notes above the top note, and of a template outside the archive, are missing. For example, a board often has only the relation `~template=_template_board`. The label `#viewType=board`, which makes the note a board, is in this [built-in template](../Trilium%20database%20format/Built-in%20notes.md?bookmark=built-in-templates). Built-in templates are [hidden notes](https://docs.triliumnotes.org/user-guide/advanced-usage/hidden-notes), so they are rarely in an archive. If a missing template is a note of the user, the relation `~template` is missing too.

## Irregular archives

If [the export failed](../Trilium%20ZIP%20export%20format.md?bookmark=exporting-and-importing), the end of the ZIP file can be missing. A ZIP library can't open such a file, so report the archive as incomplete.

Archives from Trilium can also have the following problems. A reader must not stop because of one of them:

| Problem | What to do |
| --- | --- |
| The metadata names a file that isn't in the archive. | Report the content as missing, and keep the note. |
| The archive has a file that isn't in the metadata. | Ignore the file. |
| A field, a type or a role is unknown. | Ignore the field, and keep the note or the attachment with its content. |
| A relation or a link leads to a note that isn't in the archive. | Keep the name and the value of the relation, and the text of the link. |
| `dirFileName` is empty. This happens for a note with children whose title gives no usable name: `???`, an empty title, or a name that Windows reserves, such as `CON`. | Treat several `/` in a row as one, and remove a `/` at the start, in the paths of the metadata and in the names of the entries. In a link, follow each `../` before you do this, because the folder without a name counts as a level there. The address of the note itself can be the path of the folder above it, with a `/` at the end. |
| Several objects have the same path. | Find the entry of each object by [its position](#objects-with-the-same-path). |
| A name in the metadata has half of an emoji, such as `\ud83c`. This happens in the Markdown format when Trilium shortened a long title. The half is at the end of `dirFileName`, but inside the names of files, as in `…\ud83c_photo.png`. | Replace this half with U+FFFD, as in the names of the entries, before you compare the names. |
| Two entries differ only in case. | Read both. Don't extract such an archive on Windows or macOS, because one file replaces the other. |

Read the entries directly from the ZIP file. If you extract them first, more of these problems matter, and a name that is longer than the file system allows causes an error.

### Objects with the same path

Several objects have the same path in these cases:

*   In the HTML format, the data file or the folder of the top note has the name of one of [the files for a browser](Archive%20layout.md?bookmark=files-for-a-browser). Titles such as `index`, `navigation.html` and `style.css` can cause this.
*   A note has a title such as `1_Tomato`, and comes after two notes with the title `Tomato`.
*   A `dirFileName` is empty.
*   The data file of the top note has the name `!!!meta.json`, as for a code note with JSON and the title `!!!meta`. If there are two entries with this name, the first one is the metadata. A single one can be the content of the note, and then the metadata is lost.

The archive then has one or several entries with this name:

*   **Several entries** are in [the order of the tree](Archive%20layout.md?bookmark=entry-order), like the objects. The first entry belongs to the first object, and so on. A ZIP library that finds an entry by its name returns only one of them.
*   **A single entry** belongs to the last object with this path, which can be an extra file. The content of the other objects is missing.

## Security

An archive can come from anybody, so follow these rules:

*   **Extracting**: if you can't read the entries directly from the ZIP file, extract them into a new and empty folder. Create only ordinary files and folders there, and no symbolic links. Don't overwrite a file, because [several entries can have the same name](#objects-with-the-same-path).
*   **Paths**: before you extract a file, split its name at every `/` and every `\`, and leave out the empty parts. Reject the name if one of its parts is `..`, or starts with a drive letter, such as `C:`. Then join the parts below your folder, and check that the resulting path is still inside it. Dots inside a part are allowed, as in `Wait... what.html`.
*   **Sizes**: limit the total size of the decompressed data and the number of entries, because a small ZIP file can contain gigabytes of data. In an archive from Trilium, no file is larger than [the largest content of a note](Archive%20layout.md?bookmark=zip-file-features).
*   **HTML**: Trilium doesn't clean the HTML when it exports a note. Before you show it, clean it with a library that keeps only allowed elements and attributes. It isn't enough to remove `<script>` elements and event handlers, because a link can also run code, as in `javascript:alert(1)`. This also applies to HTML in Markdown files, to SVG pictures and to the text in some JSON formats.
*   **Scripts**: never run the content of code notes. In Trilium, [labels and relations](Importing%20an%20archive.md?bookmark=safe-import) such as `#run` start them.
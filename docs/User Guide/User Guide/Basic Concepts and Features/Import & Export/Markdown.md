# Markdown
Trilium supports Markdown for both import and export, while trying to keep compatibility as high as possible.

## Import

### Clipboard import

If you want to import just a chunk of markdown from clipboard, you can do it from editor block menu:

![](Markdown_markdown-inline-import.gif)

### File import

You can also import Markdown files from files:

*   single markdown file (with .md extension)
*   whole tree of markdown files (packaged into [.zip](https://en.wikipedia.org/wiki/Tar_\(computing\)) archive)
    *   Markdown files need to be packaged into ZIP archive because browser can't read directories, only single files.
    *   You can use e.g. [7-zip](https://www.7-zip.org) to package directory of markdown files into the ZIP file

![](Markdown_markdown-file-import.gif)

## Export

### Subtree export

To export a note and all of its descendants, right click it in the note tree, or open the note menu, and select _Export_ → _This note & subnotes_ → _Text as Markdown_. The result is a ZIP archive whose folders follow the structure of the subtree.

### Single note export

To export only one note, without its descendants, select _Export_ → _Only this note_ → _Text as Markdown_ instead. The result is a single `.md` file, with the images of the note embedded in it, so it shows them anywhere.

### Exporting protected notes

If you want to export protected notes, enter a protected session first! This will export the notes in an unencrypted form, so if you reimport into Trilium, make sure to re-protect these notes.

## Supported syntax

See the dedicated page: <a class="reference-link" href="Markdown/Supported%20syntax.md">Supported syntax</a>
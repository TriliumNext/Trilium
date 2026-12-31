# Syntax highlighting
## How code is shown

CodeMirror (`packages/codemirror`) highlights all the code in Trilium, in one of two forms:

| Form | Where |
| --- | --- |
| A code editor | Code notes, the source of Markdown notes and the code blocks of text notes, including in read-only notes. |
| A static preview, which is HTML without an editor | Markdown notes, AI chats, tooltips, note lists, presentations, printed notes, shared pages, exported Word documents and the code that the interface shows, such as the input of an AI tool. |

`renderCodePreview()` in `packages/codemirror/src/code_preview.ts` renders the static preview. Only the first 500 lines or 50,000 characters are highlighted (see `getSyntaxHighlightEnd()` in `packages/commons`).

*   In the application, `renderCodeNotePreview()` in `code_note_preview.ts` reads the options, renders the preview and caches it. For a code block, `showCodeBlock()` in `syntax_highlight.ts` puts the preview in the elements of the block. `formatCodeBlocks()` does this for all the code blocks of a rendered note, and the `CodeBlock` component for the code that the interface shows.
*   On shared pages, the preview is rendered by `renderCode()` and `renderCodeBlock()` in `packages/trilium-core/src/share/content_renderer.ts`.
*   In an exported Word document, `highlightCodeBlocks()` in `packages/trilium-core/src/services/export/highlight_code_blocks.ts` puts the output of `highlightLines()` in the code blocks. It returns HTML with a class on each token and the CSS of these classes, and the library `docx` converts both. Only code blocks in the form that the text editor saves are highlighted, because other markup can have a meaning of its own in the document. Code blocks in footnotes, those with a line of more than 2,000 characters, and those beyond the limits of one export (5,000 tokens and five seconds) are not highlighted.

The color schemes are CodeMirror themes, listed in `color_themes.ts` in `packages/codemirror`. When printing, the light theme from the options is used, and shared pages use the VS Code theme. An exported Word document uses the theme that code blocks have in the light application. If this is a dark theme, which is possible with _Always use one theme_, the document uses VS Code Light instead.

## Detecting the language

Highlight.js (`packages/highlightjs`) only detects the language of the code blocks which do not have one. It does not highlight code, and it will be removed in the future.

`detectCodeLanguage()` in `apps/client/src/services/syntax_highlight.ts` runs the detection, which reads only the first 2,000 characters of the code. The text editor calls it for the code blocks saved with the language `text-x-trilium-auto`, and saves the detected language in the note.

## Defining the MIME type

The first step to supporting a new language for either code blocks or code notes is to define the MIME type. Go to `mime_type.ts` in `packages/commons` and add a corresponding entry:

```
{ title: "ABAP (SAP)", mime: "text/x-abap", mdLanguageCode: "abap" }
```

Where `mdLanguageCode` is a Markdown-friendly name of the language.

## Adding the language to the detection

The `byMimeType` record of `syntax_highlighting.ts` in `packages/highlightjs` needs an entry for each MIME type. If Highlight.js comes with the language, import it. Otherwise, set `null`: the language is then never detected, but it can be selected.

```
"application/dart": () => import("highlight.js/lib/languages/dart"),
"application/mbox": null,
```

## Adding the language to CodeMirror

> [!NOTE]
> Newer versions of Trilium use CodeMirror 6, so the plugin must be compatible with this version.

### Adding the MIME type mapping

The mappings for each MIME type are handled in `syntax_highlighting.ts` in `packages/codemirror`, by modifying the `byMimeType` record.

1.  Official modules:
    
    ```
    async () => (await import('@codemirror/lang-html')).html(),
    ```
2.  Legacy modules (ported from CodeMirror 5):
    
    ```
    "text/turtle": async () => (await import('@codemirror/legacy-modes/mode/turtle')).turtle, 
    ```
3.  Modules integrated into Trilium:
    
    ```
    "application/x-bat": async () => (await import("./languages/batch.js")).batch,
    ```

### Integrating existing modules

*   Add a comment at the beginning indicating the link to the original source code.
*   Some imports might require updating:
    *   Instead of  
        `import { StreamParser, StringStream } from "@codemirror/stream-parser";`, use    
        `import { StreamParser, StringStream } from "@codemirror/language";`
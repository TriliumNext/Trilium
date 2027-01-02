# Printing & Exporting as PDF
<figure class="image"><img style="aspect-ratio:2023/1488;" src="Printing &amp; Exporting as PDF_image.png" width="2023" height="1488"><figcaption>Screenshot of the Print preview functionality introduced in v0.103.0.</figcaption></figure>

Trilium allows printing notes to a real printer, or generating a structured PDF for a single note or for multiple notes through <a class="reference-link" href="../../Collections.md">Collections</a>.

Note that not all note types are printable as of now. We do plan to increase the coverage of supported note types in the future.

Printing and exporting as PDF are not perfect. Due to technical limitations, and sometimes even browser or Electron glitches the text might appear cut off in some circumstances. 

## Printing a note or exporting as PDF on the desktop

> [!NOTE]
> Versions prior to v0.103.0 had two different options, one for printing and another one for exporting to PDF. With the introduction of the print preview, these functions have been unified.

On the desktop application of Trilium it is possible to export a note as PDF. To print a note:

*   Press the menu button in the <a class="reference-link" href="../UI%20Elements/Note%20menu.md">Note menu</a> and select _Print…_.
*   To save the note as a PDF file instead, select _Export_ → _PDF…_ in the <a class="reference-link" href="../UI%20Elements/Note%20menu.md">Note menu</a> or in the context menu of the <a class="reference-link" href="../UI%20Elements/Note%20Tree.md">Note Tree</a>. This opens the same print preview, with _Save as PDF_ selected instead of the default printer.
*   Alternatively, printing can be triggered from a [keyboard shortcut](../Keyboard%20Shortcuts.md) (unassigned by default) or through the [command palette](../Navigation/Jump%20to%20%26%20command%20palette.md).

This will trigger the print preview screen next.

### Print preview & print options

The print preview dialog allows the following printing options to be adjusted:

*   The printer to use
    *   _Save as PDF_ generates a PDF that is structured (maintains a table of contents, keeps the text selectable). Prefer this over other virtual PDF printers that ship with the operating system.
*   Page orientation: _Portrait_ (default) or _Landscape_.
*   Page size
*   Scale the entire content from 10% to 200% to improve the fit within the page.
*   Margins, which can be removed completely or adjusted individually for all the four edges.
*   Print only a subset of pages. Individual page numbers are separated by colons and hyphen-based ranges are supported (e.g. 3-5 for pages 3 to 5).

Additional interaction:

*   _Print using system dialog_ allows setting more options that are otherwise not available in Trilium.

If the note cannot be rendered with the current options, or stops making progress for 30 seconds, the preview is replaced by an error message. Adjust the options to try again.

> [!NOTE]
> Most of the options here (except printer & which pages to print) are managed at note level through <a class="reference-link" href="../../Advanced%20Usage/Attributes.md">Attributes</a> (such as `#printLandscape`, `#printPageSize`, `#printScale`, `#printMargins`).
> 
> This means that the print settings will be restored when printing the same note. There are no default settings that can be configured for all the notes, but this can be achieved via [inheritable attributes](../../Advanced%20Usage/Attributes/Attribute%20Inheritance.md).

## Printing on the browser

This feature allows printing of notes. It works on both the desktop client, but also on the web.

To print a note, click the <a class="reference-link" href="../UI%20Elements/Note%20menu.md">Note menu</a> and select _Print/export to PDF…_. Depending on the size and type of the note, this can take up to a few seconds. Afterwards you will be redirected to the system/browser printing dialog.

### On iPhone and iPad

Browsers on iPhone and iPad can only print the whole page, so printing works differently there. Your changes are saved first, then the note's print page replaces the app in the same tab and the system print sheet opens on its own. To save a PDF, use the share button in the print sheet.

The print page has two buttons at the top, which do not appear on paper:

*   _Back to the note_ returns to the app.
*   _Print_ opens the print sheet again, once the note has rendered.

If the note cannot be printed, or a collection leaves some of its notes out, the reason shows under these buttons. If a note has not finished saving, Trilium stays on the note and asks you to wait. A protected note prints only while its protected session is open.

Page numbers and the top and bottom margins come from the system on these devices, so they cannot be set from Trilium.

## Reporting issues with the rendering

Should you encounter any visual issues in the resulting PDF file (e.g. a table does not fit properly, there is cut off text, etc.) feel free to [report the issue](../../Troubleshooting/Reporting%20issues.md). In this case, it's best to offer a sample note (click on the <span class="tn-icon cke cke-three-vertical-dots"></span> button, select _Export_ → _This note & subnotes_ → _Text as HTML_). Make sure not to accidentally leak any personal information.

Consider adjusting font sizes and using [page breaks](../../Note%20Types/Text/Insert%20buttons.md) to work around the layout.

> [!TIP]
> Although direct export as PDF is not available in the browser version of the application, it's still possible to generate a PDF by selecting the _Print_ option instead and selecting “Save to PDF” as the printer (depending on the browser). Generally, Mozilla Firefox has better printing capabilities.

### Automatic opening of the file

When the PDF is exported, it is automatically opened with the system default application for easy preview.

Note that if you are using Linux with the GNOME desktop environment, sometimes the default application might seem incorrect (such as opening in GIMP). This is because it uses Gnome's “Recommended applications” list.

To solve this, you can change the recommended application for PDFs via this command line. First, list the available applications via `gio mime application/pdf` and then set the desired one. For example to use GNOME's Evince:

```
gio mime application/pdf
```

## Printing multiple notes

Since v0.100.0, it is possible to print more than one note at the time by using <a class="reference-link" href="../../Collections.md">Collections</a>:

1.  First create a collection.
2.  Configure it to use <a class="reference-link" href="../../Collections/List%20View.md">List View</a>.
3.  Print the collection note normally.

The resulting collection will contain all the children of the collection, while maintaining the hierarchy.

> [!NOTE]
> Not all note types are supported when printing or exporting to PDF. When an unsupported note is encountered, it is skipped. At the end, if any of the notes were skipped, a message will be displayed with the possibility of viewing the full list of skipped notes. The same limitations as the ones described in _Constraints & limitations_ apply.

## Keyboard shortcut

It's possible to trigger both printing and export as PDF from the keyboard by going to _Keyboard shortcuts_ in <a class="reference-link" href="../UI%20Elements/Options.md">Options</a> and assigning a key combination for:

*   _Print Active Note_
*   _Export Active Note as PDF_

## Constraints & limitations

Not all <a class="reference-link" href="../../Note%20Types.md">Note Types</a> are supported when printing, in which case the _Print_ and _Export as PDF_ options will be disabled.

*   For <a class="reference-link" href="../../Note%20Types/Text.md">Text</a> notes, font, background and table colors are printed in the shades of light themes, whatever the current theme (see <a class="reference-link" href="../../Note%20Types/Text/General%20formatting.md">General formatting</a>).
*   The code blocks of <a class="reference-link" href="../../Note%20Types/Text.md">Text</a> and <a class="reference-link" href="../../Note%20Types/Markdown.md">Markdown</a> notes are printed with syntax highlighting, in the _Light theme_ of <a class="reference-link" href="../UI%20Elements/Options.md">Options</a> → _Text Notes_ → _Code Blocks_, whatever the current theme. The lines are numbered only if _Line numbers_ is turned on in the same section, and long lines are always wrapped.
*   <a class="reference-link" href="../../Note%20Types/Code.md">Code</a> notes are printed with syntax highlighting, in the _Light theme_ of <a class="reference-link" href="../UI%20Elements/Options.md">Options</a> → _Code Notes_ → _Appearance_, whatever the current theme. The lines are numbered unless _Code Notes_ → _Editor_ → _Line numbers_ is turned off.
*   A <a class="reference-link" href="../../Note%20Types/Render%20Note.md">Render Note</a> is printed as it is displayed, without running its script again, once its `~renderNote` relation is set.
*   A <a class="reference-link" href="../../Note%20Types/Handwriting.md">Handwriting</a> note is printed as it is shown, with sharp ink and selectable text: each of its pages on a page of the same size, or an infinite canvas on a single page the size of its content. The page orientation, scale and margins are not offered in the print preview; a printer fits the pages to the chosen paper size. See _Printing_ on that page.
*   For <a class="reference-link" href="../../Collections.md">Collections</a>, the following are supported:
    *   <a class="reference-link" href="../../Collections/List%20View.md">List View</a>, allowing to print multiple notes at once while preserving hierarchy (similar to a book).
    *   <a class="reference-link" href="../../Collections/Presentation.md">Presentation</a>, where each slide/sub-note is displayed.
        *   Each slide is printed on a page of its own and looks as it does in the presentation. _Save as PDF_ makes each page the size of the slide; a printer prints the slides in landscape on the chosen page size, scaled to fit. The page orientation, scale and margins are not offered in the print preview.
        *   Most note types are supported, especially the ones that have an image representation such as <a class="reference-link" href="../../Note%20Types/Canvas.md">Canvas</a> and <a class="reference-link" href="../../Note%20Types/Mind%20Map.md">Mind Map</a>.
    *   <a class="reference-link" href="../../Collections/Table.md">Table</a>, where the table is rendered in a print-friendly way.
        *   Tables that are too complex (especially if they have multiple columns) might not fit properly, however tables with a large number of rows are supported thanks to pagination.
        *   Consider printing in landscape mode, or using `#printLandscape` if exporting to PDF.
    *   The rest of the collections are not supported, but we plan to add support for all the collection types at some point.
*   A <a class="reference-link" href="../Navigation/Search.md">saved search</a> prints its results as a list, in either the _Search preview_ or the _List_ view.
*   Using <a class="reference-link" href="../../Theme%20development/Custom%20app-wide%20CSS.md">Custom app-wide CSS</a> for printing is no longer supported, instead a custom `printCss` relation needs to be used (see below).

## Customizing the print CSS

As an advanced use case, it's possible to customize the CSS used for printing such as adjusting the fonts, sizes or margins. Note that <a class="reference-link" href="../../Theme%20development/Custom%20app-wide%20CSS.md">Custom app-wide CSS</a> will not work for printing.

To do so:

*   Create a CSS [code note](../../Note%20Types/Code.md).
*   On the note being printed, apply the `~printCss` relation to point to the newly created CSS code note.
*   To apply the CSS to multiple notes, consider using [inheritable attributes](../../Advanced%20Usage/Attributes/Attribute%20Inheritance.md) or <a class="reference-link" href="../../Advanced%20Usage/Templates.md">Templates</a>.

For example, to change the font of the document from the one defined by the theme or the user to a serif one:

```
body {
	--print-font-family: serif;
    --print-font-size: 11pt;
}
```

> [!IMPORTANT]
> When altering `--print-font-family`, make sure the change is done at `body` level and not `:root`, since otherwise it won't be picked up due to specificity rules.

To remark:

*   Multiple CSS notes can be add by using multiple `~printCss` relations.
*   If the note pointing to the `printCss` doesn't have the right note type or mime type, it will be ignored.
*   If migrating from a previous version where <a class="reference-link" href="../../Theme%20development/Custom%20app-wide%20CSS.md">Custom app-wide CSS</a>, there's no need for `@media print {`  since the style-sheet is used only for printing.

## Under the hood

Both printing and exporting as PDF use the same mechanism: a note is rendered individually in a separate webpage that is then sent to the browser or the Electron application either for printing or exporting as PDF.

The webpage that renders a single note can actually be accessed in a web browser. For example `http://localhost:8080/#root/WWRGzqHUfRln/RRZsE9Al8AIZ?ntxId=0o4fzk` becomes `http://localhost:8080/?print#root/WWRGzqHUfRln/RRZsE9Al8AIZ`.

Accessing the print note in a web browser allows for easy debugging to understand why a particular note doesn't render well. The mechanism for rendering is similar to the one used in <a class="reference-link" href="Note%20List.md">Note List</a>.
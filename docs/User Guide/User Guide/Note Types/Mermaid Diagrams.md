# Mermaid Diagrams
> [!TIP]
> For a quick understanding of the Mermaid syntax, see <a class="reference-link" href="Mermaid%20Diagrams/Syntax%20reference.dat">Syntax reference</a> (official documentation).

<figure class="image"><img style="aspect-ratio:1464/915;" src="Mermaid Diagrams_image.png" width="1464" height="915"></figure>

Trilium supports Mermaid, which adds support for various diagrams such as flowchart, sequence diagram, class diagram, state diagram, pie charts, etc., all using a text description of the chart instead of manually drawing the diagram.

This note type is a split view, meaning that both the source code and a preview of the document are displayed side-by-side. See <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20types%20with%20split%20view.md">Note types with split view</a> for more information.

## Sample diagrams

Starting with v0.103.0, Mermaid diagrams no longer start with a sample flowchart, but instead a pane at the bottom will show all the supported diagrams with sample code for each:

*   Simply click on any of the samples to apply it.
*   The pane will disappear as soon as something is typed in the code editor or a sample is selected. To make it appear again, simply remove the content of the note.

## Layouts

Depending on the chart being edited and user preference, there are two layouts supported by the Mermaid note type:

*   Horizontal, where the source code (editable part) is on the left side of the screen and the preview is to the right.
*   Vertical, where the source code is at the bottom of the screen and the preview is at the top.

It's possible to switch between the two layouts at any time by pressing the <span class="tn-icon bx bxs-dock-left"></span> icon in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20buttons.md">Note buttons</a>.

## Interaction

*   The source code of the diagram (in Mermaid format) is displayed on the left or bottom side of the note (depending on the layout).
    *   Changing the diagram code will refresh automatically the diagram.
    *   The front matter (the block between `---` lines at the start of the diagram, which holds its title and configuration) is highlighted as YAML, and so are the node properties of flowcharts and Kanban boards (such as `@{ shape: tool }`). Configuration directives (`%%{init: …}%%`) are highlighted apart from comments, and so are the accessibility title and description (`accTitle:` and `accDescr:`).
    *   <kbd>Ctrl</kbd>+<kbd>/</kbd> (Mac: <kbd>⌘</kbd>+<kbd>/</kbd>) comments out the current or selected lines with `%%`, or with `#` in the front matter. Pressing it again on commented lines removes the comment marker.
*   The preview of the diagram is displayed at the right or top side of the note (depending on the layout):
    *   There are dedicated buttons at the bottom-right of the preview to control the zoom in, zoom out or fit the diagram.
    *   The preview can be moved around by holding the left mouse button and dragging.
    *   Zooming can also be done by using the scroll wheel.
    *   The zoom and position on the preview will remain fixed as the diagram changes, to be able to work more easily with large diagrams.
    *   Double-clicking the preview resets the zoom/position.
    *   The preview can also be focused by clicking on it, case in which keyboard shortcuts can be used:
        *   <kbd>+</kbd> or <kbd>E</kbd> to zoom in, <kbd>-</kbd> or <kbd>Q</kbd> to zoom out.
        *   <kbd>/</kbd> to reset the zoom/position.
        *   Arrow keys or <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> to pan. Holding <kbd>Shift</kbd> pans faster.
*   The size of the source/preview panes can be adjusted by hovering over the border between them and dragging it with the mouse.
*   Whether long lines of the source wrap is set by _Word wrap_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a>, as for a <a class="reference-link" href="Code.md">Code</a> note.
*   In the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20buttons.md">Note buttons</a>:
    *   The source/preview can be laid out left-right (via <span class="tn-icon bx bxs-dock-left"></span>) or bottom-top (via <span class="tn-icon bx bxs-dock-bottom"></span>).
    *   Press the <span class="tn-icon bx bx-copy"></span> (_Copy image reference to the clipboard_) to be able to insert the image representation of the diagram into a text note. See <a class="reference-link" href="Text/Images/Image%20references.md">Image references</a> for more information.
*   To export the diagram, select _Export_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a> or in the context menu of the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a>:
    *   Select _SVG_ to download a scalable/vector rendering of the diagram. Can be used to present the diagram without degrading when zooming.
    *   Select _PNG_ to download a normal image (raster) of the diagram. Can be used to send the diagram in more traditional channels such as e-mail.
    *   Select _Mermaid Diagram_ to download its source as a `.mermaid` file.
    *   A diagram that is not open is drawn from its saved source, in the colors of the current theme.
*   The note can be marked as [read-only](../Basic%20Concepts%20and%20Features/Notes/Read-Only%20Notes.md), case in which it switches by default to the preview (although it can be switched back using the source/preview buttons) and the source is no longer editable.

## Icons in labels

Labels can show the solid icons of [Font Awesome 5](https://fontawesome.com/v5/search?o=r&m=free&s=solid), written as `fa:` followed by the name of the icon:

```
flowchart LR
  home[fa:fa-home Home] --> work[fa:fa-car Work]
```

The other Font Awesome icons (such as the brand icons, written as `fab:`) are shown as text.

## Theme of the diagram

A diagram is drawn in the colors of the current theme. To always draw it in a theme of its own, set one in the front matter at the start of the diagram:

```yaml
---
config:
  theme: forest
---
```

Trilium uses the `classic` theme for light themes and `classic-dark` for dark ones. Mermaid's own `default` and `dark` themes have different colors and shapes.

## Errors in the diagram

If there is an error in the source code, the error will be displayed in an information pane.

During the state of an error, the diagram will no longer be rendered and the previously working diagram will remain in the preview section.

## Diagrams in a text note

To show a diagram inside a <a class="reference-link" href="Text.md">Text</a> note instead of in a note of its own, insert one with the <span class="tn-icon cke cke-trilium-mermaid-insert"></span> _Mermaid diagram_ button of the <span class="tn-icon cke cke-plus"></span> _Insert_ menu. It has the same views, zoom and error display as a Mermaid note, and its source stays in the text note as a code block. See _Mermaid diagram_ in <a class="reference-link" href="Text/Insert%20buttons.md">Insert buttons</a>.
# Trilium Presentation Collections

A presentation is a collection view that shows each child note as a slide, using Reveal.js. The user presents it in full-screen from the note itself.

## Creating a presentation

1. Create a note of type `book` (`create_note` with type `book`). Its title is the title of the presentation.
2. Set the `viewType` label to `presentation` on it (`set_attribute` with type `label`, name `viewType`, value `presentation`).
3. Set the `subtreeHidden` label on it with an empty value. The presentation lists its slides in a sidebar, so a presentation made from the app hides them in the note tree too.
4. Optionally, pick a theme with the `presentation:theme` label (see _Themes_).

## Slides

- Every child note of the presentation is a slide, in the order of the children. Create the slides in the order they are presented.
- The children of a slide are **vertical slides** under it: the presenter reaches them with the down arrow, and the right arrow skips them. Use them for details, examples or an appendix that can be skipped. Children deeper than that are ignored.
- A slide is 1280 × 720 pixels (16:9). Content larger than the slide is zoomed out until it fits, text included, so a crowded slide ends up with small text. Split the content over several slides instead.
- **The note title is not shown on the slide.** Only the content is. Start each text slide with its own heading, and give the note a short title as well: it is what the user sees in links and searches.

## Slide types

Pick the note type of a slide by what it shows:

| Slide should show | Child note type |
|---|---|
| A title, text, a list, a table | `text` (Markdown content) |
| A diagram alone | `mermaid` |
| Code | `code` with the matching mime type; it fills the width of the slide |
| A web page | `webView` (content is the `https://` address); it covers the whole slide |
| A Kanban board or a table of notes | `book` with `viewType` `board` or `table`; its children are its cards or rows, not vertical slides |

A text slide can hold a diagram next to its text: put a fenced ` ```mermaid ` block in its Markdown. Prefer this over a separate `mermaid` slide when the diagram needs a heading or a line of explanation.

Do not create `canvas` slides: their content is Excalidraw JSON that the user draws by hand.

## Text on a slide

- Headings are centered; paragraphs and lists are aligned to the left.
- `#` is the largest heading; use it for the title slide and section slides, and `##` for the heading of an ordinary slide.
- Bold, italic, links, tables and code blocks keep their formatting.
- A text slide shows the content of the note only: no title bar, no page number.

## Themes

Set `presentation:theme` on the presentation note to one of these values. Without it, the theme is `white`.

| Light backgrounds | Dark backgrounds |
|---|---|
| `white`, `white-contrast`, `beige`, `serif`, `simple`, `solarized`, `sky` | `black`, `black-contrast`, `moon`, `dracula`, `blood`, `league`, `night` |

Pick one that suits the subject and the audience, and tell the user they can change it under the collection's properties.

## Slide backgrounds

The `slide:background` label on a slide note sets its background: a hex color (`#283b95`) or a CSS gradient (`linear-gradient(to bottom, #283b95, #17b2c3)`). Use it sparingly, for a title or section slide, and keep the text readable: on a light theme, a dark background needs light text, which the theme does not provide.

## Writing a good presentation

- **One idea per slide.** A heading that states the point, then at most five or six short bullets, or a diagram and a sentence.
- **Start with a title slide**: the title as a `#` heading and one line saying what the presentation is about. For a longer deck, follow it with a short agenda.
- **Headings state the message**, not the topic: "Builds take 40% less time", not "Build times".
- **Show structure with diagrams.** A process, an architecture or a comparison often reads better as a `mermaid` flowchart than as bullets.
- **Keep detail out of the main line.** Put supporting data, examples and backup slides in vertical slides under the slide they support.
- **End with a closing slide**: the conclusion, the decision or the next steps.
- Never prepend emojis to headings or titles.

## Turning a note into a presentation

When asked to make a presentation from existing notes, read them with `get_note_content` first. Build the outline before creating anything: one slide per main point, in the order of the argument, with the details as vertical slides. Write each slide in your own words, shorter than the source; a slide is not a page of the note.

## After creating it

Tell the user to open the presentation note to see the slides, and to press **F** or the _Start presentation_ button to present in full-screen. A text slide can be edited in place by double-clicking it.

# Publishing notes
Trilium allows you to publish selected notes as **publicly accessible** read-only documents. This feature is particularly useful for publishing content directly from your Trilium notes, making it accessible to others online.

This feature was previously called _Sharing_. The addresses of published notes still start with `/share/`, and the attributes that configure them still start with `share`.

On a server with <a class="reference-link" href="../Installation%20%26%20Setup/Server%20Installation/Multiple%20users.md">Multiple users</a>, only the user who created a note and administrators can publish or unpublish it. To let other users of the server read or edit a note, see <a class="reference-link" href="../Installation%20%26%20Setup/Server%20Installation/Multiple%20users/Giving%20access%20to%20notes.md">Giving access to notes</a>.

<figure class="image"><img style="aspect-ratio:1144/660;" src="Publishing notes_image.png" width="1144" height="660"></figure>

## Features, interaction and limitations

*   Searching by note title.
*   Light and dark mode, following the visitor's system setting by default, also while the page is open. The visitor can pick _Light_, _Dark_ or _System_ with the buttons at the top of the navigation pane; the choice is remembered by the browser.
*   A layout centered on wide screens, with the navigation tree and the table of contents at either side of the content, and a mobile-friendly layout on narrow ones. There, the navigation tree slides in from the menu button in the header, and lists the headings of the current page below its entry (at the top of the pane, for a page the tree does not show).
*   Collapsible tree with the same note icons as the application. It keeps the sections the visitor expanded and its scroll position while they move between the pages of the site, and shows the current note.
*   Customizable logo.
*   Quick navigation buttons (previous and next note).
*   Notes that hide their children from the tree with `#subtreeHidden` (such as a <a class="reference-link" href="../Collections/Kanban%20Board.md">Kanban Board</a>) show a badge counting them in place of listing them. The page of one of those children shows only that child below its parent, and the previous and next buttons skip them.
*   The subpages of a text or code note shown below its content as cards, as in the application. Each card shows the icon of the subpage and the start of its text (or its `#shareDescription`), or, for a subpage without text, links to its own first subpages. The cards can be hidden with `#hideChildrenOverview`.
*   Displaying the date of the last update of the note, written out in the application's language.
*   Marking the page with the application's language and its text direction, and the content of the note with its own [content language](../Note%20Types/Text/Content%20language%20%26%20Right-to-left%20support.md), for screen readers and right-to-left text.

### By note type

<table class="ck-table-resized">
    <colgroup>
        <col style="width:19.92%;">
        <col style="width:41.66%;">
        <col style="width:38.42%;">
    </colgroup>
    <thead>
        <tr>
            <th>&nbsp;</th>
            <th>Supported features</th>
            <th>Limitations</th>
        </tr>
    </thead>
    <tbody>
        <tr>
            <th><a class="reference-link" href="../Note%20Types/Text.md">Text</a></th>
            <td><ul><li>Table of contents, keeping the inline formatting of the headings, such as code or bold text.</li><li>A link next to each heading, shown while the pointer is over the heading. Clicking it shows the address of the section in the address bar of the browser and copies it, to share a link to the section.</li><li>Syntax highlight of code blocks, in the language selected for each block and in the colors of the VS Code light or dark theme, following the page's mode. For code blocks without a language, the language is guessed among the ones enabled in <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → <em>Code Notes</em>; a language not enabled there is not highlighted. The line numbers, the word wrapping and the tab width are the ones set for the block, or else the ones in <em>Text Notes</em> → <em>Code Blocks</em>.</li><li>A button in the top right corner of each code block, shown while the pointer is over the block, that copies its code. Pages opened over plain HTTP do not have it, since browsers allow copying to the clipboard only on secure (HTTPS) pages.</li><li>Rendering for math equations.</li><li><a href="../Note%20Types/Text/Include%20Note.md">Including notes</a> (only if the included notes are also published).</li><li>Drawing canvases, shown as pictures.</li><li>Mermaid diagrams in code blocks, drawn in the page's light or dark mode and redrawn when the visitor switches it.</li></ul></td>
            <td>&nbsp;</td>
        </tr>
        <tr>
            <th><a class="reference-link" href="../Note%20Types/Code.md">Code</a></th>
            <td><ul><li>Syntax highlight, in the language of the note and in the colors of the VS Code light or dark theme, following the page's mode. A language not enabled in&nbsp;<a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a>&nbsp;→ <em>Code Notes</em> is not highlighted. The lines are numbered unless <em>Line numbers</em> is turned off in the same section.</li></ul></td>
            <td>&nbsp;</td>
        </tr>
        <tr>
            <th><a class="reference-link" href="../Note%20Types/Saved%20Search.md">Saved Search</a></th>
            <td>Not supported.</td>
            <td>&nbsp;</td>
        </tr>
        <tr>
            <th><a class="reference-link" href="../Note%20Types/Relation%20Map.md">Relation Map</a></th>
            <td>Not supported.</td>
            <td>&nbsp;</td>
        </tr>
        <tr>
            <th><a class="reference-link" href="../Note%20Types/Note%20Map.md">Note Map</a></th>
            <td>Not supported.</td>
            <td>&nbsp;</td>
        </tr>
        <tr>
            <th><a class="reference-link" href="../Note%20Types/Render%20Note.md">Render Note</a></th>
            <td>Not supported.</td>
            <td>&nbsp;</td>
        </tr>
        <tr>
            <th><a class="reference-link" href="../Collections.md">Collections</a></th>
            <td><ul><li>The child notes are shown as cards, or as a list when the view type of the collection is <em>List</em>. Each shows its icon and the start of its text (or its <code>#shareDescription</code>), or, for a child note without text, links to its own first child notes.</li></ul></td>
            <td><ul><li>The calendar, table, board, geo map, dashboard and presentation view types are shown as in the app, but read-only.</li></ul></td>
        </tr>
        <tr>
            <th><a class="reference-link" href="../Note%20Types/Mermaid%20Diagrams.md">Mermaid Diagrams</a></th>
            <td><ul><li>The diagram is drawn in the page's light or dark mode and redrawn when the visitor switches it. In browsers with JavaScript disabled, the image saved when the note was last edited is shown instead, and the source of the diagram can be expanded below it.</li><li>The diagram fills the page and can be zoomed with the <span class="tn-icon bx bx-minus-circle"></span> and <span class="tn-icon bx bx-plus-circle"></span> buttons in its bottom corner or with the mouse wheel, between 50% and 1000% of its fitted size, and on touch screens by pinching. Clicking the percentage between the buttons, or double-clicking the diagram, shows it whole again. The diagram can be panned by dragging it.</li></ul></td>
            <td>&nbsp;</td>
        </tr>
        <tr>
            <th><a class="reference-link" href="../Note%20Types/Canvas.md">Canvas</a></th>
            <td><ul><li>The diagram is displayed as a vector image.</li></ul></td>
            <td><ul><li>No further interaction supported.</li></ul></td>
        </tr>
        <tr>
            <th><a class="reference-link" href="../Note%20Types/Web%20View.md">Web View</a></th>
            <td>Not supported.</td>
            <td>&nbsp;</td>
        </tr>
        <tr>
            <th><a class="reference-link" href="../Note%20Types/Mind%20Map.md">Mind Map</a></th>
            <td>The diagram is displayed as a vector image.</td>
            <td><ul><li>No further interaction supported.</li></ul></td>
        </tr>
        <tr>
            <th><a class="reference-link" href="../Collections/Geo%20Map.md">Geo Map</a></th>
            <td>Not supported.</td>
            <td>&nbsp;</td>
        </tr>
        <tr>
            <th><a class="reference-link" href="../Note%20Types/File.md">File</a></th>
            <td>A PDF is shown in a viewer and a video or audio file plays in the browser's player. Any other file can be downloaded.</td>
            <td><ul><li>No further interaction supported.</li></ul></td>
        </tr>
    </tbody>
</table>

While the publishing feature is powerful, it has some limitations:

*   **Static Note Tree**
*   **Protected Notes**: Cannot be published.
*   **Include Notes**: Not supported.

Some of these limitations may be addressed in future updates.

## Prerequisites

To use the publishing feature, you must have a <a class="reference-link" href="../Installation%20%26%20Setup/Server%20Installation.md">Server Installation</a> of Trilium. This is necessary because the notes will be hosted from the server.

## Publishing a note

1.  **Enable Publishing**: To publish a note, toggle the `Published` switch within the note's interface. Once publishing is enabled, an URL will appear, which you can click to access the published note.
    
    ![Publish Note](Publishing%20notes_share-single-note.png)
2.  **Access the Published Note**: The link provided will open the note in your browser. If your server is not configured with a public IP, the URL will refer to `localhost (127.0.0.1)`.

## Publishing a note subtree

When you publish a note, you actually publish the entire subtree of notes beneath it. If the note has child notes, they will also be included in the published content. For example, publishing the "Formatting" subtree will display a page with basic navigation for exploring all the notes within that subtree.

## Viewing and managing published notes

You can view a list of all published notes by clicking on _Advanced_ → _Published notes_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Global%20menu.md">Global menu</a>. This allows you to manage and navigate through all the notes you have made public.

## Security considerations

*   Published notes are available on the open internet and can be accessed by anyone with the URL unless the notes are password-protected.
*   The URL's randomness does not provide security, so it is crucial not to publish sensitive information through this feature.
*   Trilium takes precautions to protect your published instance from leaking information for unpublished notes, including opening a separate read-only connection to the <a class="reference-link" href="Database.md">Database</a>. Depending on your threat model, it might make more sense to use <a class="reference-link" href="Publishing%20notes/Exporting%20static%20HTML%20for%20web%20publishing.md">Exporting static HTML for web publishing</a> and use battle-tested web servers such as Nginx or Apache to serve static content.

### Password protection

To protect published notes with a username and password, you can use the `#shareCredentials` attribute. Add this label to the note with the format `#shareCredentials="username:password"`. To protect an entire subtree, make sure the label is [inheritable](Attributes/Attribute%20Inheritance.md).

A note behind credentials stays hidden from the pages that use it as a `~shareHtml` snippet or a `~shareTemplate`: a visitor who has not entered its credentials gets the page without the snippet, or with the default template.

After ten wrong credentials from one address within 15 minutes, the server refuses credentials from that address until the 15 minutes are over, even correct ones. Published notes without a password stay available to it. Credentials of another published note do not count as wrong. Since the limit applies per address, choose a password that is hard to guess.

## Advanced publishing options

### Customizing the appearance of published notes

The default design should be a good starting point, but you can customize it using your own CSS:

*   **Custom CSS**: Link a CSS <a class="reference-link" href="../Note%20Types/Code.md">Code</a> note to the published page by adding a `~shareCss` relation to the note. If you want this style to apply to the entire subtree, make the label inheritable. You can hide the CSS code note from the tree navigation by adding the `#shareHiddenFromTree` label.
*   **Omitting Default CSS**: For extensive styling changes, use the `#shareOmitDefaultCss` label to avoid conflicts with Trilium's [default stylesheet](../Basic%20Concepts%20and%20Features/Themes.md).

### Adding JavaScript

You can inject custom JavaScript into the published note using the `~shareJs` relation. This allows you to access note attributes or traverse the note tree using the `fetchNote()` API, which retrieves note data based on its ID.

### Adding custom HTML

You can inject custom HTML snippets into specific locations of the published page using the `~shareHtml` relation. The HTML note should contain the raw HTML content you want to inject, and you can control where it appears by adding the `#shareHtmlLocation` label to the HTML snippet note itself.

The `#shareHtmlLocation` label accepts values in the format `location:position`:

*   **Locations**: `head`, `body`, `content`
*   **Positions**: `start`, `end`

For example:

*   `#shareHtmlLocation=head:start` - Injects HTML at the beginning of the `<head>` section
*   `#shareHtmlLocation=head:end` - Injects HTML at the end of the `<head>` section (default)
*   `#shareHtmlLocation=body:start` - Injects HTML at the beginning of the `<body>` section
*   `#shareHtmlLocation=content:start` - Injects HTML at the beginning of the content area
*   `#shareHtmlLocation=content:end` - Injects HTML at the end of the content area

If no location is specified, the HTML will be injected at `content:end` by default.

Example:

```javascript
const currentNote = await fetchNote();
const parentNote = await fetchNote(currentNote.parentNoteIds[0]);

for (const attr of parentNote.attributes) {
    console.log(attr.type, attr.name, attr.value);
}
```

### Custom templates for published notes

To completely redesign the published pages, it is possible to create or use an existing [custom template](Publishing%20notes/Custom%20template%20for%20published%20notes.md).

### Creating human-readable URL aliases

Published notes typically have URLs like `http://domain.tld/share/knvU8aJy4dJ7`, where the last part is the note's ID. You can make these URLs more user-friendly by adding the `#shareAlias` label to individual notes (e.g., `#shareAlias=highlighting`). This will change the URL to `http://domain.tld/share/highlighting`. The URL with the note's ID keeps working and redirects to the alias.

**Important**:

1.  Ensure that aliases are unique. If several notes have the same alias, it opens the one whose label was changed the longest ago, and an alias that is the ID of a published note has no effect.
2.  Using slashes (`/`) within aliases to create subpaths is not supported.

> [!TIP]
> *   To easily identify pages that don't have a alias, run a <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Navigation/Search.md">Search</a> with `#!shareAlias`.
> *   To be able to enter the alias faster, consider using <a class="reference-link" href="Attributes/Promoted%20Attributes.md">Promoted Attributes</a> (for example `#label:shareAlias(inheritable)="promoted,alias=Slug,single,text"`).

### Setting a custom favicon

To customize the favicon for your published pages, create a relation `~shareFavicon` pointing to a file note containing the favicon (e.g., in `.ico` format).

### Publishing a note as the root

You can designate a specific note or folder as the root of your published content by adding the `#shareRoot` label. This note will be linked when visiting `[http://domain.tld/share](http://domain/share)`, making it easier to use Trilium as a fully-fledged website.

> [!TIP]
> Consider combining this with the `#shareIndex` label, which will display a list of all published notes.

### Displaying an index of published notes

When accessing a published note, the sub-notes will be displayed in a tree on the left. But since multiple note trees can be published, it might be useful to display a list of all the different published trees.

To do so, create a published text note and apply the `shareIndex` label. When viewed, the list of published roots will be displayed at the bottom of the note.

### Linking to an external website

Sometimes it's useful to include a link to an external website alongside your published notes — for example in the published navigation or in an index. To do so, add the `#shareExternalLink` label to a note, with the target URL as its value (e.g. `#shareExternalLink="https://example.com"`).

Any link pointing to this note will then redirect to the external website and open in a new browser tab, instead of opening the note's own published page. Opening the note's published URL by its ID also redirects to the external website. This applies to:

*   the listing produced by the `#shareIndex` label;
*   the navigation tree of the published site;
*   the "Subpages" list shown under a parent note;
*   inline links to this note from within other published notes.

The URL must be absolute and include the scheme (e.g. `https://`).

> [!NOTE]
> The note still exists in the published tree and its own page remains reachable by its direct URL — the label only changes how links to it behave.

## Attribute reference

<table class="ck-table-resized">
    <colgroup>
        <col style="width:18.38%;">
        <col style="width:81.62%;">
    </colgroup>
    <thead>
        <tr>
            <th>Attribute</th>
            <th>Description</th>
        </tr>
    </thead>
    <tbody>
        <tr>
            <td><code>#shareHiddenFromTree</code></td>
            <td>this note is hidden from the left navigation tree, from its parent's list of subpages, from published note maps and from the search of the published pages, but still accessible with its URL</td>
        </tr>
        <tr>
            <td><code>#shareExternalLink</code></td>
            <td>when a link points to this note (from the index of published notes, a subpage list, or an inline link in another published note), it redirects to the given external URL in a new tab instead of the note's published page. Value is the absolute URL, e.g. <code>https://example.com</code>.</td>
        </tr>
        <tr>
            <td><code>#shareAlias</code></td>
            <td>define an alias using which the note will be available under <code>https://your_trilium_host/share/[your_alias]</code></td>
        </tr>
        <tr>
            <td><code>#shareOmitDefaultCss</code></td>
            <td>the default CSS of the published page will be omitted. Use when you make extensive styling changes.</td>
        </tr>
        <tr>
            <td><code>#shareRoot</code></td>
            <td>marks note which is served on /share root.</td>
        </tr>
        <tr>
            <td><code>#shareDescription</code></td>
            <td>define text to be added to the HTML meta tag for description. It also describes the note in the list of subpages of its parent, in place of the start of its text.</td>
        </tr>
        <tr>
            <td><code>#shareRaw</code></td>
            <td>Note will be served in its raw format, without HTML wrapper. See also&nbsp;<a class="reference-link" href="Publishing%20notes/Serving%20directly%20the%20content%20of%20a%20note.md">Serving directly the content of a note</a>&nbsp;for an alternative method without setting an attribute.</td>
        </tr>
        <tr>
            <td><code>#shareDisallowRobotIndexing</code></td>
            <td><p>Indicates to web crawlers that the page should not be indexed of this note by:</p><ul><li>Setting the <code>X-Robots-Tag: noindex</code> HTTP header.</li><li>Setting the <code>noindex, follow</code> meta tag.</li></ul></td>
        </tr>
        <tr>
            <td><code>#shareCredentials</code></td>
            <td>require credentials to access this published note. Value is expected to be in format <code>username:password</code>. Don't forget to make this inheritable to apply to child-notes/images.</td>
        </tr>
        <tr>
            <td><code>#shareIndex</code></td>
            <td>Note with this label will list all roots of published notes.</td>
        </tr>
        <tr>
            <td><code>#shareHtmlLocation</code></td>
            <td>defines where custom HTML injected via <code>~shareHtml</code> relation should be placed. Applied to the HTML snippet note itself. Format: <code>location:position</code> where location is <code>head</code>, <code>body</code>, or <code>content</code> and position is <code>start</code> or <code>end</code>. Defaults to <code>content:end</code>.</td>
        </tr>
    </tbody>
</table>

### Customizing logo

It's possible to adjust the logo which is displayed above the navigation tree (in the header, on a narrow screen).

| Attribute | Description |
| --- | --- |
| `~shareLogo` | Relation set to an image to use as logo. The image must be part of the published tree (it can be hidden if needed). Without it, the logo is the icon of the published root note. |
| `#shareLogoWidth` | The width of the logo, as a number without unit. With `#shareLogoHeight`, it sets the proportions of the logo, which is shown 32 pixels wide. Default is `53`. |
| `#shareLogoHeight` | The height of the logo, as a number without unit. With `#shareLogoWidth`, it sets the proportions of the logo. Default is `40`. |
| `#shareRootLink` | URL to navigate to when the logo is pressed. |

### Customizing OpenGraph

A meta-property is left out of the page when its attribute is not set. Without an image, link previews use a small card.

| Attribute | Description |
| --- | --- |
| `#shareOpenGraphColor` | This adjusts the `theme-color` meta-property. |
| `#shareOpenGraphURL` | This adjusts the `og:url` and `twitter:url` meta-properties. It is also the address a relative `og:image` is completed with, so it should be the public address of the published site, such as `https://example.com/share/`. |
| `#shareOpenGraphDomain` | Adjusts the `twitter:domain` meta-property. |
| `#shareOpenGraphImage`   <br>`~shareOpenGraphImage` | Can be either a label with the address of an image, or a relation to an image <a class="reference-link" href="../Note%20Types/File.md">File</a>. This controls the `og:image` meta-property. Sites that show a preview of the link load the image from their own servers, so a relative address, which the relation always gives, is completed with `#shareOpenGraphURL`; without it, the image does not show in such previews. |

## Credits

Since v0.95.0, a new theme was introduced (and enabled by default) which greatly improves the visual aspect of the publishing feature, as well as its functionality (such as mobile support, dark/light mode, collapsible tree, etc.). This theme is an adaptation of the [Trilium Rocks!](https://github.com/zerebos/trilium.rocks) by [zerebos](https://github.com/zerebos).
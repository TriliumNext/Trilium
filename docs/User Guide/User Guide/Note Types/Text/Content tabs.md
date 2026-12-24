# Content tabs
Content tabs group several titled panels of content into one block that shows a single panel at a time. They suit content that comes in variants (such as installation steps for each operating system or the same snippet in several programming languages).

A tabs block consists of:

*   **A single row of tab titles**, above the panel or, when the tabs are aligned at the bottom, below it. The title of the panel that is showing is highlighted.
*   **The panel of the active tab.** A panel can hold any kind of content (including nested tabs blocks).

## Inserting a tabs block

*   In the formatting bar, go to _Insert_ → _Tabs_.
*   Alternatively, type `/tabs` and press <kbd>Enter</kbd>, as described in <a class="reference-link" href="Slash%20Commands.md">Slash Commands</a>.

A new block contains two tabs, named “Tab 1” and “Tab 2”. Any content that was selected prior to inserting the tabs will be moved into the first tab. The title of the first tab is selected, so typing replaces it.

## Scrolling through the titles

When the titles of a block do not fit on their row, a <span class="tn-icon bx bx-chevron-left"></span> button and a <span class="tn-icon bx bx-chevron-right"></span> button appear at its ends:

*   To scroll the titles, click one of the buttons. Holding a button down scrolls the titles continuously until it is released.
*   On a touch screen, the titles can also be swiped sideways.

Whenever another tab is shown (for example by clicking its title, by moving the cursor into it or by following a link to it), the row scrolls so that its whole title is visible. This works the same while editing, in read-only notes and on published pages.

## Editing tabs

*   To show a tab, click its title or move the cursor into it.
*   To move from a title into its panel, press <kbd>Enter</kbd>.
*   The label of a tab can be formatted just like normal text, including support for <a class="reference-link" href="Insert%20buttons/Icons.md">Icons</a>.

While the cursor is inside a tabs block, a toolbar appears above it with the following buttons:

*   <span class="tn-icon cke cke-plus"></span> _(Add tab)_ inserts a tab after the current one and selects its title.
*   <span class="tn-icon cke cke-remove"></span> _(Remove tab)_ removes the current tab. Removing the last tab removes the whole block.
*   <span class="tn-icon cke cke-chevron-right bx-flip-horizontal"></span> _(Move tab left)_ and <span class="tn-icon cke cke-chevron-right"></span> (_Move tab right)_ change the order of the tabs.
*   <span class="tn-icon cke cke-three-vertical-dots"></span> _(More actions)_ opens a menu with the actions of the toolbar and a few more.

The <span class="tn-icon cke cke-three-vertical-dots"></span> _More actions_ menu has the following entries:

*   _Add new tab_ inserts a tab after the current one, like the <span class="tn-icon cke cke-plus"></span> button.
*   _Copy reference to this tab_ copies a link to the current tab, as described below.
*   _Move tab right_ and _Move tab left_ change the order of the tabs.
*   _Tab alignment_ places the tab titles above the panel (_Align tabs at top_, the default) or below it (_Align tabs at bottom_).
*   _Delete tab_ removes the current tab, like the <span class="tn-icon cke cke-remove"></span> button.
*   _Delete all tabs_ removes the whole tabs block and leaves an empty paragraph in its place. In a tabs block nested inside another, only the inner block is removed.

The tab that is showing is not saved with the note: every tabs block opens on its first tab.

### Adding tabs

While the cursor is in a tab, either in its title or in its panel, you can use these key combinations:

*   <kbd>Ctrl</kbd> + <kbd>Enter</kbd>: Add a tab after the current one.
*   <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Enter</kbd>: Add a tab before the current one.

The new tab is shown and its title is selected, so typing replaces it.

<kbd>Ctrl</kbd> + <kbd>Enter</kbd> keeps its usual function on a link, in a to-do item and in the title of a collapsible block, and <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Enter</kbd> in a to-do item.

### Reordering tabs

While the cursor is in a tab, either in its title or in its panel, you can use these key combinations:

*   <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>Right</kbd>: Move the tab to the right.
*   <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>Left</kbd>: Move the tab to the left.
*   <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>Home</kbd>: Make it the first tab.
*   <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>End</kbd>: Make it the last tab.

## Moving content between tabs

To move content to another tab, select it in the panel, and then use these key combinations:

*   <kbd>Ctrl</kbd> + <kbd>Right</kbd>: Move to the tab on the right.
*   <kbd>Ctrl</kbd> + <kbd>Left</kbd>: Move to the tab on the left.
*   <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>End</kbd>: Move to the last tab.
*   <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Home</kbd>: Move to the first tab.

The tab that receives the content is shown, with the content still selected, so pressing the key again moves it on to the next tab. Paragraphs, list items, tables and other blocks move whole, even when only part of them is selected. Content moved to a tab on the left goes to the end of that tab, and content moved to a tab on the right goes to its start, so it keeps its place in the reading order.

Without a selection, or with a selection in a tab title, these keys keep their usual function: moving the cursor by word, or selecting up to the start or end of the tab.

When a tabs block and a <a class="reference-link" href="Multicolumn%20layout.md">Multicolumn layout</a> are nested in one another, the key combinations act on the one closest to the cursor.

## Reading tabs

In <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/Notes/Read-Only%20Notes.md">Read-Only Notes</a> and on [published pages](../../Advanced%20Usage/Publishing%20notes.md), tabs blocks work as tabs as well:

*   To show a tab, click its title, or focus it and press <kbd>Enter</kbd> or <kbd>Space</kbd>.
*   To move between the titles of a block, use the arrow keys, <kbd>Home</kbd> and <kbd>End</kbd>.

A tab without a title shows “Tab title” in place of one.

In read-only notes, a title too long for its tab fades out where it is cut off. To read the rest of it, swipe it sideways or drag it with the mouse.

## Linking to a tab

A link can point to a single tab, much like a link to a block (see <a class="reference-link" href="Block%20references.md">Block references</a>):

1.  Place the cursor in the tab, either in its title or in its panel.
2.  In the toolbar of the tabs block, open the <span class="tn-icon cke cke-three-vertical-dots"></span> _More actions_ menu and select _Copy reference to this tab_. Alternatively, right-click the text and select _Copy_ → _Copy link to this tab_. The tab flashes briefly.
3.  Go to the note where to insert the link and press <kbd>Ctrl</kbd>+<kbd>V</kbd>.

The link shows the title of the note, followed by the title of the tab. Clicking it opens the note, shows the tab and flashes it. As with any block reference, the link can be turned into an <a class="reference-link" href="Include%20Note.md">Include Note</a> that shows only that tab.

Links to a tab can be copied only from a note being edited. On a [published page](../../Advanced%20Usage/Publishing%20notes.md), such a link opens the whole note.

## Content in hidden tabs

Content inside a tab that is not showing is still reachable (both while editing and while reading). The tab that holds it is shown when:

*   searching the note with <kbd>Ctrl</kbd>+<kbd>F</kbd> highlights a match inside it;
*   a link points to an anchor or a block inside it (see <a class="reference-link" href="Anchors.md">Anchors</a> and <a class="reference-link" href="Block%20references.md">Block references</a>);
*   an entry of the <a class="reference-link" href="Table%20of%20contents.md">Table of contents</a> or the <a class="reference-link" href="Highlights%20list.md">Highlights list</a> points inside it;
*   on a published page, the address of the page points to a heading or an anchor inside it.

Tab titles are not headings, so they do not appear in the table of contents; headings inside a panel do.

## Printing and exporting

*   When printing or [exporting to PDF](../../Basic%20Concepts%20and%20Features/Notes/Printing%20%26%20Exporting%20as%20PDF.md), every tab is printed, one after another, each with its title above its panel, whatever the tab alignment.
*   Markdown export and import write tabs blocks in the content tabs syntax of Material for MkDocs, described in <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/Import%20%26%20Export/Markdown/Supported%20syntax.md">Supported syntax</a>. <a class="reference-link" href="../Markdown.md">Markdown</a> notes use the same syntax, show the blocks as tabs in their preview and insert them with `/tabs`. That syntax has no tab alignment, so tabs aligned at the bottom are exported as regular tabs.
*   Anywhere the tabs cannot work as tabs (such as an HTML export opened elsewhere), a tabs block reads as a sequence of titled sections.
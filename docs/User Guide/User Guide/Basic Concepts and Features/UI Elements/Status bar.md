# Status bar
The status bar displays information about the current note and allows changing settings related to it such as configuring the language or attributes.

## Layout and interaction

On the left side, the <a class="reference-link" href="Breadcrumb.md">Breadcrumb</a> is displayed which indicates the current note as well as its parent notes and allows for quick navigation throughout the hierarchy.

On the right side, specific sections will show depending on the type of the current note.

1.  For <a class="reference-link" href="../../Note%20Types/Code.md">Code</a> notes, the language mode of the note is indicated (e.g. JavaScript, plain text), as well as allowing easy switching to another mode.
    1.  Before it, the position of the cursor is shown as a line and a column, such as _Ln: 12 Col: 32_. It updates as the cursor moves. While text is selected, the number of selected characters follows, such as _Selected: 120_.
2.  For <a class="reference-link" href="../../Note%20Types/Text.md">Text</a> notes, the content language is displayed and can be changed, thus configuring the spell-check and the right-to-left support.
    1.  Note that this applies to the entire note and not the selection, unlike some text editors.
    2.  While <a class="reference-link" href="../../Note%20Types/Text/Vim%20mode.md">Vim mode</a> is turned on in the options, a _Vim_ badge turns it on or off for the note, followed by the current mode of Vim.
3.  For <a class="reference-link" href="../../Note%20Types/Text.md">Text</a>, <a class="reference-link" href="../../Note%20Types/Markdown.md">Markdown</a> and plain text notes, the number of words can be displayed, such as _30 words_. To turn this on, go to <a class="reference-link" href="Options.md">Options</a> → _Text Notes_ → _Features_ → _Word count_.
    1.  While text is selected, the number of selected words is displayed instead, such as _Selected: 2 words_.
    2.  Clicking it displays the number of characters, including the spaces. Clicking it again displays the words.
    3.  Embedded notes, diagrams and formulas are not counted.
4.  If a note is placed in multiple places in the tree (cloned), the number of the note paths will be displayed.
    1.  Clicking it opens a popup with the full list of note paths, from which the note can also be cloned to a new location. The same list is available in the sidebar's <a class="reference-link" href="Right%20Sidebar/Connections%20tab.md">Connections tab</a>.
5.  If a note has attachments, their number will be displayed. System attachments, which Trilium generates for itself (see <a class="reference-link" href="../Notes/Attachments.md">Attachments</a>), are not counted.
    1.  Clicking on it will reveal the list of attachments in a new tab.
6.  If a note is linked from other text notes (backlinks), the number of backlinks will be displayed.
    1.  Clicking on it opens a popup with the list of notes that link to this note, as well as an excerpt of where the note is referenced. The same list is available in the sidebar's <a class="reference-link" href="Right%20Sidebar/Connections%20tab.md">Connections tab</a>.

Regardless of note type, the following items will always be displayed if there is a note:

1.  Note info, which displays:
    1.  The creation/modification date of the note.
    2.  The type and MIME of the note.
    3.  The note ID.
    4.  An estimation of the note size of the note itself and its children.
    5.  A button to reveal the Similar notes in the sidebar's <a class="reference-link" href="Right%20Sidebar/Connections%20tab.md">Connections tab</a>.

> [!NOTE]
> When pressing a button which reveals the <a class="reference-link" href="Right%20Sidebar.md">Right Sidebar</a>, it has a specific behavior if the sidebar is hidden: the sidebar will be peeked instead of docked. Regardless the sidebar will be switched to the appropriate tab and the corresponding section will be highlighted.
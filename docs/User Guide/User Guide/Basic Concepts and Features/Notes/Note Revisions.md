# Note Revisions
<figure class="image"><img style="aspect-ratio:2089/1515;" src="Note Revisions_image.png" width="2089" height="1515"></figure>

Trilium supports seamless versioning of notes by storing snapshots ("revisions") of notes at regular intervals.

To display the revisions, press the <a class="reference-link" href="../UI%20Elements/Note%20menu.md">Note menu</a> and select _Note revisions…_ (<span class="tn-icon bx bx-history"></span>).

## Interaction

> [!NOTE]
> This documentation matches the redesign of the note revisions dialog on v0.103.0, older versions have a similar dialog but with some differences.

*   The full list of revisions are displayed on the left in reverse chronological order.
    *   The revisions are grouped by the date the revision was taken.
    *   This list does not contain the _current state_ of the note, so it is possible to have notes with no revisions/snapshots saved.
*   The icon of a revision indicates the _source_ of that revision (e.g. a <span class="tn-icon bx bx-save"></span> icon for a manually saved revision).
*   Pressing the <span class="tn-icon bx bx-dots-horizontal-rounded"></span> button on the top-right of the dialog displays multiple options, including:
    *   <span class="tn-icon bx bx-save"></span> Saving a new revision now.
    *   Checking the interval and limit for this note (see below).
    *   <span class="tn-icon bx bx-trash"></span> Deleting all the revisions of this note.
*   For supported notes (text, code, Mermaid diagrams), changes are highlighted. This behavior can be toggled via the _Highlight changes_ at the top of the dialog.
    *   The highlighted changes are relative to the **current state of the note**, not to the revision prior to this one.
    *   A revision that differs too much from the current note is shown without highlighting, under a notice.
*   Drawn notes (handwriting, canvas, mind maps and spreadsheets) show a picture of the revision instead.
*   For any given revision, the buttons on the top-right allow operating on it:
    *   <span class="tn-icon bx bx-trash"></span> Deleting the revision.
    *   <span class="tn-icon bx bx-download"></span> Downloading the revision locally.
    *   <span class="tn-icon bx bx-history"></span> Restoring the revision, which replaces the current content of the note with the one from the revision. Another revision is saved containing the current content of the note.

## Named revisions

Named revisions are a new feature of Trilium v0.103.0 which allows adding a short description of what the changes in the snapshot contain.

In the list of note revisions:

*   The name of the revision is displayed underneath the time of the revision in the sidebar, as well as at the top of the dialog where it is displayed in full.
*   Clicking on the <span class="tn-icon bx bx-edit-alt"></span> edit button near the name of the revision allows it to be changed.

To create a named revision, either:

*   Go to the <a class="reference-link" href="../UI%20Elements/Note%20menu.md">Note menu</a>, select _Note revisions…_ → _Save named revision…_ (<span class="tn-icon bx bx-purchase-tag"></span>), enter the name of revision and confirm.
*   Use the corresponding [keyboard shortcut](../Keyboard%20Shortcuts.md) or the <a class="reference-link" href="../Navigation/Jump%20to%20%26%20command%20palette.md">Jump to &amp; command palette</a> command with the same name.
*   Save a revision normally, and adjust the name afterwards from the note revision list.

## When revisions are saved

Revisions are saved:

*   Automatically at a fixed interval. This behavior can be configured (see below).
*   Manually, by:
    *   Going to the <a class="reference-link" href="../UI%20Elements/Note%20menu.md">Note menu</a> and selecting _Note revisions…_ → _Save revision_ (<span class="tn-icon bx bx-save"></span>).
    *   Using the _Force Save Revision_ [keyboard shortcut](../Keyboard%20Shortcuts.md).
    *   In the _Note Revisions_ dialog, pressing the <span class="tn-icon bx bx-dots-horizontal-rounded"></span> button in the top-right and selecting _Save a revision now_.

Additionally, revisions can also come from somewhere else, and this is indicated via the icon of the revision:

*   <span class="tn-icon bx bx-code-alt"></span> Generated externally, by <a class="reference-link" href="../../Advanced%20Usage/ETAPI%20(REST%20API).md">ETAPI (REST API)</a>.
*   <span class="tn-icon bx bx-bot"></span> A modification created by <a class="reference-link" href="../../AI.md">AI</a>.
*   <span class="tn-icon bx bx-history"></span> A revision is restored, causing the existing note content to be saved as a revision to prevent potential data loss.
*   <span class="tn-icon bx bx-git-compare"></span> Your unsaved changes, kept because they could not be saved into the note (see _Changes made elsewhere_ below).

#### Snapshot interval

Time interval of taking note snapshot is configurable in the Options → Other dialog. This provides a trade-off between more revisions and more data to store.

To turn off note versioning for a particular note (or sub-tree), add `disableVersioning` [label](../../Advanced%20Usage/Attributes.md) to the note.

#### Maximum revisions

The limit on the number of note snapshots can be configured in the Options → Other dialog. The note revision snapshot number limit refers to the maximum number of revisions that can be saved for each note. Where -1 means no limit, 0 means delete all revisions. You can set the maximum revisions for a single note through the `versioningLimit=X` label.

The note limit will not take effect immediately; it will only apply when the note is modified.

You can click the _Erase now_ button under _Erase excess revision snapshots_ to apply the changes immediately.

## Changes made elsewhere

If a note changes elsewhere while you edit it, for example in another window or on another device, Trilium asks which version to keep:

*   _Keep this version_ saves your changes. The other version is kept as a revision.
*   _Load the other version_ shows the other version. Your changes are kept as a revision.

If the note keeps no revisions, the version you don't choose is discarded.

Your changes are also kept as a revision if the note is converted to another type while you edit it, or if the blocks of an excerpt you edit are changed elsewhere and can no longer be edited apart. A revision that holds only the blocks of an excerpt cannot be restored, but you can copy it.
# Giving access to notes
On a server with <a class="reference-link" href="../Multiple%20users.md">Multiple users</a>, the owner of a note can give other users access to it, so that they can read it or work on it together. Access to a note also covers every note below it, including the ones added later.

This is not the same as [Publishing](../../../Advanced%20Usage/Publishing%20notes.md), which publishes notes to anyone with the link, without signing in.

## Giving access

1.  Open the _Access..._ dialog of the note in one of these ways:
    *   Right-click the note in the <a class="reference-link" href="../../../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> and select _Access..._ (see <a class="reference-link" href="../../../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree/Note%20tree%20contextual%20menu.md">Note tree contextual menu</a>).
    *   Open the <a class="reference-link" href="../../../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a> and select _Access..._.
2.  Under _Give access_, pick a user. Type a few letters of the name to narrow the list.
3.  Choose _Can view_ or _Can edit_, and select _Add_.

Changes in the dialog apply at once. Under _People with access_, the dialog lists the owner of the note, then everyone who has access to it:

*   To change what someone can do, choose _Can view_ or _Can edit_ on their row.
*   To take the access away, select the <span class="tn-icon bx bx-x"></span> button on their row.

A note that others have access to shows a <span class="tn-icon bx bx-group"></span> icon after its title in the tree. Hovering it lists who has access.

### Who can give access

*   Only the owner of a note and administrators see _Access..._. A note belongs to the user who created it.
*   Administrators already see every note, so they aren't offered in the list, and neither is the owner.
*   Access can't be given to _My notes_ as a whole, to the _Users_ note or to the notes of the system. To give access to many notes at once, put them in a note of their own and give access to that note.
*   [Publishing](../../../Advanced%20Usage/Publishing%20notes.md) a note is also up to its owner and administrators, and so is stopping it. Someone who _Can edit_ a note can't publish it, nor place it below a note that is already public. They also can't change the attributes that control how it is published (such as `#shareAlias` or `#shareCredentials`), or that make it the place where its owner's notes go (such as `#inbox` or `#calendarRoot`).

## Receiving access

A note someone gave you access to appears under _Shared with me_ at the top of your tree, together with the notes below it. Trilium updates the tree of everyone affected right away.

*   A note shared with you can't be [cloned](../../../Basic%20Concepts%20and%20Features/Notes/Cloning%20Notes.md) or moved among your own notes, because everything below a note belongs to its owner as well. To keep it at hand, bookmark it (see <a class="reference-link" href="../../../Basic%20Concepts%20and%20Features/Navigation/Bookmarks.md">Bookmarks</a>), or make a copy of your own with _Duplicate_.
*   With _Can edit_, you can clone and move notes within the shared note, except into a note that you or another user created there.
*   A note you create inside a shared note belongs to you, and so does a copy you make of a shared note with _Duplicate_, even of one shared with _Can view_. The owner of the shared note sees it and can edit it, as does everyone with access to the shared note, unless it's a script.
*   When your access is taken away, the shared note disappears from your tree, along with your bookmark of it. The notes you created inside it stay, under _Shared with me_.

With _Can view_, you can read the note and the notes below it, but not change them: they open as read-only, and Trilium refuses an edit of their title, content, attributes or attachments, and creating, moving or deleting notes inside them. With _Can edit_, you can do all of that, except change a [script](../Multiple%20users.md) that belongs to someone else.

Deleting a note also removes the <a class="reference-link" href="../../../Advanced%20Usage/Attributes/Relations.md">Relations</a> that other notes hold to it, including notes of other users that you can't see. Restoring the note from <a class="reference-link" href="../../../Basic%20Concepts%20and%20Features/UI%20Elements/Recent%20Changes.md">Recent Changes</a> brings them back. Only the notes you created yourself are listed there and can be restored.

For the other limitations, see _Limitations_ in <a class="reference-link" href="../Multiple%20users.md">Multiple users</a>.
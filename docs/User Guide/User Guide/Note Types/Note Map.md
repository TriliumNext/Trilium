# Note Map
<figure class="image image_resized" style="width:72.68%;"><img style="aspect-ratio:1311/1271;" src="Note Map_image.png" width="1311" height="1271"></figure>

A Note map is a note type which displays a standalone version of the feature of the same name: <a class="reference-link" href="../Advanced%20Usage/Note%20Map%20(Link%20map%2C%20Tree%20map).md">Note Map (Link map, Tree map)</a>. Consult that page for more information on how the note map works and what it displays.

Once created, the note map displays its root note in two views: the _Links_ between notes, and the _Hierarchy_ of its subtree. The links are those within the subtree, which _Linked notes_ in the <span class="tn-icon bx bx-dots-vertical-rounded"></span> menu can change to the notes around the root note. It opens on the links within the subtree.

## Root note

The root note defines the starting point of the graph, from which the relations and the hierarchy are derived from.

There are three possible root notes:

*   The default root note is the parent note of the note map.
*   To use the currently [hoisted note](../Basic%20Concepts%20and%20Features/Navigation/Note%20Hoisting.md) instead, set the `mapRootNoteId` label to `hoisted`.
*   To use a specific note instead, set `mapRootNoteId` to the <a class="reference-link" href="../Advanced%20Usage/Note%20ID.md">Note ID</a> of the desired note.

## Customization

The note map can be customized using the following <a class="reference-link" href="../Advanced%20Usage/Attributes/Labels.md">Labels</a>:

| Label | Description |
| --- | --- |
| `#mapIncludeRelation` | Comma-delimited relation names to include from the note map. |
| `#mapExcludeRelation` | Comma-delimited relation names to exclude from the note map. |
| `#mapType` | The view the map is drawn in: `rootLinks` for the links around the root note, `link` for the links within the subtree (the default) or `tree` for the hierarchy. It is also set by the buttons over the map. |
| `#mapDepth` | How many links the links view follows around the root note away from the root note, from `1` to `5` (`2` by default). It can also be set from the map itself, see <a class="reference-link" href="../Advanced%20Usage/Note%20Map%20(Link%20map%2C%20Tree%20map).md">Note Map (Link map, Tree map)</a>. |
| `#mapShowAllNotes` | Draws the map however many notes it holds, instead of asking first when there are more than 4,000. |
| `#mapRootNoteId` | The ID of the note the map roots from, or `hoisted`. See the root note section above for more information. |
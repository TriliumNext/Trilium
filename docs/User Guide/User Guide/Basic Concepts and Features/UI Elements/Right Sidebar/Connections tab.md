# Connections tab
<figure class="image image-style-align-right image_resized" style="width:33.35%;"><img style="aspect-ratio:490/1801;" src="Connections tab_image.png" width="490" height="1801"></figure>

The connections tab groups together all the information about the current note and how it relates to other notes, in four different sections.

> [!NOTE]
> It's generally best to keep only the desired sections expanded as each of the sections have to retrieve additional data that might not otherwise be needed. While collapsed, the sections do not retrieve any additional data.

## Link map

The link map shows the notes the current note links to and the notes that link to it, through links and [relations](../../../Advanced%20Usage/Attributes/Relations.md). Its place in the note tree plays no part, so its child notes are only shown if they are linked.

The map can also be expanded by pressing the <span class="tn-icon bx bx-expand-alt"></span> button in the top-right of the section. When expanded, the map is displayed in a separate dialog, which also shows the notes linked to those. Its _Depth_ setting in the <span class="tn-icon bx bx-dots-vertical-rounded"></span> menu sets how many links the map follows, in the dialog and in the sidebar, and the buttons in the top-left corner switch to the <span class="tn-icon bx bx-sitemap"></span> _Hierarchy_ of the note, while _Scope_ offers the links of the _Subtree_ instead, until you navigate to another note. Alternatively, all other sections can be collapsed, which will make the link map taller and the sidebar can be dragged to make for more lateral space.

The link map inside the sidebar is deliberately more compact in order to fit the space: the link strength and pin configuration buttons are not displayed here, and neither is the _Scope_ and _Depth_ menu: set them on the expanded map instead, and the sidebar uses the same setting for that note.

See also:

*   The <a class="reference-link" href="../../../Note%20Types/Note%20Map.md">Note Map</a> note type
*   <a class="reference-link" href="../../../Advanced%20Usage/Note%20Map%20(Link%20map%2C%20Tree%20map).md">Note Map (Link map, Tree map)</a> for more information on the concept as a whole.

## Note paths

The note paths section displays the locations in which the current note is [cloned](../../Notes/Cloning%20Notes.md). Each segment of the note path is clickable, in order to navigate to that note or clone. The root note is shown as its icon, the same as in the <a class="reference-link" href="../Breadcrumb.md">Breadcrumb</a>; hovering it shows its title.

A new clone can be created from the <span class="tn-icon bx bx-duplicate"></span> button at the top-right.

## Backlinks

Backlinks list the notes that refer to the current note, as well as a preview of the content where the reference to the note is made.

For more information, see <a class="reference-link" href="../../../Note%20Types/Text/Links/Backlinks.md">Backlinks</a>.

## Similar notes

Displays a list of notes that appear similar based on the content of the notes and their attributes. For more information, see <a class="reference-link" href="../../Navigation/Similar%20Notes.md">Similar Notes</a>.
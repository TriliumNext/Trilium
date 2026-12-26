# Note Map (Link map, Tree map)
Note map is a visualization of connections between notes. This provides an insight into a structure ("web") of notes.

A note map shows a note, its root, in two views:

*   **Links** shows the internal links and relations between notes. By default these are the notes linked to the root note and from it, up to a chosen number of links away. It can instead show the links between the notes of the subtree of the root note.
*   **Hierarchy** shows the tree of notes under the root note.

## Accessing the note map

The note map comes into multiple flavors:

*   The link map of the current note is available in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar/Connections%20tab.md">Connections tab</a> in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar.md">Right Sidebar</a>, in the _Link Map_ section.
    *   The note map of the current note, with both views, opens in a popup from the expand button of that section, or from <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a> → _Note map_.
*   To display a note map in full screen, there is a [dedicated note type](../Note%20Types/Note%20Map.md) with the same name.
*   To view the global note map (the note map of the root of the knowledge base, or of the [hoisted](../Basic%20Concepts%20and%20Features/Navigation/Note%20Hoisting.md) note), there is a dedicated _Global Note Map_ button in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Launch%20Bar.md">Launch Bar</a>.

## Terminology and structure

*   Each note is represented as a _node_ in the graph, with the title displayed underneath.
    *   When the map is zoomed out, the title can still be viewed by hovering over the node.
    *   The [icon and color](../Basic%20Concepts%20and%20Features/Notes/Note%20Icons%20%26%20Colors.md) of the note are respected.
*   The root node is the reference point for which the relations and hierarchical structure are displayed. It is drawn larger than the other nodes, in the accent color of the theme and with its title in bold. A root note with a color of its own keeps it, with a ring in the accent color around it.
    *   In the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar.md">Right Sidebar</a> and in the popup of the note menu, the root node is the current note.
    *   When using a dedicated <a class="reference-link" href="../Note%20Types/Note%20Map.md">Note Map</a> note, the root note can be either the parent note, the currently [hoisted](../Basic%20Concepts%20and%20Features/Navigation/Note%20Hoisting.md) note or a specific note. See the note type documentation for more information.

## Interaction

*   Nodes can be dragged around, but they will return to their original position once released.
    *   To have the notes remain in the same position as they were dragged, press the _Fix nodes_ button. The position of the notes is not saved, so it will return to normal once you navigate to another note or restart the application.
*   A map of 500 notes or more is arranged before it is shown, with the progress displayed meanwhile, instead of settling into place on screen. In such a map, a dragged node stays where it is released and the other nodes do not move to make room for it.
*   To see how smoothly a map draws (for example before reporting that it feels slow), press the <span class="tn-icon bx bx-dots-vertical-rounded"></span> button in the top-left corner of the map and turn on _Technical information_. A panel in the top-right corner then shows, twice a second, the frames per second at which the page is drawn and the time of the slowest frame, the time it takes to draw the map, the number of notes and relations in it, the zoom, and the size of the surface it is drawn on. It stays on until the application is reloaded, and is also shown in <a class="reference-link" href="../Note%20Types/Handwriting.md">Handwriting</a> notes.
*   When hovering over a node, the adjacent relations and nodes are highlighted.
*   The distance between nodes can be adjusted via the slider in the bottom-left. Similarly, this value is not saved.
*   To zoom, use the mouse wheel, pinch on a touch screen, or press the <span class="tn-icon bx bx-plus-circle"></span> and <span class="tn-icon bx bx-minus-circle"></span> buttons in the bottom-right corner.
    *   To bring the whole map back into view, press the <span class="tn-icon bx bx-scan"></span> _Fit to view_ button next to them.
    *   The zoom buttons are not shown on mobile, where pinching zooms instead. The _Fit to view_ button is always shown.
*   A map of more than 4,000 notes can slow down the application, so the map asks before drawing one. The buttons over the map remain available, so the map can first be narrowed down, for example with a lower _Depth_ or another view.
    *   To draw it once, press _Show map_. The question comes back after navigating to another note or changing the map.
    *   To always draw the map of this note, press _Always show_, which sets the `#mapShowAllNotes` label on the note. The button is not shown on a read-only note.
    *   The limit can also be turned off or back on with the _Note limit_ toggle in the <span class="tn-icon bx bx-dots-vertical-rounded"></span> menu in the top-left corner of the map. On a read-only note, the toggle applies only until you navigate to another note.
*   <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notes/Archived%20Notes.md">Archived Notes</a> are generally ignored by the note map in order to reduce clutter. There is one exception: if the root note is also archived, then all archived notes are displayed too.

## Views

The buttons in the top-left corner of the map switch between the two views:

*   The <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar.md">Right Sidebar</a> always shows the links of the notes directly linked to the current note.
*   The popup opens on the links of the notes around the current note, and keeps the view you choose until you navigate to another note.
*   A <a class="reference-link" href="../Note%20Types/Note%20Map.md">Note Map</a> note and the global note map open on the links within the subtree. The view you choose is saved in the `#mapType` label of the note (`rootLinks` for the links around the root, `link` for the links within the subtree, `tree` for the hierarchy); on a read-only note, it applies only until you navigate to another note.

### Links

The <span class="tn-icon bx bx-network-chart"></span> _Links_ view draws the notes connected through <a class="reference-link" href="../Note%20Types/Text/Links/Internal%20(reference)%20links.md">Internal (reference) links</a> and <a class="reference-link" href="Attributes/Relations.md">Relations</a>. Which notes it includes is set under _Scope_ in the <span class="tn-icon bx bx-dots-vertical-rounded"></span> menu in the top-left corner of the map: the _Linked notes_ around the root note, up to a chosen _Depth_, or the notes of its _Subtree_.

#### Notes around the root note

<img src="Note Map (Link map, Tree map)_image.png" width="1425" height="1093">

This shows the root note and the notes connected to it through <a class="reference-link" href="../Note%20Types/Text/Links/Internal%20(reference)%20links.md">Internal (reference) links</a> and <a class="reference-link" href="Attributes/Relations.md">Relations</a>, in either direction: the notes it links to and the notes that link to it. Its place in the note tree plays no part, so a child note is only shown if it is linked. Other note-taking applications call this view the local graph.

The map follows the links up to two links away from the root note (one link away in the sidebar). In a knowledge base with many links, a few hops can reach most of the notes, so the number of links the map follows can be adjusted:

*   To change it, press the <span class="tn-icon bx bx-dots-vertical-rounded"></span> button in the top-left corner of the map and select a value under _Depth_ (shown for the _Linked notes_ scope): _Directly linked_ for the notes one link away, or _Up to 2 links away_ to _Up to 5 links away_. In the sidebar, expand the map first.
*   The value is saved in the `#mapDepth` label of the note the map belongs to (the current note for the sidebar and the popup, the <a class="reference-link" href="../Note%20Types/Note%20Map.md">Note Map</a> note itself otherwise), so the map is drawn the same way the next time. On a read-only note, the value applies only until you navigate to another note.
*   In a static HTML export, the link map keeps the depth it was exported with, so the _Scope_ and _Depth_ settings are not shown.

#### Notes within the subtree

Selecting _Subtree_ under _Scope_ shows the notes of the subtree of the root note and the <a class="reference-link" href="../Note%20Types/Text/Links/Internal%20(reference)%20links.md">Internal (reference) links</a> and <a class="reference-link" href="Attributes/Relations.md">Relations</a> between them. Notes outside of the subtree are not shown, even when a note of the subtree links to them, and the notes without any link are shown as a cloud of unconnected dots.

### Hierarchy

The <span class="tn-icon bx bx-sitemap"></span> _Hierarchy_ view shows the hierarchy of the subtree of the root note:

<figure class="image"><img style="aspect-ratio:1420/1490;" src="1_Note Map (Link map, Tree map)_image.png" width="1420" height="1490"></figure>

## See also

*   Apart from the note map feature which can be accessed from any note, it is also possible to create a dedicated note which will display the relations in full screen. See <a class="reference-link" href="../Note%20Types/Note%20Map.md">Note Map</a> for more information.
*   <a class="reference-link" href="../Note%20Types/Relation%20Map.md">Relation Map</a> is a similar concept, with some differences:
    *   note map is automatically generated while relation map must be created manually
    *   relation map is a type of note while a link map is just virtual visualization
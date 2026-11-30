# Note Map (Link map, Tree map)
Note map is a visualization of connections between notes. This provides an insight into a structure ("web") of notes.

There are two types of note map:

*   Link Map, which shows relations between notes.
*   Note Map, which shows the hierarchical tree structure.

## Accessing the note map

The note map comes into multiple flavors:

*   The note map is available in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar/Connections%20tab.md">Connections tab</a> in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar.md">Right Sidebar</a>, in the _Note map_ section.
    *   It can also be accessed by going to <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a> → _Note map_, which will focus the sidebar at the right section.
*   To display a full-screen note map, there is a [dedicated note type](../Note%20Types/Note%20Map.md) with the same name.
*   To view the global note map (of all the notes in the knowledge base), there is a dedicated _Note map_ button in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Launch%20Bar.md">Launch Bar</a>.

## Terminology and structure

*   Each note is represented as a _node_ in the graph, with the title displayed underneath.
    *   When the map is zoomed out, the title can still be viewed by hovering over the node.
    *   The [icon and color](../Basic%20Concepts%20and%20Features/Notes/Note%20Icons%20%26%20Colors.md) of the note are respected.
*   The root node is the reference point for which the relations and hierarchical structure are displayed. It is drawn larger than the other nodes, in the accent color of the theme and with its title in bold. A root note with a color of its own keeps it, with a ring in the accent color around it.
    *   When accessing the note map through the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar.md">Right Sidebar</a>, the root node is the current note.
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
*   A map of more than 4,000 notes can slow down the application, so the map asks before drawing one. The buttons over the map remain available, so the map can first be narrowed down, for example with a lower _Depth_ or the other type of map.
    *   To draw it once, press _Show map_. The question comes back after navigating to another note or changing the map.
    *   To always draw the map of this note, press _Always show_, which sets the `#mapShowAllNotes` label on the note. The button is not shown on a read-only note.
    *   The limit can also be turned off or back on with the _Note limit_ toggle in the <span class="tn-icon bx bx-dots-vertical-rounded"></span> menu in the top-left corner of the map. On a read-only note, the toggle applies only until you navigate to another note.
*   <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notes/Archived%20Notes.md">Archived Notes</a> are generally ignored by the note map in order to reduce clutter. There is one exception: if the root note is also archived, then all archived notes are displayed too.

## Link Map

<img src="Note Map (Link map, Tree map)_image.png" width="1425" height="1093">

The link map is a visualization of links and <a class="reference-link" href="Attributes/Relations.md">Relations</a> incoming to and outgoing from a particular note.

The map indicates the following types of relations:

*   <a class="reference-link" href="../Note%20Types/Text/Links/Internal%20(reference)%20links.md">Internal (reference) links</a> between notes.
*   <a class="reference-link" href="Attributes/Relations.md">Relations</a>

The link map always shows the notes in the hierarchy of the root note. Notes outside of it are shown if they are up to two links away from the root note, in either direction. In a knowledge base with many links, a few hops can reach most of the notes, so the number of links the map follows can be adjusted:

*   To change it, press the <span class="tn-icon bx bx-dots-vertical-rounded"></span> button in the top-left corner of the map and select a value under _Linked notes_: _None_ to show only the hierarchy of the root note, _Directly linked_ for the notes one link away, or _Up to 2 links away_ to _Up to 5 links away_.
*   The value is saved in the `#mapDepth` label of the note, so the map is drawn the same way the next time the note is opened. On a read-only note, the value applies only until you navigate to another note.
*   In a static HTML export, the map keeps the depth it was exported with, so the _Depth_ menu is not shown.

The link map will also show unlinked notes that are part of the hierarchy as a cloud of unconnected dots. On the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar.md">Right Sidebar</a> deliberately omits this in order to save some space, but they will be revealed once the map is maximized.

## Tree Map

Shows hierarchical map of notes:

<figure class="image"><img style="aspect-ratio:1420/1490;" src="1_Note Map (Link map, Tree map)_image.png" width="1420" height="1490"></figure>

## See also

*   Apart from the note map feature which can be accessed from any note, it is also possible to create a dedicated note which will display the relations in full screen. See <a class="reference-link" href="../Note%20Types/Note%20Map.md">Note Map</a> for more information.
*   <a class="reference-link" href="../Note%20Types/Relation%20Map.md">Relation Map</a> is a similar concept, with some differences:
    *   note map is automatically generated while relation map must be created manually
    *   relation map is a type of note while a link map is just virtual visualization
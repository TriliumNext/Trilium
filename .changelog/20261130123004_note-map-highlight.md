---
type: highlight
title: Faster note maps
closes: [12855, 12515]
---

The [note map](https://docs.triliumnotes.org/user-guide/advanced-usage/note-map) now copes with large knowledge bases. A large map is arranged in a few seconds before it is shown, instead of animating slowly for a quarter of a minute, and panning and zooming it is much smoother.

*   The map in the sidebar is now the _Link Map_ of the current note: the notes directly linked to it and from it, whatever their place in the tree. The expanded map follows up to 2 links by default, which a _Linked notes_ entry in its menu changes per note. Its buttons switch to the _Subtree links_ between the notes under it or to its _Tree map_. The _Note map_ entry of the note menu opens that expanded map. Note map notes and the global note map offer the same three views of their root note, opening on the subtree links, and the launch bar button of the latter is now called _Global Note Map_.
*   The note the map is drawn around is larger, in the accent color of the theme and with its title in bold.
*   The map asks before drawing more than 4,000 notes, up from 1,000. A map over that limit keeps its buttons, so it can be narrowed down, and an _Always show_ button skips the warning for that note from then on.
*   A _Technical information_ toggle in the map's menu shows the frame rate and the size of the map, for reports of slow drawing.
*   The expanded note map of a text note fills its dialog, and in Firefox the map no longer flashes white while its pane is resized.

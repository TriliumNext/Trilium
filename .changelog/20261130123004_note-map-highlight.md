---
type: improvement
area: Performance
closes: [12855, 12515]
---

The [note map](https://docs.triliumnotes.org/user-guide/advanced-usage/note-map) now copes with large knowledge bases: a large map is arranged in a few seconds instead of a quarter of a minute, and panning and zooming it is much smoother.

*   The map in the sidebar is now the _Link Map_ of the current note, with the notes directly linked to it and from it, wherever they are in the tree. The expanded map can switch to the _Subtree links_ or the _Tree map_.
*   The map asks before drawing more than 4,000 notes, up from 1,000, and _Always show_ skips the question for that note.
*   The launch bar button of the global map is now called _Global Note Map_.

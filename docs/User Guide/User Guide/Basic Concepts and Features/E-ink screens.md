# E-ink screens
Trilium has a dedicated _E-ink mode_ for reading, organizing and handwriting notes on e-paper tablets and monitors, such as the Onyx Boox devices. It gives the entire app a crisp black-on-white look, with clear outlines in place of shadows and shades of gray, and removes the animations that make an e-paper screen flicker.

## Turning on the E-ink mode

To turn it on, go to <a class="reference-link" href="UI%20Elements/Options.md">Options</a> → _Appearance_ → _E-ink display_ and enable _E-ink mode_.

The setting is per device, so the same notes keep their effects on other screens. The mobile app turns the mode on by itself when installed on an Onyx Boox tablet, from its first setup screen; it can be turned off as usual.

## What the mode changes

*   The app is shown in a plain light theme with white surfaces, in place of the one chosen in <a class="reference-link" href="Themes.md">Themes</a>.
*   Transitions and animations, shadows and background effects are turned off at once, whatever the _Performance_ settings say. These settings are hidden while the mode is on.
*   The login page follows the mode as well.
*   On a phone-sized screen, a swipe from the left edge does not open the <a class="reference-link" href="UI%20Elements/Note%20Tree.md">Note Tree</a>, as the palm resting on that edge while writing would set it off. The _Note tree_ button at the start of the title row and the system back button still open it.

## Turning pages

Scrolling refreshes an e-paper screen many times, so a note or an AI chat that is longer than the screen shows two buttons in its bottom corner while the mode is on. They move it up or down by almost a whole screen at once, keeping the last lines in view.

<kbd>Page Up</kbd> and <kbd>Page Down</kbd> do the same while no text is being edited. In the mobile app on an Onyx Boox tablet, so do the page buttons of the tablet. Scrolling with a finger still works.

## Handwriting

In a <a class="reference-link" href="../Note%20Types/Handwriting.md">Handwriting</a> note laid out in pages, the area around the pages is white too, and each page has a black outline. The lines and dots of the paper are drawn in a solid gray.

In the mobile app on an Onyx Boox tablet, the tablet itself draws the ink while it is written, which shows well only while the E-ink mode is on.

## Trilium looks too small in the browser

The browser of an Onyx Boox tablet can scale whole pages by the text size of the system, so with a small text size the icons and the spacing of Trilium shrink as well. For example, the _Medium_ text size of the Note Air6 C shows Trilium at 85% of its normal size, and _Large_ shows it at 100%.

To fix it, raise the DPI of the browser in _EinkWise_, the display settings that the tablet keeps for each app, then reload Trilium. On the Note Air6 C with the _Medium_ text size, a DPI of 350 instead of 300 brings Trilium back to its normal size. The other apps and the screens of the tablet itself keep their size.

Choosing a larger text size in the settings of the tablet works as well, but it enlarges everything else too, including the Control Center.

If the <a class="reference-link" href="UI%20Elements/Launch%20Bar.md">Launch Bar</a> moves to the bottom of the screen, the page has become too narrow for the tablet layout: choose a slightly lower DPI or a smaller text size.
---
name: building-client-ui
description: Use when building or changing any UI in the Trilium client (`apps/client`) — a dialog, settings pane, form, toolbar, badge, link, dropdown, date or time field, date picker, calendar, animation, type widget, or a control floating over a note's content. Catalogues the froca-reactive hooks (useNoteProperty / useNoteLabel / useNoteBlob / useChildNotes / useTriliumOption / useNoteContext) and the `loadResults` filter each wires, the reusable Preact components under `apps/client/src/widgets/react/` (which to reach for instead of a hand-rolled `<input>`/`<button>`/`<a>`/pill), the month calendar, `DatePicker` and the date and time fields (`DateInput`, `TimeInput`), the motion and wheel primitives (`stepSpring`, `useViewZoom`, `useWheelSteps`), `Dropdown` menu vs `DropdownPanel`, the `OverlayControlGroup` / `OverlayToolbar` contract, Modal/LazyDialog wiring, and how to boot a login-free fixture to inspect computed styles. The home for client UI guidance that outgrows CLAUDE.md.
---

# Building client UI

The client is a Preact app (legacy widgets are jQuery `BasicWidget`s; new UI is Preact). Shared components live in `apps/client/src/widgets/react/`. **Always reuse them instead of writing raw HTML elements or a custom implementation** — every hand-rolled `<input>`, `<select>`, `<button>`, `<a>`, pill or overlay button is a second copy of styling, focus handling and accessibility that drifts.

The general styling rules (no inline styles, one `.css` file per component imported at the top, scope by root class + native CSS nesting, no CSS comments beyond a browser workaround, a value shared with another file or a stacking contract) are in the repo `CLAUDE.md`, as is where the mobile layout's phone and tablet rules go (`layouts/MobileLayout.phone.css` and `MobileLayout.tablet.css`, never `style.css`); this skill is about *which component* and *how to drive it*.

> **CLAUDE.md still foregrounds the jQuery widget lifecycle** (`doRenderBody` / `refreshWithNote` / `this.$widget`). That is for maintaining existing widgets. New UI is a `.tsx` component using the hooks below; reach for `useLegacyWidget` only to embed an existing jQuery widget into a Preact tree.

## Don't reinvent froca-reactive state

The most common mistake on this surface is writing `useState` + `server.get`/`froca` + a hand-rolled `entitiesReloaded` listener for something a **one-line hook already does** — with the right reload filter, the right echo-suppression, and the stale-request guard. `apps/client/src/widgets/react/hooks/` exports 79 `use*` hooks, one file per set of imports. Check the catalogue first: [references/hooks-catalog.md](references/hooks-catalog.md).

| You need… | Use | It already wires |
|---|---|---|
| a scalar `FNote` field (title, isProtected, type, mime) | `useNoteProperty(note, "title", componentId)` | `loadResults.isNoteReloaded(noteId, componentId)` |
| a label value (read/write) | `useNoteLabel` / `…Boolean` / `…Int` / `…WithDefault` / `…OptionalBool` | `getAttributeRows()` + `attributes.isAffecting(attr, note)` — handles inheritance and templates |
| a label the user named themselves | `useNoteLabelByName` | same; `useNoteLabel` delegates to it but types the name to the declared vocabulary |
| a relation (read/write, or resolve the target) | `useNoteRelation` / `useNoteRelationTarget` | the same attribute filter |
| note binary content / blob | `useNoteBlob(note, componentId, { reportLoadStateTo })` | `isNoteContentReloaded` + an explicit delete check + a requestId stale-guard |
| child notes / subtree | `useChildNotes(parentNoteId)` | `getBranchRows()` parent match + `frocaReloaded` |
| an `FNote` by id | `useNote` / `useNoteTitle` / `useNoteIcon` / `useNoteColorClass` | cache-first + the matching reload filter |
| a synced option (read/write) | `useTriliumOption` / `…Bool` / `…Int` / `…Json` / `useTriliumOptions` | `getOptionNames()` |
| the split's note context | `useNoteContext()` | setNoteContext / noteSwitched / frocaReloaded / hoisted / readOnly |
| the *active* (focused) context | `useActiveNoteContext()` | same, plus re-resolving notePath when the note is moved |
| read-only / temporarily-editable state | `useIsNoteReadOnly` / `useEffectiveReadOnly` | the `readOnly` label + `readOnlyTemporarilyDisabled` |
| editor autosave plumbing | `useEditorSpacedUpdate` / `useBlobEditorSpacedUpdate` | spaced-update + the provenance guard for #9614 |
| fullscreen state for an overlay button | `useFullscreen(element)` | the Fullscreen API + `fullscreenchange` |
| publish/consume cross-widget data | `useSetContextData` / `useGetContextData` | `contextDataChanged` |
| a raw Trilium event | `useTriliumEvent` / `useTriliumEvents` | registerHandler/removeHandler on `ParentComponent` |
| embed a legacy jQuery widget | `useLegacyWidget` | the `child()` / `render()` / `activeContextChanged` bridge |

## The `entitiesReloaded` filter taxonomy

If you genuinely must hand-write `useTriliumEvent("entitiesReloaded", ({ loadResults }) => …)`, pick the **right predicate** — the wrong one silently never fires:

| Changed | Predicate |
|---|---|
| note row or its attributes | `loadResults.isNoteReloaded(noteId, componentId)` |
| blob / content (**not** the note row) | `loadResults.isNoteContentReloaded(noteId, componentId)` |
| a label or relation | iterate `loadResults.getAttributeRows()`, keep `attributes.isAffecting(attr, note)` |
| children added/removed/moved | `loadResults.getBranchRows()` (match `parentNoteId`) |
| options | `loadResults.getOptionNames()` |
| the whole cache was swapped (e.g. protected session) | the separate `frocaReloaded` event — re-read `FNote` refs, the old ones are orphaned |

Three things people get wrong:

- **`isNoteReloaded` ≠ `isNoteContentReloaded`.** The note row/attributes and the blob are tracked in *separate* maps. Using one to refresh the other compiles, runs, and never updates.
- **Attribute ownership is not `attr.noteId === note.noteId`.** `attributes.isAffecting()` walks `getNotesToInheritAttributesFrom()` and, for inheritable attributes, `hasAncestor()` — so a naive id check misses inherited and templated attributes.
- **Pass `componentId`** when the same component both saves and listens. `isNoteReloaded`/`isNoteContentReloaded` skip the originating component, so without it the widget gets its own save echoed back and clobbers fresher user-typed input.

## Reusable component catalogue

Form controls:

- `FormTextBox` — text input with validation and controlled input handling; `FormTextBoxWithUnit` for a unit suffix (`mm`, `px`); `FormTextBoxWithPaste` for a paste button at its end. `FormTextArea`, `PasswordField`, `FormPasswordWithConfirmation` for their cases.
- `PasteButton` — the input action button that replaces a field's value with the clipboard text, fires an `input` event (`inputType: "insertFromPaste"`) so the field's own handler sees it, and selects the text. Place it in an `.input-group` after any `<input>` or `<textarea>`, passing the field's ref. It renders only where `canReadClipboardText()` (`services/clipboard_ext.ts`) says the clipboard can be read.
- `FormSelect` — dropdown/combobox taking an object array as data. `FormDropdownList` for a list of items with icons; `FormAutocomplete` / `NoteAutocomplete` for typeahead (the latter searches notes).
- `FormCheckbox`, `FormToggle`, `FormRadioGroup` / `FormInlineRadioGroup` — boolean and exclusive choices. `SegmentedChoice` is a row of buttons acting as one exclusive choice (use where a dropdown would hide the alternatives). `collapseOnMobile` shows it as a dropdown on a phone; `collapseWhenNarrow` also draws the dropdown and swaps the two by a container query while the nearest size container is at most 700px wide, so the host declares `container-type: inline-size` on the element whose width decides.
- `Slider` — range slider with label.
- `PreviewSlider` — a `Slider` with a preview of its value above it and the value beside it (`renderPreview(value)`, `formatValue`). The preview follows a drag and `onChange` runs once on release, so an option is written once. Inside a menu, wrap it in `FormListCustomItem`; a click on it leaves the menu open.
- `ColorPicker` — preset swatches plus the browser's native `<input type="color">`; value is a CSS color string, `onChange(null)` clears. It is a controlled, flat swatch row: wrap it in a `DropdownPanel` for a popover or use it inline; don't hand-roll a palette. `NoteColorPicker` is the note-bound variant that reads/writes the note's `color` label.
- `IconPicker` — boxicons picker.
- `TilePicker` — a grid of tiles, each a preview above a label, picking one value (`tiles`, `value`, `onChange`, `columns`). Use it for a choice the user recognizes by sight, such as the papers of a handwriting note; inside a menu, wrap it in `FormListCustomItem`, and it keeps Up and Down between its rows and hands them to the menu at its edges.
- `DatePicker`: the month calendar (see "Data grids and calendars") above buttons for today, tomorrow and the first day of next week, picking a day as `YYYY-MM-DD` (`value`, `onChange`). `onClear`, `onDone` and `onCancel` add their buttons; `minDate` and `maxDate`, with or without a time, disable what is outside them; `hasTime` adds the time columns (`time` and `onTimeChange` as `HH:mm`, and `isTimeRequired={false}` for an optional time: "--" in the hours and the minutes, a time once both have a value, and a clear button after the columns), beside the days or, with `isTimeSeparate`, as a part of their own behind a segmented button; `mode` (`rangeStart`, `rangeEnd`) with `startDate`, `endDate`, `startTime` and `endTime` picks one end of a range, and opens on the other end without a `value`; the default `single` mode marks a given range without limiting a click by it. Its header label goes up to the months and then the years, to reach a distant month. Use it inline, in a `DropdownPanel`, or in a menu row (`FormListCustomItem`), where its grid keeps Up and Down from the menu through `data-menu-keys` and a pick closes the menu; with `hasTime`, a pick waits for _Done_, so only _Done_ and _Cancel_ close it. In a popup, pass `enableScrollWheel`, as the attribute menu does, so that the wheel moves the month. For a value that the user can also type, use `DateInput`.
- `PickerColumn`: a column of values that scrolls up and down, the picked one in the center in bold under a band in the selected colors, three on each side fading toward the ends (`values`, `value` and `onChange` as indexes, `label`, `isLooping`). A click on a value, the keys of a `spinbutton` (Up, Down, Page Up, Page Down, Home, End) and, with `enableScrollWheel`, a notch of the wheel move it on `stepSpring`; the arrows at its ends step once and, held, run slowly for a second and then fast (`hasArrows={false}` leaves them out but keeps their room, so that the values line up with those of a column beside it, as in the AM/PM column of the month calendar); a finger drags it and a flick glides on to stop on a value. While a held arrow or a glide moves it fast (`isMovingFast()`), the band shows the value in the center without sliding it, so that it can be read; a move on the spring to a value slides, however fast. As the browser keeps `:hover` on a row that moves from under a still pointer, any move of the values turns the rows' hover off (`picker-column-scrolled`) until a mouse or a pen really moves while they rest (`pointerMoved()`), as `tn-menu-keyboard` does in a menu. Each value that the user moves to the center gives a tick (`vibrateTick()`); a new `value` moves it without one. `onChange` gets the value as soon as it is known, and the column shows it until `value` changes. `onRest` gets the value where a move of the user comes to rest, once: a held arrow once released, a glide once it stops; a new `value` reports nothing. `min` and `max` disable the values outside them: nothing stops on them, and a looping column stops at the two instead of turning. `emptyLabel` adds an entry for no value, such as "--", which `value` and `onChange` give as `undefined` and the limits never disable (`emptyValueText` names it for assistive technology). It comes right before the value at `loopStart` (0 by default: the value that a looping column reads from, where Home goes, End going to the value before it) while that value and the one before it can be picked, or else right before the first value that can be picked; when new limits move it, the column moves with it, so that the value in the center stays. Its rows carry `data-picker-empty` (the copy) instead of `data-picker-offset`, which stays the index of a value. Use it for any value picked by scrolling through a short list, as the time columns of the month calendar do; its colors, sizes and the weight of the picked value are the `--picker-column-*` variables, which `CalendarWidget.css` and the Next theme's `shell.css` set to the look of the selected day.
- `DateInput` and `TimeInput`: a text field for a date (`YYYY-MM-DD`, with `hasTime` `YYYY-MM-DDTHH:mm`) or a time of the day (`HH:mm`), on the user's clock rather than in UTC, with `DatePicker` or `TimePicker` in a dropdown that opens when the field takes the focus (a press, Tab, or `focus()` of a host), or by F4, Down and the button in the field. They read typed text in the format of the formatting locale (`parseDateText()`, `parseTimeText()` in `utils/date_text.ts`), and a time without AM or PM on the 24-hour clock. **The value is controlled, and only a commit reports it**: a commit (Enter, _Done_, the focus leaving, `commit()` on the handle) calls `onChange` when the value changed, and the host gives the new value back as `value` in the same update. A new `value` ends an edit; to show the same value again, as after a failed save, call `cancel()` on the handle (`dateInputRef` or `timeInputRef`, with `check()`, `commit()`, `cancel()` and `focus()`). Text that is not valid stays, with a message under the field and a custom validity that stops a form. Both take `isRequired`, `disabled`, `readOnly`, `id` (for a `<label for>`, so `OptionCardSection` and `FormGroup` bind their label as for any other control), `className`, `inputProps` (an `aria-label`, a `tabIndex`) and `inputRef`; `DateInput` takes `minDate`/`maxDate`, `isTimeRequired` (on by default with `hasTime`) and `mode` with `startDate`/`endDate` (its calendar marks the range, with the field's draft as its end, and a range mode accepts nothing past the other end), `TimeInput` takes `minTime`/`maxTime`. On mobile it is the same field, read-only, whose picker is a bottom sheet on a phone, where `DateInput` shows the calendar and the time as separate parts. With `hasDropdown={false}`, one `DatePicker` beside the fields edits several `DateInput`s, such as the two ends of a range: picks go through the handle (`pickDate()`, `pickTime()`), each field reports its draft and its check (`onDraftChange`, `onCheck`), and the host commits. Both are thin adapters over `PickerInput.tsx` (`usePickerField()`, `usePickerDropdown()` and the `PickerInput` view): a new kind of field is a `FieldKind` (how it reads, writes and checks its text, and its picks) and a picker, never another copy of the field. Every prop, the handles, the keys, the range recipe and the steps for a new kind: [references/date-time-inputs.md](references/date-time-inputs.md).
- `TimePicker`: the time columns of the month calendar (`CalendarTime`) above the picker buttons, without the calendar (`time` and `onTimeChange` as `HH:mm`, `minTime`, `maxTime`, `isTimeRequired={false}` for an optional time as in `DatePicker`, and `enableScrollWheel` in a popup); _Clear_, _Cancel_ and _Done_ show for the handlers given (`onClear`, `onCancel`, `onDone`). In a menu row, a move of a column leaves the menu open, and a button closes it.
- `PickerButtons`: the row of low-profile buttons below a picker, one tab stop, with Left and Right between the enabled buttons and Up to `onUp`, as `DatePicker` and `TimePicker` use it. Reuse it for the buttons of a new picker.
- `DurationPicker`: a duration in two `PickerColumn`s, the amount and its unit (`value` and `onChange` as a `PickedDuration`, `{ amount, unit }`): 1 to 60 minutes, 24 hours, 31 days or 12 months. A new unit keeps the amount, or sets the largest amount of the unit; the column of the amounts remounts for a new unit, so that it shows the new range at once. The names of the units follow the amount (`duration_picker.<unit>` with `count`), and a hidden list of every name gives their column the width of the longest. `units` picks the units it offers, in their order (all four by default), and `maxAmounts` disables the amounts above a limit of each unit and the units left without an amount, as for a longest duration. `getMaxAmount()`, `getLargestAmount()` (the largest amount within `maxAmounts`) and `getUnitName()` are exported for a host.
- `DurationInput`: a duration as one field: a number box (`type="number"`), a list of the units without its arrow, and a chevron. `DurationPicker` opens in a dropdown when the box takes the focus, as the picker of a `DateInput` does, through the same `usePickerDropdown()`: a focus that returns by itself keeps it closed, a click on the box or the chevron opens it, and a press on the list closes it, as the list opens in its place (F4 opens or closes it, Alt+Down also focuses the picker, Alt+Up closes it, Escape closes it before it closes a dialog, Enter closes it and goes on to the host, and Page Down and Page Up pick the next and the previous unit, going round past either end and skipping a unit without an amount). It takes `units`, `maxAmounts`, `disabled` and `label`, the accessible name. A typed amount and the amount after a change of unit are set within the largest amount of the unit in `maxAmounts`, which can be above the range of the picker (90 minutes for a reminder), or within the range of the picker for a unit that `maxAmounts` leaves out. The picker then shows its own largest amount and reports nothing by itself. A value outside these amounts shows as it is until it changes: the box clamps the text itself, as a `max` on it would rewrite such a value when the box loses the focus. On mobile, only the picker edits the field, so its ranges apply. Unlike `DateInput`, every change reports at once, with no commit. `id` binds the box to a `<label>`. On mobile, the field keeps its look, with the box read-only and the list `inert`, and a tap on it opens the picker, as a bottom sheet on a phone. In a dialog that is itself a bottom sheet, show `DurationPicker` alone, as the snooze dialog of reminders does (`dialogs/reminders/snooze_dialog.tsx`). `ReminderDurationInput` of `ReminderFields.tsx` is the adapter for a lead time or a snooze of a reminder.
- `FormGroup` — label + control + hint row for settings panes; `PropertySheet` for a whole sheet of them.
- `FormFileUpload`, `FileDropZone` — file input and drag-and-drop target.

Buttons and links:

- `Button` — the general button (also carries the tooltip for a *disabled* control via a wrapper, since a disabled `<button>` emits no pointer events). `ActionButton` — icon button with consistent styling. `SplitButton` — a button with its related actions in a `Dropdown` menu on a toggle beside it; its rows are `FormListItem`s.
- `Composer.tsx`: the pieces of a bar that the user types a new entry in, as the AI chat and the task list have: the `composer-card` class for its frame, `getComposerToggleProps()` for a `Dropdown` or `DropdownPanel` whose toggle is a compact combo box (icon, optional label, arrow), and `ComposerSubmitButton`, the round send button (`isStop` for the red stop). The bar keeps its own layout, its focus outline (`outline-color`) and the container query that collapses the labels.
- `HelpButton`, `HelpTooltipButton`, `HelpDropdown` — open in-app help pages; don't invent a new "?" affordance.
- A menu row's shortcut is `FormListItem`'s `keyboardShortcut` (an action's configured keys) or `shortcut` (literal text); never put keycaps into its label by hand.
- **Everything at a menu row's trailing edge is a `FormListItem` prop, never a child.** Children render inside the row's label, not in the row's flex layout, so an `Icon` or badge placed there sits right after the text, and `margin-inline-start: auto` can't push it to the edge. Use:
  - `checked` for the current choice: a trailing check when the row has an icon of its own, and in place of the icon when it has none; add `checkable` so a menu announces it as a checkbox row;
  - `trailingIcon` for any other end-of-row icon;
  - `keyboardShortcut` / `shortcut` for keys.

  The template dropdown once hand-placed a `bx-check` in its rows and it landed mid-row; specs find the real mark as `.menu-trailing-icon`.

**Never hand-roll `<a className="tn-link">`.** Which link component to reach for depends on what the link *is*:

| What the link does | Component |
| --- | --- |
| Runs an action, worded as a link rather than a button | `LinkButton` (`href="#"`, `onClick` or `triggerCommand`; already `role="button"` and Space-activated) |
| Goes to a note path with wording of your own — a summary sentence, "see the backup page" | `PageLink` (in `LinkButton.tsx`; suppresses the note preview, since text that already says what is there gains nothing from one) |
| Goes to a note, named by the note's own title | `NoteLink` (icon, color class, note path, hover preview) or `NewNoteLink` for the Preact-native variant |
| Opens a filesystem location in the OS file manager | `DirectoryLink` / `FileLink` (degrade to plain selectable text off Electron) |

A raw `<a>` is right only for an **external** URL, which no component covers: write it as `<a className="tn-link external" target="_blank" rel="noopener noreferrer">` (the theme appends the ↗ arrow from the `external` class or an `http(s)` href; `no-arrow` opts out). For a block of prose whose links come from elsewhere — rendered note content, a help page — put `use-tn-links` on the container instead of classing each anchor.

`no-tooltip-preview` is the class that keeps the note-hover preview away from a link into the note tree; `PageLink` and `NoteLink`'s `noPreview` set it for you, so it should rarely be written by hand.

Display and layout:

- `NoItems` — empty state placeholder with icon and message ("no results", "too many items", error states).
- `Badge` — colored pill/label with optional icon, tooltip and `onClick` (counts, status flags). Set its color through the `--color` CSS variable on a wrapper class, not inline styles; pass `outline` for a colored-border/transparent-fill variant. `BadgeWithDropdown` pairs a badge with a dropdown menu. Don't hand-roll pill/badge markup.
- `Chip` — one entry of a set, with a remove button. `NoteChips` — a set of notes as chips (icon and title, linking to the note), the first five then "+N more" revealing a page of 100 at a time; read-only unless given `onRemove`. Use it wherever a dialog shows "these notes" (the bulk actions and delete dialogs do) rather than a list of `NoteLink`s.
- `Alert`, `InfoBar`, `Admonition`, `ContentErrorMessage`, `RenderErrorCard` — inline notices and error surfaces of increasing weight.
- `StickyAdmonition` (in `Admonition.tsx`): an admonition for a message that must stay in view in a scrolling modal, such as the outcome of a save. As the first child of the modal body, it covers the body's padding and stays at the top while the body scrolls. The mail server check of the email channel dialog (`CheckResult` in `EmailDialog.tsx`) is the worked example.
- `Card` — a titled group of sections (filter-aware under `FilterProvider`). **Anything that scrolls inside a card** (a list, a set of chips, a log, a table with a `max-height`) goes in a `CardSection noPadding`, with the card's padding moved onto the scrolling element itself: `padding: var(--card-padding-block) var(--card-padding-inline)`. In a padded section the scroller stops short of the card's border, so scrolled content is cut off along an inset edge with an empty strip of padding between the cut and the border. `NoteChips` (`.tn-card-section.tn-no-padding > .note-chips`) is the worked example. `Collapsible` — animated, theme-styled expandable section with self-managed `initiallyExpanded`; `ExternallyControlledCollapsible` is the controlled variant (caller owns `expanded`/`setExpanded`).
- `ExpandableCardSection` — a row of a card that shows its child sections, nested a level deeper, only while expanded. It starts collapsed and is a button for the keyboard; use it for options that are rarely changed (the reminder form's _More options_).
- `TabStrip` — a row of icon-only tabs named by tooltips, heading a panel divided into groups.
- `SwipePages` — numbered pages that slide sideways on a spring when `page` changes, and, given `onSwipe`, that a finger swipes between on a touch screen, following it until it lifts (`min`/`max` end the sequence). Reuse it for any "previous / next" content a phone user would swipe; the month grid of `Calendar` (launch bar, `DatePicker`, `MonthCalendar`), a page per month, and its months view, a page per year, are the worked examples. With `min`, `max` and `isStacked`, every page stays drawn in one place, so the tallest sets the height and a page keeps its state out of view: the date and time parts of `DatePicker` with `isTimeSeparate` use it. `isInstant` shows a new page without a slide, for pages that are leaving in another transition. `SlidePages` is the keyframe slide between named steps, with no swipe.
- `Modal`, `WizardModal` — dialogs; `Popover` — a card anchored beside something, with an arrow pointing at it, as the calendar's event card (portaled to the body and placed by `placeFloating()`, so no scroll container clips it). `Modal`'s `bodyRef` gives the element of its body, the scroller of a `scrollable` modal.
- `Timeline`: items under sticky headers on a line with a dot and a time per item, such as the changes of each day in Recent changes (`groups` of `TimelineItem`s, `renderItem()` for the body, `dotClass` and `className` per item, `headingLevel` 6 in a dialog). For groups of dates, `getTimelineGroupKey()`, `formatTimelineGroupLabel()` and `formatTimelineTime()` give the key, the header and the time column of a day, a month or a year (`TimelineGrouping`): a month or a year shows the date with the time, and the `grouping` prop widens the time column for it. `formatTimelineTime()` takes a `timeZone` for an instant shown in another zone, as the list of reminders shows the reminder zone. `groupTimelineItems()` puts each key in one group, where it first appears, and `TimelineGroupingItems` draws the _Group by_ rows of a menu (`TIMELINE_GROUPINGS`, `getTimelineGroupingLabel()`); Recent changes and the list of reminders use both. It never scrolls by itself: its scroller (`scrollElementRef`, or the nearest ancestor that scrolls) needs a height that does not grow with it, and the component logs an error otherwise. Above 1,000 rows it draws only the rows near the view (`row_window.ts`, a Fenwick tree of the heights), keeps the view on its rows while they change height, and caps a list taller than the browser can scroll with a notice. One item is a tab stop: the arrow, Home, End and Page keys move between the items, Tab goes through the controls of a row, and `onActivate` gets Enter and a click that no control took. A control keeps the focus through a change of the data when it has an action name, `data-timeline-action`, which is also its Preact `key`. `onRangeChange` reports the items in view for a consumer that loads pages (`keepPositionAtStart` for pages that arrive before the first item), and `timelineRef.scrollToItem()` waits while a dialog is not shown yet; its `align` is `start`, `center`, `nearest` or a share of the view from 0 to 1, never under the stuck header. `isCollapsed` shows only the group headers, as buttons that the same keys move between, to find a group fast; Ctrl and the wheel down or a pinch collapse the groups with the group under the pointer in place, and a click on a header, Ctrl and the wheel up, a spread of two fingers or `scrollToItem()` expand them, with that header at the top. These switches call `onCollapsedChange` and hold until `isCollapsed` changes, as the calendar's `view` does; while collapsed, `onRangeChange` reports the items of the headers in view, so pages keep loading. The list of reminders has a button for it. On mobile, a scroll of the user that puts another header at the top, where it sticks, gives a tick (`vibrateTick()`); a move of the timeline itself gives none. Its look is the `--timeline-*` variables at the top of `Timeline.css`; a theme sets those and styles nothing.
- The item picker of `dialog.pickSingleItem()` (`dialogs/item_picker.tsx`: one item out of many, in groups, with or without search) also comes as `ItemPickerPopup`, a dropdown with an arrow below an element, which shows the same list as the dialog. A notification handler reaches it through `pickItemForAction()` of `notification_presses.ts`, which picks the dropdown or the dialog for the pressed button. A button becomes such a host through `useItemPickerHost(buttonRef)` of `item_picker.tsx`, which registers it and draws the popup (`ActionButton` hands over its element through `buttonRef`).
- `NotePath` (`react/NotePath.tsx`): the ancestors of a note, small and faded with arrows between them, as the search results show it; `useNoteAncestorsTitle(note)` gives the titles of its best path.
- `LoadingSpinner`, `LazyComponent`, `Icon`, `NoteList`, `SiblingNavigator`, `ImageViewer`, `CodeBlock`, `charts/DonutChart`, `charts/Treemap`.
- A third-party mark (an AI provider, an import source) is an `Icon` from the built-in `tn-brand` pack (`"tn-brand tn-brand-notion"`), not an imported SVG. A new mark is an SVG in `apps/icon-pack-builder/brand-icons/`, built with `pnpm --filter @triliumnext/icon-pack-builder start tn-brand`.

Motion, the wheel and keys (built for the month calendar, and generic):

- `useViewZoom(view, options)` (`view_zoom.ts`): zooms between views of one area when `view` changes, for content that a user drills into, level by level (`levels`). Going up a level, the lower view shrinks into its cell of the upper one (`getCell(upper)`) and fades out while the upper view fades in; going down, the reverse. The zoom is one position on a spring through all the levels, so a switch during a zoom, back or on to a further view, goes on from where it is without a jump, and a switch over two levels passes the view between them. It runs on `requestAnimationFrame`, reads the geometry once per level and writes only `transform` and `opacity`; with motion turned off, the view switches at once. It returns the views to render: the one shown and, during a zoom, the two that it is between. The caller's CSS makes every view fill the area, paints a lower view above a higher one (`z-index`), and gives each view `transform-origin: 0 0` and no `will-change`: a layer rastered at the smallest scale blurs as the view grows. The days, months and years of the month calendar are the worked example.
- `stepSpring()` and `isMotionDisabled()`, exported by `SwipePages.tsx`: the critically damped spring that `SwipePages` and `useViewZoom` run (about 300 ms, no bounce), and the check for the motion setting (the `motion-disabled` body class). Drive any other `requestAnimationFrame` animation with them, so it moves like the others and stops when motion is turned off.
- `vibrateTick()`, exported by `SwipePages.tsx` too: a pulse of 10 ms through `navigator.vibrate()`, which vibrates in Chrome on Android and in the Android app, never on iOS. Give it for each value, page or row that the user moves into place, and not for a move the host makes, as `PickerColumn`, the month calendar and `Timeline` on mobile do.
- `useWheelSteps(onStep)` (`zoom_pan.ts`): a `wheel` handler that calls `onStep` with 1 or -1 once per notch, for content that pages, such as the months of the calendar's days view and the years of its months view. The first event of a turn steps at once and a trackpad's small events add up to a notch; a sideways turn and a turn with Ctrl, which zooms, go to the browser. `toWheelPixels()` and `WHEEL_NOTCH_DELTA` there convert a `deltaY` in lines or pages, as Firefox reports it, to pixels.
- `useZoomSteps(getElement, onStep, getPinchDistance?)` (`zoom_pan.ts`): calls `onStep` with 1 to zoom out and -1 to zoom in, at the client point of the gesture, for content that switches between levels rather than scaling, such as the collapsed groups of `Timeline` and the views of the month calendar. It takes a notch of the wheel with Ctrl (how Chromium and Firefox report a trackpad pinch), a pinch of two fingers on a touch screen, through passive listeners and `touchmove` only while two fingers touch, and Safari's gesture events for a trackpad, and cancels the browser's zoom for them. The wheel listener is not passive, so it returns at once without Ctrl. A pinch steps for each quarter that the fingers close or spread, or, with `getPinchDistance()`, for each time their distance changes by that many px, so that one pinch can take several steps. It listens on the elements that the fingers touched, as a step can remove them, which ends the bubbling of their events. Give the content `touch-action: pan-x pan-y`, or a pinch also zooms the page and scrolls the content. `getZoomKeyStep(e)` gives the same steps for Ctrl+Minus and Ctrl+Plus.
- `useCapturedKeys(onKeyDown)` and `findCell(root, selector)` (`widgets/launch_bar/CalendarViews.tsx`): the first listens to keys on `window` in the capture phase, ahead of Bootstrap's handler for `.dropdown-menu` (see "Other floating surfaces"), for a grid of cells that can sit in a menu; the second finds the cell to focus, skipping the inert copy in a `SwipePages` page that is sliding out.
- In specs, `fakeFrames()` from `apps/client/src/test/dom_events.ts` queues the `requestAnimationFrame` callbacks for its `step()` to run 16 ms apart, as happy-dom runs frames in real time, after a synchronous spec has ended. `swipeOver()` there swipes a finger across `SwipePages`, and `stubVibration()` gives `navigator` the `vibrate()` that happy-dom lacks.

Data grids and calendars (outside `widgets/react/`, but equally generic):

- `Table` — `apps/client/src/widgets/collections/table/tabulator.tsx`, a [Tabulator](https://tabulator.info/) wrapper (`columns`, `data`, `events`, `modules`, `tabulatorRef`; typed via `TableProps<T>`). Decoupled from the note/collection model — use it for any grid (SQL console results, the collection table view). Never instantiate `tabulator-tables` directly. A cell editor of the collection table is a Preact component built by `wrapEditor()` in `columns.tsx`, which unmounts it once Tabulator takes it out of its cell; the editor of date and time cells (`DateTimeEditor`) is the worked example of a field with a dropdown in a cell.
- `Calendar` — `apps/client/src/widgets/collections/calendar/calendar.tsx`, a [FullCalendar](https://fullcalendar.io/) wrapper (any `CalendarOptions` plus `calendarRef`; typed via `CalendarProps`). Use it for any calendar rather than `@fullcalendar/core` directly.
- The month calendar: `Calendar`, the default export of `apps/client/src/widgets/launch_bar/Calendar.tsx`, shown by the launch bar and `DatePicker`; `MonthCalendar` there wraps it for scripts (`trilium:preact`), with dates as strings. Use it for any grid of days rather than a hand-rolled one; the FullCalendar `Calendar` above is for events. It shows the days of a month, always six weeks tall so that it keeps its height, and two more views: the months of the year and the years from 1000 to 9999 (`view`, `onViewChanged`). The years show 3 by 3 at once; `yearsGridSize` sets other odd sizes, as the launch bar's 5 by 5 in the desktop layout. `hasHeader` adds arrows around a label that goes up a view; `MonthCalendar` has it on by default. Backspace goes up a view as the label does, and Page Up and Page Down do what the arrows do from anywhere in the header or a grid; the tooltips of the label and the arrows name these keys. A zoom goes up or down a view on the same month, with a tick: a notch of the wheel with Ctrl (with or without `enableScrollWheel`), Ctrl+Minus and Ctrl+Plus with the focus in the calendar, or a pinch, which switches the view each time the fingers close or spread by 15% of the height of the views (22.5% on mobile), so 30% (45% on mobile) goes from the days to the years. The focus of a view starts on its active cell, or else on its first cell that is not disabled (in the years, the first visible one). `mode` picks one day (`single`) or an end of a range (`rangeStart`, `rangeEnd`, with `startDate` and `endDate`), and a range mode disables the days, the months and the years past its other end. Every mode marks the range of `startDate` and `endDate`. The keys, the header's arrows, a swipe and, with `enableScrollWheel`, the wheel move to another month or year, and `onMonthChanged` receives each move; a notch moves the focus from a day to the same day of the new month, as Page Up and Page Down do. `enableScrollWheel` also turns on the wheel of the time columns. It is off by default, so that a calendar on a page that scrolls leaves the wheel to the page; the launch bar's calendar and the attribute menu's `DatePicker`, which open in popups, turn it on. The years view scrolls natively under the wheel either way. `markDayNotes` underlines the days that have a day note. `onPeriodContextMenu` gets a right-click or a long press on a day, a month or a year, whichever the view shows, as a `CalendarPeriod` (`unit`, `value` as `YYYY-MM-DD`, `YYYY-MM` or `YYYY`, and the `notePath` of a day note), and one on the header label for the month or the year that it names, with `isHeaderLabel` set; the launch bar's calendar opens its context menu from it (`calendar_context_menu.ts`), which on the label also selects today and goes back to the selected day. A step to another month or year gives a tick, as does each row of years that a scroll brings to the top; a pick in the months or the years view does not. `hasTime` adds `PickerColumn`s beside the days for the hours, the minutes and AM or PM (`time`, or `startTime` and `endTime` in a range, and `onTimeChanged`, as `HH:mm`; `is24HourClock`). The columns are as tall as the days of `DatePicker`: their default font size (88.3% in `CalendarWidget.css`) makes their nine rows of 2em that tall in each theme, and beside a calendar `useFitTimeColumns()` sets the font size that fits that calendar exactly, as every size of a `PickerColumn` is in `em`; the phone's bottom sheet keeps larger columns. In a range, the columns pick the time of the end that the mode picks, and a new mode slides them to the time of the other end; on the day of the other end, they disable the times past it, and a click on that day moves the time into the range. With `isTimeRequired={false}`, the hours and the minutes have a "--" entry (`emptyLabel`), which a missing time shows; `CalendarTime` keeps an hour or a minute picked alone until its `timeKey` (the mode) changes, reports a time once both have a value and `undefined` when either goes back to "--", slides the minutes from "--" to 00 (or the first minute within the limits) once the hours stop on a value (`onRest`), and adds an X after the last column that clears the time. Without an hour, the minutes are those of any hour within the limits. On a 12-hour clock the hours read from 1 to 12 (`loopStart={1}`), so "--" is between 12 and 1, while their list keeps the order of AM and PM, 12 to 11, so that limits stay a range of indexes. The clock and the names of AM and PM default to the formatting locale's, through `isTwelveHourClock()` and `getDayPeriodNames()` in `utils/formatters.ts`.

Overlays over a note's content — `OverlayControlGroup`, `OverlayToolbar`, `OverlayPanel` — see the dedicated section below.

Two rules that apply to all of them:

- **Do not use Bootstrap utility classes** (`form-control-sm`, `form-select-sm`, `input-group`, …) on these components — they manage their own styling. Adjust sizing or layout through the component's props or its CSS custom properties, not Bootstrap overrides.
- Before adding a prop or a variant, read the component's own doc comment; most already have the variant (outline badge, controlled collapsible, popover-wrapped picker).

## Dropdowns: menus and panels

Both kinds of dropdown share a toggle and open in a `Popup` portaled onto `<body>`, placed by Floating UI, so an ancestor's `overflow`, `transform` or `filter` never clips, displaces or flattens them. Which one to use depends on what opens:

- **`Dropdown`** opens a **menu** (`Menu`). Its rows are `FormListItem`, `FormDropdownSubmenu`, `FormListHeader`, `FormDropdownDivider` and `FormListCustomItem`; the menu takes focus and moves between them with the arrow keys, Home/End and typeahead, and tells assistive technology it is a menu. It caps its height to the viewport and scrolls in `.tn-menu-scroll`, while its backdrop blur stays on the frame's `::before`, so it is frosted everywhere.
- **`DropdownPanel`** opens anything else: a picker, a form, a list of links, help text. Its fields keep their keys; Up and Down only move between `.dropdown-item`s, or, in a list that does not look like a menu, between the elements with `data-list-item`, such as the cards of the notification panel. Its blur, like a menu's, is on its `::before`, so its own frame must never scroll: for content that can outgrow the screen, pass **`scrollable`**, which caps the panel to the room it has and scrolls the content inside it.

A wrong pick fails quietly: a form in a `Dropdown` loses Up, Down, Tab and Escape to the menu, and a list of rows in a `DropdownPanel` gets none of the menu's keys. On a phone, pass `mobileBottomSheet` to open either as a sheet from the bottom of the screen over a dimmed page.

**A menu can still hold a control**, in a `FormListCustomItem` row, so a picker that belongs among menu items does not need a panel of its own:

- The menu's arrow keys enter the row at the element its content marks with `tabindex="0"`. While focus is inside, the menu keeps only Up, Down, Escape and Tab; Left, Right, Home and End reach the control, and the control takes any of the four back by listing it in `data-menu-keys` on itself or an ancestor. Tab moves between the tab stops of the row (`getTabStops()` in `open_popups.ts`), wrapping at its ends and skipping one that does not take the focus, so every control of a row with several, such as the time columns beside a `DatePicker`, is reachable.
- A click on something that acts (a button, an input, an element with a `role` or a `tabindex`) closes the menu. A control that must stay open while it is used stops the click from bubbling.
- Ready-made ones: `ColorPicker` (a row of swatches), **`TilePicker`** (a grid of previews with a label each, such as the layouts and papers of a handwriting note; Up and Down move between its rows and hand back to the menu at its first and last row, and a pick closes the menu), **`PreviewSlider`** (a slider under a live preview, saved on release; the menu stays open while it is dragged), `DatePicker` and `TimePicker`. A picker whose picks wait for _Done_ keeps its draft in state of its own, as the menu renders once: `DateTimeMenuPicker` and `TimeMenuPicker` in `collections/attribute_menu.ts` are the worked examples.
- When such a control is all a submenu held, put it in the menu itself under a `FormListHeader` instead, as the ⋮ menu of handwriting notes does for Layout, Paper and Pressure sensitivity; the menu scrolls in `.tn-menu-scroll` when it outgrows the screen.

Rules for both:

- **Placement and closing are props of their own**: `placement` takes Floating UI's names (`"top"`, `"bottom-end"`, …) and flips near the viewport's edge; `autoClose` is `true`, `"inside"`, `"outside"` or `false`. There is no Bootstrap or Popper config to pass.
- **A bottom sheet is only ever `mobileBottomSheet`.** Never put `mobile-bottom-menu` in `dropdownContainerClassName`: the stylesheet then pins the popup to the bottom while Floating UI still places it beside its toggle, and Floating UI's inline `max-height` caps the sheet to the room the toggle had. `mobileBottomSheet` also dims the page, so it needs no `mobileBackdrop`.
- **`dropdownRef` holds a `DropdownHandle`** (`show`, `hide`, `toggle`), exported from `Dropdown.tsx`. Type the ref with it, never with Bootstrap's `Dropdown`, which compiles but promises methods the handle doesn't have.
- **Submenus**: `FormDropdownSubmenu` opens a submenu only inside a `Dropdown` menu (elsewhere, its title is rendered as a header above its rows). Which side a submenu opens on, and which way its row's arrow points, is detected from the room around the menu; there is no prop for it.
- **A menu heading takes the place of a separator; never put one right above it.** In the Next theme, `.dropdown-menu h6::before` draws a full-width line under every `FormListHeader` / `{ kind: "header" }`, so a separator above it shows two lines with only the heading between them. Start a group with its heading alone, as the board's card menu does. A builder that returns a section opening with a heading (`buildAttributeMenuItems()`, which returns `[]` when it has nothing) needs the separator only when it comes back empty: `...(items.length ? items : [ { kind: "separator" } ])`. `Menu` collapses a run of separators but leaves a separator above a heading alone, because the legacy light and dark themes draw no line under a heading.
- **A menu item that needs more input before it completes ends in "..."**. This follows the Windows convention, where a confirmation counts as more input. The rule covers `FormListItem`, `CommandItem` and `contextMenu.show()` items alike. Add the "..." when the item opens:
  - a dialog with options (Export..., Board properties...)
  - a prompt or popover that asks for a value (Rename attachment..., Edit column...)
  - a file or app chooser (Upload new revision..., Open custom...)
  - a confirm (Delete note..., Reset..., Convert to attachment...)

  An item that acts at once, toggles, navigates, opens a note or tab, opens a submenu, or opens a dialog that only displays information (Recent changes, Note Info, About) has no "...". Write three periods, which most catalogue keys use. The "..." belongs in the English string, before any `<kbd>` in it (`"Delete... <kbd data-command=\"deleteNotes\"></kbd>"`). When the dialog's title or a heading shows the same words, give that use its own key without the "..." (`board_view.properties` / `board_view.properties-title`).
- **A count or another badge that needs a request goes in `loadBadges(signal)`** of a `contextMenu.show()` item, beside the `badges` that are known at once. The menu opens without waiting, the badges appear when they come, and `signal` aborts when the menu closes. The item _Reminders for this day_ of the launch bar's calendar is the worked example.
- **Name a menu item by what it gives the user: a verb only for an action.** This follows the Windows and macOS menu convention.
  - An item that opens a place (a dialog, a note, a subtree, a log) is a noun, without "Show" or "Open": _Deleted notes_, _Backend log_, _SQL console_, _Help_, _Keyboard shortcuts_. The dialog's own title is usually the right noun.
  - A toggle is a noun for the mode, never "Toggle X": _Fullscreen_, _Zen mode_, _Always on top_. Its row shows the state (`checkable`/`checked`, or `active`).
  - A submenu is a noun: _Theme_, _Advanced_.
  - An item that does something once, or acts on the selection, keeps an imperative verb: _Cut_, _Delete note..._, _Reload frontend_, _Switch to desktop version_, _Log out_ (the verb, not the noun "Logout"). Keep the verb as well where the noun alone would read as a toggle: _Configure launch bar..._, not _Launch bar_.
  - "New window" is the platform phrase for opening another window. Don't write "Open new window".
- **Style a popup by its own classes.** It lives in `<body>`, inside a `.tn-dropdown-portal` wrapper that carries the dropdown's `className`, so a rule scoped under the toggle's ancestors (`.status-bar .dropdown-menu`) never matches it. Use `dropdownContainerClassName` with top-level rules. Its z-index (1200, over dialogs) is set in `Popup.css`; `--bs-dropdown-zindex` doesn't reach it.

Other floating surfaces:

- **Position with `placeFloating()`** from `Popup.tsx`, under Floating UI's `autoUpdate()`, as `Popup`, submenu layers and `Popover` do. Its `arrow` option places a pointer element. Don't bring back Popper (`createPopper`): the client no longer uses it directly, and it stays installed only as Bootstrap's peer dependency.
- **A cover or backdrop that disappears with its popup lets the dismissing tap's click through.** The press closes the popup and hides the cover before the browser sends the click, which then lands on whatever was under the cover. `Popup` drops that click (`swallowStrayClick`); a custom surface with a cover needs the same.
- **Any element with `.dropdown-menu` that isn't a Bootstrap dropdown must capture Up, Down and Escape on `window`.** Bootstrap's handler captures them on `document` for every `.dropdown-menu` and throws when no `data-bs-toggle` is next to it. `Popup`, `Menu` and `FormList` do this; a new surface that reuses the class for its styling needs it too. A control that can sit inside one and moves its focus with Up and Down, such as the calendar's grids, captures its keys with `useCapturedKeys()`.
- **`FormList`**, the always-open list in the note type chooser, revisions and font pickers, moves focus with Up and Down through `focusListItem()`, as `DropdownPanel` does, not with the menu's keyboard model.

## Controls floating over a note's content

Any control laid **over** a note's own content — a geo map, a mind map, an image, a video, a diagram, a presentation, and whatever comes next — goes on one of two shared components. **Never hand-roll a `<button>` with `tn-overlay-*` classes**: those classes are the components' business, and a site that writes them itself also has to write the ref, the tooltip, the `aria-label` and the `type="button"` that the component already owns.

- **`OverlayControlGroup`** (`OverlayControlGroup.tsx`) — a run of buttons joined edge to edge into one segmented chip. **This is the default**, and specifically what zoom steps, a zoom/scale readout, next/previous navigation, fullscreen and "add a thing to this view" buttons are built from. Its buttons are `OverlayControlButton`; `OverlayFullscreenButton` is the ready-made fullscreen toggle (pass it `isFullscreen` + `onToggle` from `useFullscreen` in `hooks.tsx`).
- **`OverlayToolbar`** (`OverlayToolbar.tsx`) — separate buttons spaced out on their own pane of frosted glass. Use it only where the controls are *not* one run of related steps (e.g. the mind map's four layout-direction choices).
- **`OverlayPanel`** (`OverlayPanel.tsx`) — a panel over a dragged/zoomed canvas holding what can be done with the current selection (header row + dismiss button included).

Rules for `OverlayControlButton`, which cover every case seen so far:

- **`title` is the tooltip.** A button wearing no words is also named by it; one that wears words is named by them. Do not add an `aria-label` — the component decides, and a title that says more at length would otherwise speak over the visible words. The one exception is a face that is neither words nor a mark (a keycap, a glyph standing for itself), which passes a plain `aria-label` of its own.
- **`icon` is a boxicons name** (`bx-plus-circle`), **`text` is what stands inside**. Given both, the component renders the mark as a child span itself — never put a `bx` class on a button that also wears words, since the icon font would fall on the words too.
- **`active`/`disabled` are props**, not classes concatenated into `className`.
- **Pass `overCanvas`** when the group stands over something that is dragged (a map), so a press on a button is not taken for the start of a drag.
- **Where the group stands is the group's own**, via `placement` (`top`/`bottom` × `start`/`center`/`end`): it pins itself over the nearest positioned ancestor, and its tooltips open away from that edge. **Never write `position: absolute` plus insets at the call site.** What the caller does hand over, in that widget's CSS, is the room to keep from the edges (`--overlay-group-inset`, or the per-edge `--overlay-group-inset-top`/`-bottom`/`-start`/`-end` where one edge differs — a fullscreen map clearing a notch, which spells that inset `var(--safe-area-inset-top, env(safe-area-inset-top))`, never a bare `env()`, since Android leaves `env()` at `0`) and the `z-index`. `titlePosition` overrides the tooltip direction and is rarely right; only add a class to a *button* if a rule actually uses it.
- **Overlay controls exist in every layout.** A Preact view wires its own groups to callbacks — the relation map's toolbars call `useMapZoom` and `useNotePlacement` directly rather than going through app events.
- Reuse shared labels from the `common` translation namespace (e.g. `common.fullscreen`) rather than adding a per-widget copy of a string the app already has.

Worked examples to read before adding a new one: `apps/client/src/widgets/type_widgets/mind_map/MapToolbar.tsx` (group + toolbar + fullscreen), `type_widgets/relation_map/MapToolbar.tsx`, `collections/geomap/MapToolbar.tsx`, `type_widgets/helpers/SvgSplitEditor.tsx`.

## Dialogs

Dialogs are **event-summoned** and **lazy-mounted**. Worked example: `apps/client/src/widgets/dialogs/sort_child_notes.tsx`.

1. **State:** `const [ shown, setShown ] = useState(false);`
2. **Summon:** `useTriliumEvent("yourEvent", (data) => { …; setShown(true); });`
3. **Render** a controlled `<Modal>`:
   ```tsx
   <Modal
       className="your-dialog"          // static literal — Bootstrap mutates classList (fade/show)
       show={shown}
       onHidden={() => setShown(false)} // MANDATORY — see below
       onSubmit={onSubmit}              // optional: wraps the body in a form, Enter submits
       title={t("…")} size="lg"
   >…</Modal>
   ```
4. **Register it** in `applyModals()` in `apps/client/src/layouts/layout_commons.tsx`:
   ```tsx
   .child(<LazyDialog triggerEvents={["yourEvent"]} loader={() => import("../widgets/dialogs/your.js")} />)
   ```
   Skip this and **nothing summons the dialog** — the event has no listener and the modal never mounts.
5. **Eager (un-lazy) registration is only for the four documented exceptions** at the end of `applyModals()` — see the reference.

Two `Modal` footguns:

- **`onHidden` is required and must `setShown(false)`.** Bootstrap closing the modal (backdrop, close button, submit) does **not** touch React state; if `show` stays `true`, the next `show=true` is a no-op and the dialog can't reopen.
- **Keep `className` a static string.** It is rendered as `` `modal fade mx-auto ${className}` `` and Bootstrap toggles `fade`/`show` on that same element, so a dynamic className fights it.

Full prop reference, `LazyDialog` mechanics and the eager exceptions: [references/dialogs.md](references/dialogs.md).

## Preact 11 conventions

**Where a name comes from.** Components, `createPortal`, `Fragment` and every type come from
`preact`; hooks come from `preact/hooks`. Import from `preact/compat` only what nothing else
provides: `memo`, `lazy`, `Suspense`, `flushSync`, `useSyncExternalStore`.

- The DOM helper types are top-level exports of `preact`: `CSSProperties`, `HTMLAttributes`,
  `ButtonHTMLAttributes`, `TargetedMouseEvent` (and the pointer, focus, keyboard, wheel and drag
  twins), `MouseEventHandler`. The `JSX` namespace keeps only `JSX.Element` and
  `JSX.IntrinsicElements`.
- `MutableRef` is gone; its shape is `RefObject<T>`. `HTMLProps` exists only in compat; use
  `HTMLAttributes`.
- In an ambient `.d.ts` (`types-lib.d.ts`), import the Preact types an augmentation uses
  explicitly: inside `declare module "preact"`, a name Preact only re-exports does not resolve.
  `skipLibCheck` keeps `.d.ts` errors silent, so the broken augmentation shows up only where the
  element is used.

**Refs.** `useRef<T>(null)` returns `RefObject<T | null>`, so a hook or prop taking an element ref
declares `RefObject<T | null>`. The argument-less `useRef<T>()` is gone: a value ref is
`useRef<T | undefined>(undefined)`, and a callback type needs parentheses,
`useRef<(() => void) | undefined>(undefined)`, or the union lands on its return type. Passing a
nullable ref to `useImperativeHandle` infers `T` without its `null`; give both type arguments.

**Unmount cleanups.** A removed component's `useEffect` cleanups run after the next paint, not during
the unmount. A cleanup that must happen while the tree is torn down goes in `useLayoutEffect`
instead:

- it reports to a host that lets go of its state right after `render(null)` (`useForwardedKeys()`
  clearing the editor's `aria-activedescendant` for `createHostedList()`);
- it reads a child or library instance, which a class component's `componentWillUnmount()` tears
  down synchronously (the canvas attachment editor's `release()` reading Excalidraw's scene).

Clearing a timer, aborting a request or setting a flag can stay a passive cleanup: a frame late does
no harm, and Preact runs all pending cleanups before any new effect.

**`preact/compat` is always loaded**, and its `options.vnode` hook changes every element: `onChange`
on a text-like `<input>`/`<textarea>` (including `range` and `color`) fires on `input`, `onFocus`/
`onBlur` are the bubbling `focusin`/`focusout`, and numeric style values get `px`. Still write the
unit (`` `${width}px` ``): core no longer adds it. `defaultProps` also works only through compat;
use parameter defaults.

**Per-element attribute types.** `role` is typed by element, following ARIA in HTML:

- `<menu>` requires a `role`. Our menus use `role="none"`, as their rows carry their own roles.
- Props spread onto a `<button>` are `ButtonHTMLAttributes`, not the generic `HTMLAttributes`.
- `<input>` and `<img>` are discriminated unions keyed on `type` and on the accessible name. A
  wrapper forwarding its caller's props cannot prove which branch it hits, so it casts once where
  it spreads them (`AccessibleInputHTMLAttributes`, `AccessibleImgHTMLAttributes`), as `FormTextBox`
  and `SafeImage` do. Narrowing the wrapper's props does not satisfy the union.

## Footgun checklist

- **Reinventing a hook** — `useState` + `server.get` + a manual `entitiesReloaded` listener that a hook already provides. Check the catalogue.
- **Wrong reload predicate** — `isNoteReloaded` (row/attrs) vs `isNoteContentReloaded` (blob) vs `getAttributeRows()` + `isAffecting` (labels/relations, including inherited) vs `getBranchRows()` (children) vs `getOptionNames()`.
- **Omitting `componentId`** — the saving widget echoes its own change back and overwrites fresher input.
- **Dialog registered but not wired** — no `<LazyDialog triggerEvents={…}>` in `applyModals()`, so the summon event has no listener and nothing happens.
- **Modal can't reopen** — a missing/empty `onHidden`, or a dynamic `className` fighting Bootstrap's `fade`/`show`.
- **Bootstrap utility classes or inline static styles on `Form*` components** — use the sibling per-component `.css` scoped under a root class.
- **A scroller inside a padded `CardSection`** — scrolled content is clipped short of the card's border. Use `noPadding` on the section and put `--card-padding-block`/`--card-padding-inline` on the scrolling element (see `Card` in the catalogue).
- **Hand-rolled overlay buttons** — `tn-overlay-*` classes at a call site instead of `OverlayControlGroup` / `OverlayControlButton`.
- **A hand-rolled animation loop or wheel stepper**: a `requestAnimationFrame` loop with its own easing, or a `wheel` handler that counts `deltaY` itself. `stepSpring()`, `useViewZoom()` and `useWheelSteps()` already handle the motion setting, an animation reversed midway, trackpads and Firefox's line deltas (see "Motion, the wheel and keys").
- **Returning `null` from a component mounted with `.child(<X />)`** — `ReactWrappedWidget.doRender()` adopts the elements the first render produces as `$widget`, so a component that first renders nothing never reaches the page, and its later renders go into a detached fragment. Always render a root element and put the condition inside it (`<div className="x">{note && <Button … />}</div>`), or hide it with CSS. That root also gets the widget's `component` class, which `style.css` gives `contain: size`: in a flex row it collapses to 0×0 and its content overflows below it, so a wrapper sized by its content needs `.component.x { contain: none; }` (as `toggle_sidebar_button.css` and `NoteBadges.css` do).
- **Copying the jQuery lifecycle** (`doRenderBody` / `refreshWithNote` / `this.$widget`) into new `.tsx` — use `useLegacyWidget` only to embed an existing widget.
- **A `useEffect` cleanup that must run during the unmount** — it runs after paint; reporting to a host or reading a child instance belongs in a `useLayoutEffect` cleanup (see "Preact 11 conventions").
- **Importing core names through `preact/compat`** — `createPortal`, hooks and types come from `preact` / `preact/hooks`; compat is for `memo`, `lazy`, `Suspense`, `flushSync`, `useSyncExternalStore`.
- **Diagnosing a style or placement bug from the stylesheets** — the load order in a hand-built test page does not match the app's, so the bug can fail to reproduce and send you after the wrong cause. Measure computed styles in a running instance: [references/inspecting-the-running-app.md](references/inspecting-the-running-app.md).
- **Reasoning about what a device's browser reports instead of measuring it** — a bug that lives in mobile Safari's keyboard or viewport cannot be reproduced here, and the specs do not predict WebKit's behavior. Log readings from the device into the dev server's log and replay them: [references/measuring-on-a-device.md](references/measuring-on-a-device.md).

> Not a footgun here: `isElectron()` / `isMac()` from `apps/client/src/services/utils.ts` are runtime checks safe at module load. The "call only after init" trap is a **trilium-core** concern (`utils/index.ts` → `getPlatform()`), not client UI.

## Reference map

| File | Read it for |
|---|---|
| [references/hooks-catalog.md](references/hooks-catalog.md) | All 60 `use*` hooks grouped by purpose, one line each with the `loadResults` filter it wires — the anti-re-derivation asset. |
| [references/dialogs.md](references/dialogs.md) | Full `Modal` prop reference, the 5-step summon→register recipe, `LazyDialog` mechanics, the four eager exceptions, the `sort_child_notes.tsx` walkthrough. |
| [references/date-time-inputs.md](references/date-time-inputs.md) | `DateInput`, `TimeInput`, `DatePicker` and `TimePicker`: every prop, the handles, the host contract (only a commit reports the value, the host gives it back, `cancel()` shows it again), the keys and the mobile form, one calendar for several fields (a date range), a field in an editor that closes when it is left (its dropdown, a press outside, Escape), and the steps for a new kind of picker field. |
| [references/measuring-on-a-device.md](references/measuring-on-a-device.md) | Diagnosing a bug that exists only on the user's device (mobile Safari's keyboard, the visual viewport): temporary `window.logInfo` readings into the dev server's log, what to log, and replaying the readings offline to verify a fix. |
| [references/inspecting-the-running-app.md](references/inspecting-the-running-app.md) | Booting a login-free instance on the e2e fixture document (in memory, no build, no password) to measure real computed styles, plus how to read a cascade or stacking problem in the running app. Reach for it whenever the answer depends on what actually won, not on what the stylesheets say. |

Related skills: **writing-unit-tests** (rendering these components and testing hooks with the easy-froca fixtures), **analyzing-coverage** (measuring client coverage), **working-with-translations** (adding the English strings these components display).

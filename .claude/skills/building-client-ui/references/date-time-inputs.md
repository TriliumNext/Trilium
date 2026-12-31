# Date and time fields: `DateInput`, `TimeInput` and their pickers

`DateInput` and `TimeInput` are text fields with a picker in a dropdown that opens when the field takes the focus: `DatePicker` (the month calendar, with optional time columns) or `TimePicker` (the time columns alone). Both fields are thin adapters over `PickerInput.tsx`, which holds the field state (`usePickerField()`), the dropdown (`usePickerDropdown()`) and the view (`PickerInput`). The doc comment of each prop is the authority; this page is the contract a host follows and the props at a glance.

Files: `apps/client/src/widgets/react/` `DateInput.tsx`, `TimeInput.tsx`, `PickerInput.tsx`, `DatePicker.tsx`, `TimePicker.tsx`, `PickerButtons.tsx`. Values, parsing and limits: `apps/client/src/utils/date_text.ts`. Text in the format of the formatting locale: `apps/client/src/utils/formatters.ts`.

## The host contract

- **The value is controlled, and only a commit reports it.** Typing and picking change the field alone. A commit calls `onChange` once, and only when the committed value differs from `value`. The host gives the new value back as `value` in the same update.
- **A new `value` ends an edit**, also one that shows an error message. The same value given again does not redraw the field: when a save fails and the host keeps the old value, it calls `cancel()` on the handle to show that value again.
- **Values are times on the user's clock, not instants.** `DateInput` takes and reports `YYYY-MM-DD`, or with a time `YYYY-MM-DDTHH:mm`; `TimeInput` takes and reports `HH:mm`. Seconds in a `value` are dropped. A value with `Z` or an offset is not a value, so a host that stores UTC converts on both sides. `splitDateValue()` and `joinDateValue()` in `date_text.ts` convert between a value and `{ date, time }`.
- **What commits:** Enter, _Done_, a pick that closes the dropdown, the focus leaving the field and its dropdown, and `commit()` on the handle. A window that loses the focus does not commit.
- **What takes back:** Escape and _Cancel_ undo the picks made since the dropdown opened, and close it. Escape in a field with a closed dropdown ends the edit without a report.
- **Text that fails stays.** The commit keeps the text and shows a message under the field (`.picker-input-message`, `is-invalid` on the root, `aria-invalid` on the field). It also sets a custom validity on the text field, so a `<form>` around it does not submit; on mobile, where the text field is read-only, the browser skips that check. A `value` that fails, such as one outside the limits, shows the message at once.
- **Typed text** is read in the format of the formatting locale (`parseDateText()`, `parseTimeText()`), and in other forms only when they have one reading. A two-digit year fails with its own message. A time without AM or PM is on the 24-hour clock.
- **The picker code loads on first use.** The field imports `DatePicker` (with `Calendar`) or `TimePicker` when it takes the focus or the pointer, so a field adds little to the startup path.

## Props of both fields (`PickerFieldProps`)

| Prop | Type | Notes |
|---|---|---|
| `value` | `string \| null \| undefined` | required. Empty for none. |
| `onChange` | `(value: string \| null) => void` | required. `null` for an emptied field. |
| `isRequired` | `boolean` | empty text fails with a message, and the picker has no _No date_ or _No time_. |
| `hasClearButton` | `boolean` | adds an X after the text, the `ActionButton` of the X of the time columns with its round hover, in a `picker-input-clear` wrapper that keeps Bootstrap's `.input-group` rules off its corners. It empties the field, commits and focuses the field. It shows while the field has text, and never in a required, read-only or disabled field. |
| `placeholderValue` | `string` | a value in the forms of `value` that an empty field shows, written as the field writes its value: the placeholder of the text field in place of the format. For example, the end that a reschedule keeps while its end field is empty. |
| `disabled` / `readOnly` | `boolean` | also turn off the button, the keys of the dropdown and the picks. |
| `id` | `string` | on the text field, for a `<label for>`. `OptionCardSection` and `FormGroup` set it to bind their label. |
| `className` | `string` | on the root, beside `picker-input` and `date-input` (with `has-time` for `hasTime`) or `time-input`. |
| `inputProps` | input attributes | merged onto the text field: `aria-label`, `tabIndex`, `data-*`. A `readOnly` or `disabled` here counts as the prop. `value`, `type`, `onChange`, `onInput` and `onBlur` are left out. Its `onKeyDown` runs before the field's keys, and `preventDefault()` there skips them. |
| `inputRef` | `RefObject<HTMLInputElement \| null>` | the text field, which is read-only on mobile: a host that selects its text there would show a selection that the user cannot edit. |

## `DateInput` props

| Prop | Type | Notes |
|---|---|---|
| `hasTime` | `boolean` | off by default. The text can have a time, the picker shows the time columns, and its picks wait for _Done_. Without it, a value with a time shows its date alone, and an edit commits the date alone. |
| `isTimeRequired` | `boolean` | with `hasTime`, on by default: a date without a time fails. Off: the time is optional, and the picker's hours and minutes show "--" without one, as in `DatePicker`. |
| `minDate` / `maxDate` | `string` | either form of `value`. The calendar disables what is outside, and a commit outside fails. A limit without a time takes in its whole day; a limit with a time applies only to a value with a time. Without them, 1000-01-01 to 9999-12-31. |
| `mode` | `"single" \| "rangeStart" \| "rangeEnd"` | the end of a range that the field holds. In a range mode, the field and its calendar accept nothing past the other end, and the draft of the field stands in for its end of `startDate` and `endDate`. A time picked in an empty field takes the day of the other end, with the time moved into the limits. |
| `startDate` / `endDate` | `string` | `YYYY-MM-DD`. The calendar marks the range in every mode. The `single` mode limits nothing by it, for a field whose new value moves the whole range, such as the start of a calendar event. |
| `hasDropdown` | `boolean` | on by default. Off for a field that a calendar elsewhere edits (see "One calendar for several fields"). |
| `isActive` | `boolean` | marks the field that the external calendar edits (`picker-input-active`). |
| `onActivate` | `() => void` | the field took the focus. |
| `onDraftChange` | `(draft: DateInputDraft) => void` | the `{ date, time }` that a calendar shows for the field, as the user types or picks. Not called at the first render: start from `splitDateValue(value)`. |
| `onCheck` | `(result: DateInputCommit) => void` | what `check()` returns, after the first render and each time it changes. |
| `dateInputRef` | `RefObject<DateInputHandle \| null>` | the handle. |

Its text box is 8.5em wide, or 13em with `hasTime` (`DateInput.css`), enough for a date or a date with a time with AM or PM, and it grows when the host stretches the field. When the host narrows the field, the text box shrinks and the button stays beside it, in every theme. A host whose own rules size its text inputs, such as the Next theme's `width: 10em !important` for promoted attributes, leaves these fields out (`:not(.picker-input input)`).

## `TimeInput` props

| Prop | Type | Notes |
|---|---|---|
| `minTime` / `maxTime` | `string` | `HH:mm`. The columns disable the times outside, and a commit outside fails. Without them, the whole day. |
| `timeInputRef` | `RefObject<TimeInputHandle \| null>` | the handle. |

`TimeInput` always has its dropdown; it has no external-picker mode. Its text box is 7em wide (`TimeInput.css`), enough for a time with AM or PM, and it grows when the host stretches the field, as a block container or a stacked card row does. The English placeholder (`HH:mm AM/PM`) needs about 9em, so an empty field shows only its start.

## The handles

| Method | Fields | What it does |
|---|---|---|
| `check()` | both | returns what `commit()` would return, and changes nothing. |
| `commit()` | both | commits as Enter does, and returns the result. |
| `cancel()` | both | ends the edit without a report, and shows `value`. |
| `focus()` | both | focuses the text field, which opens the picker as any focus from outside does. |
| `pickDate(date)` | `DateInput` | sets the date and keeps the time, as a click on a day does. |
| `pickTime(time)` | `DateInput` | sets the time, or removes it with `undefined`, as a time column does. In an empty field, a time also gets today as its date when the limits allow it, or in a range mode the day of the other end. |
| `clear()` | `DateInput` | empties the field, as _No date_ does. |
| `confirmTime()` | `DateInput` | gives a date whose required time is missing the first time that its limits allow, as _Done_ does. |

`check()` and `commit()` return `FieldCommit`: `{ isValid: true, value }` or `{ isValid: false }`. `DateInput` returns `DateInputCommit`, whose failure also carries `date` when the date passes and only the time fails (a required time that is missing, a time outside the limits), so that a range can still show that end.

## Keys, picks and mobile

When the picker opens:

- The dropdown opens when the field takes the focus from outside: a press, Tab, or `focus()` of a host. The focus stays in the text field, so typing goes on, and a press or Tab that moves to another date or time field closes one picker and opens the next.
- It stays closed when the focus comes back to the field by itself: after a pick, _Done_ or _Cancel_, after the X, or when the window gets the focus again. A click on a field that already has the focus opens it.
- A dialog that focuses its first field as it opens also opens the picker of a date or time field there. Give the first focus to another control when that is not wanted.

In the text field:

- F4 opens or closes the dropdown; Down moves the focus into the picker, and opens it first when it is closed; Alt+Up closes it. The button in the field opens or closes it too, and never takes the focus.
- Enter commits. Once the commit passes, it closes an open dropdown and goes on to the host, so one press also ends the edit of a table cell or submits a form.
- Escape takes back the picks and closes an open dropdown, or else ends the edit.
- Tab at the last stop of the dropdown, and Shift+Tab at its first, return to the field.

Picks:

- `DateInput` without `hasTime`: a click on a day or a preset (_No date_, _Today_, _Tomorrow_, _Next week_) commits and closes.
- `DateInput` with `hasTime`, and `TimeInput`: picks fill the field, or empty it (_No date_, _No time_), and wait. _Done_ commits and closes. Before that, it gives a date without its required time the first time that the limits allow, and an empty required `TimeInput` the time that the columns show. _Cancel_ takes the picks back.
- An optional time (`DateInput` with `isTimeRequired={false}`, `TimeInput` without `isRequired`): the columns show "--" for no time, and fill the field once the hour and the minute have a value. "--" in either column, or the X after the columns, takes the time out of the field; _Done_ then commits the field without it.

In the mobile layout (`isMobile()`), the field is the same frame, text field and button as on desktop, with the text field read-only: a tap on it opens the picker, and shows no keyboard and no caret (`caret-color` in `PickerInput.css`). The picker is a bottom sheet on a phone and a dropdown over a dimmed page on a tablet. A tap on the dimmed page takes the picks back, where a press outside on desktop commits. The rest of that tap goes nowhere: `Popup` drops its `mousedown` and its `click` (`swallowStrayClick()`), as they would otherwise focus, and so open, a field under the finger. In an `OptionCardSection` on a narrow card, the field takes the line under the label in both layouts.

A host with little room can hide the button (`.picker-input-button`), as the text field opens the picker by itself. The rows of a calendar event do so by a container query, with `field-sizing: content` on the text field, so that two times and their duration fit on a phone (`EventField.css`), and so do the date and time cells of a table collection on mobile (`columns.css`).

In the bottom sheet, which the mobile layout opens while the screen is as narrow as `NARROW_LAYOUT`, `DateInput` with `hasTime` gives `DatePicker` `isTimeSeparate`: the calendar and the time columns are separate parts, switched by a segmented button at the top, and a pick of a day moves on to the time when it is required. Wider screens, and the desktop layout at any width, keep the time beside the days. The field follows the screen while the sheet is open.

## One calendar for several fields

A date range, or any form where one calendar edits several fields, renders the fields with `hasDropdown={false}` and one `DatePicker` beside them. The worked example is the `DateRangeInput` fixture in `DateInput.range.spec.tsx`.

```tsx
<DateInput
    value={range.start} hasTime hasDropdown={false} dateInputRef={startField}
    minDate={startLimits.min} maxDate={startLimits.max}
    onChange={(value) => setRange((current) => ({ ...current, start: value }))}
    isActive={active === "start"} onActivate={() => setActive("start")}
    onDraftChange={setStartDraft} onCheck={setStartCheck}
/>
{/* The end field mirrors it. */}
<DatePicker
    mode={active === "start" ? "rangeStart" : "rangeEnd"} hasTime
    value={draft.date} time={draft.time}
    startDate={shownStart.date} endDate={shownEnd.date}
    startTime={shownStart.time} endTime={shownEnd.time}
    minDate={limits.min} maxDate={limits.max}
    onChange={(date) => field.current?.pickDate(date)}
    onTimeChange={(time) => field.current?.pickTime(time)}
/>
```

- The calendar shows the draft of the active field (`onDraftChange`) and the other end as it would commit (`onCheck`, with the `date` of a failure).
- Picks go to the active field through its handle (`pickDate()`, `pickTime()`).
- **The host commits.** These fields do not commit when the focus leaves them. Commit when the focus leaves the group (`isInsideOrOwned()`) or a press lands outside it (`usePressOutside()`, both in `open_popups.ts`), on an Apply button after `confirmTime()` on the active field, and on Enter. Run `check()` on every field first, and `commit()` only once all of them pass, so that one end does not save alone. Enter in a field commits that field by itself, so a group catches Enter first with `onKeyDownCapture`.
- Cancel calls `cancel()` on every field.
- Narrow the limits of one end by the other with `narrowLimits()` from `date_text.ts`.

## A field in an editor that closes when it is left

An editor that ends its edit when the focus leaves it, such as the overlay of the Attributes pane (`AttributeEditorOverlay.tsx`, with `DateTimeField` in `AttributeValueEditor.tsx`) and the editor of a date or time cell in a table collection (`DateTimeEditor` in `collections/table/columns.tsx`), follows more rules, as the dropdown of the field is portaled to `<body>`:

- **The dropdown is inside the editor.** Test the `relatedTarget` of a `focusout` with `isInsideOrOwned()`. It also counts a press on a part of the dropdown that takes no focus, which moves the focus to `<body>`.
- **A press outside ends the edit, also with the focus outside the editor**, as after such a press. Listen for `pointerdown` on the document in the capture phase: the dropdown listens on the window, so it closes and commits the field first.
- **Remove the listeners in the cleanup of a layout effect.** Chromium fires `focusout` when it removes the field that has the focus, which would end the edit a second time.
- **Escape** pressed in the field closes an open dropdown, and the next one ends the edit of the field. An editor that closes at once on Escape calls `preventDefault()` on it in `inputProps.onKeyDown`, and the key goes on to the editor. This works with the dropdown open too: its popup leaves an Escape pressed in the field to the field (`escapeDismisses` of `DropdownPanel`).
- **The field reports only a commit.** An editor that writes the value into its row without a render keeps the value in state as well, to give it back as `value`. An editor that ends on every commit, as a table cell does, ends an edit without a change itself: Enter reaches the editor after a commit that passes, and its own `focusout` listener runs after the field's.
- **An editor that its host removes without unmounting it** unmounts its tree when it leaves the page, or an open dropdown stays on it. Tabulator removes a cell editor's element at the end of an edit and when it cancels one; `wrapEditor()` in `columns.tsx` unmounts every cell editor then.

## `DatePicker` props

| Prop | Type | Notes |
|---|---|---|
| `value` | `string \| undefined` | required. The picked day, `YYYY-MM-DD`. A new value shows its month. In a range mode, a picker without one opens on the other end. |
| `onChange` | `(date: string) => void` | required. Receives the day of a click or a preset. |
| `onClear` | `() => void` | adds the preset _No date_ before the others, pressed while there is no `value`. A host whose picks wait for _Done_ keeps the empty pick in its draft, as for any other. |
| `onDone` / `onCancel` | `() => void` | add the round buttons _Done_ (a check mark) and _Cancel_ (an X). |
| `enableScrollWheel` | `boolean` | the wheel moves the month and the time columns. Turn it on in a popup or a menu. |
| `hasTime` | `boolean` | adds the time columns beside the days. |
| `time` | `string \| undefined` | `HH:mm`. Without it, the columns show the first time that the limits allow on the day, or "--" with `isTimeRequired` off. |
| `onTimeChange` | `(time: string \| undefined) => void` | a column moved, or `undefined` once the time is cleared. A host that keeps the picks in a draft uses `withTime()` (`utils/date_text.ts`), which gives a time without a date today, as `DateInput` does. |
| `isTimeRequired` | `boolean` | with `hasTime`, on by default. Off: the hours and the minutes have a "--" entry for no time, right before their first value within the limits (on a 12-hour clock, between 12 and 1 while both can be picked); a time is reported once both have a value, `undefined` when either goes back to "--", and an X after the last column clears the time. |
| `isTimeSeparate` | `boolean` | with `hasTime`, shows the calendar and the time columns one at a time, switched by a segmented button above them that reads the date and the time (or _Date_ and _Time_ without them). Both parts keep the height of the taller one and slide sideways on a switch. The time part always has the columns, a preview without a required time and "--" without an optional one. A pick of a day or a preset moves on to the time when it is required, and the focus goes with it. |
| `minDate` / `maxDate` | `string` | either form of a `DateInput` value. Days, months, years, presets and, on the limit's day, times outside are disabled. |
| `mode` | `"single" \| "rangeStart" \| "rangeEnd"` | what a click picks. In a range mode, `value` and the time columns are the end that the mode picks. |
| `startDate` / `endDate` | `string` | the ends of the range, `YYYY-MM-DD`. Every mode marks the range; only a range mode limits a click by it. |
| `startTime` / `endTime` | `string` | the times of the ends, `HH:mm`. Without one, the end takes in its whole day. |

The presets read the `firstDayOfWeek` option for _Next week_. When no day is within the limits, those of the days give way to "No date is available." Where the presets do not fit, they scroll sideways (`ScrollableLabel`) by a swipe, a mouse drag, Left and Right and, with `enableScrollWheel`, the wheel, while _Cancel_ and _Done_ stay in view.

In a bottom sheet (`.mobile-bottom-menu`: the mobile form of `DateInput` on a phone, or a context menu on a phone), the picker fills the width of the sheet, with larger days.

In a menu row (`FormListCustomItem`), a click on a day or a preset closes the menu. With `hasTime`, a pick waits for _Done_: the picker keeps every click but those of _Done_ and _Cancel_ from the menu. Tab moves between the days, the time columns and the buttons. The date & time entry of the attribute menu (`DateTimeMenuPicker` in `collections/attribute_menu.ts`) holds the picks in state and writes them on _Done_; its submenu carries `tn-picker-submenu`, which lifts the 300px cap of a desktop submenu so the time stays beside the days.

## `TimePicker` props

| Prop | Type | Notes |
|---|---|---|
| `time` | `string \| undefined` | required. `HH:mm`. Without it, the columns show `minTime`, or else midnight, and with `isTimeRequired` off "--". |
| `onTimeChange` | `(time: string \| undefined) => void` | required. A column moved, within the limits, or `undefined` once the time is cleared. |
| `isTimeRequired` | `boolean` | on by default. Off: "--" entries and an X, as in `DatePicker`. `TimeInput` turns it off unless `isRequired`. |
| `onClear` / `onCancel` / `onDone` | `() => void` | add _No time_, pressed while there is no `time`, and the round _Cancel_ and _Done_. |
| `minTime` / `maxTime` | `string` | `HH:mm`. The times outside are disabled. |
| `enableScrollWheel` | `boolean` | a notch of the wheel moves a column. Turn it on in a popup. |

The minutes show the multiples of a step of 1, 5 or 10, which a zoom over the columns changes (see the month calendar in [SKILL.md](../SKILL.md)). The arrows of the minutes and typed text still give any minute. Without a saved step, as in a spec that does not set `timePickerMinuteStep`, every minute shows.

In a menu row, a move of a column leaves the menu open, and a button closes it. The time entry of the attribute menu (`TimeMenuPicker` in `collections/attribute_menu.ts`) holds the picked time in state and writes it on _Done_.

## A new kind of field

A field for another kind of value written as one text (a month) reuses `PickerInput.tsx`; it never copies the field. A duration is a number and a unit, so it has a field of its own, `DurationInput`, which reports each change at once. It shares only the dropdown: `usePickerDropdown()` needs nothing but `focus()` from such a field (`PickerDropdownField`), and `PickerDialog` wraps its picker.

1. Write a `FieldKind`, a constant: `noDraft`, `getRequiredMessage()`, `getValueText()`, `getValueDraft()`, `getPickText()`, `getTypedDraft()`, `checkText()`, `checkValue()` and `createPicks()`, which returns the pick actions (`setPick()` on the `FieldEditor` it receives). Its functions never see empty text; the field handles that.
2. Call `usePickerField(props, KIND)`, then `usePickerDropdown(field, rootRef, { load, focus })`, where `load()` imports the picker module once (leave it out for a picker that comes with its field) and `focus()` focuses it for Down.
3. Render `PickerInput` with `kindClassName`, `icon`, `openLabel`, `chooseLabel`, `placeholder` and `example`, and the picker as its child. Call `field.rememberPicks()` before each pick, so that _Cancel_ can take it back, and wire _Done_ to `dropdown.finish()` and _Cancel_ to `dropdown.undo`.
4. Expose a handle with `useInputHandle(ref, () => ({ ... }))`.
5. Give the picker its buttons with `PickerButtons`: the values to pick from in `presets`, and `onCancel` and `onDone`.

`TimeInput.tsx` is the shortest worked example.

## Testing

`DateInput.spec.tsx`, `TimeInput.spec.tsx` and `DateInput.range.spec.tsx` show how to drive the fields. Set the `formattingLocale`, `locale` and `firstDayOfWeek` options in a spec, as they do, since the text and the presets follow them. For behavior that depends on the local time zone, use `useTimeZone()` or `withTimeZone()` from `apps/client/src/test/time_zone.ts`.

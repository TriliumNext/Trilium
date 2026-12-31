/**
 * Public type surface for the **Preact API** available to JSX render notes via
 * `import { … } from "trilium:preact"` (which the server rewrites to `api.preact`
 * at runtime).
 *
 * Single source of truth for the in-editor language service, mirroring
 * `script_api.ts`. Following the same philosophy,
 * the genuinely useful props (enums, flags, callbacks) are typed precisely while
 * references into the heavy client widget graph (editor instances, bootstrap
 * options, note view scopes, …) are loosened to `unknown`/`Record`.
 *
 * Preact core (`h`, `Fragment`, …) and the hooks are NOT declared here — the
 * consumers re-export them straight from the real `preact` / `preact/hooks`
 * packages. This module only declares the Trilium-specific surface
 * (`defineWidget` + the bundled UI components), kept honest against the real
 * `preactAPI` by a drift guard in `frontend_script_api_preact.ts`.
 *
 * Components are `export declare const` (ambient — no runtime value); prop types
 * are intentionally module-private so the only *value* exports are the runtime
 * members, which keeps the drift guard's `keyof typeof` clean.
 */
import type { ComponentChild, ComponentChildren, FunctionComponent, RefObject, VNode } from "preact";

/** A CSS style object (loose: property names are not validated). */
type Css = Record<string, string | number>;
/** A Trilium command name (loosened from the client's `CommandNames` union). */
type Cmd = string;

interface WidgetDefinition {
    parent: "left-pane" | "center-pane" | "note-detail-pane" | "right-pane";
    render: () => VNode;
    position?: number;
}
export declare function defineWidget(definition: WidgetDefinition): WidgetDefinition & { type: "preact-widget" };
export declare function defineLauncherWidget(definition: { render: () => VNode }): { type: "preact-launcher-widget"; render: () => VNode };

interface ActionButtonProps {
    text: string;
    icon: string;
    className?: string;
    titlePosition?: "top" | "right" | "bottom" | "left";
    triggerCommand?: Cmd;
    noIconActionClass?: boolean;
    frame?: boolean;
    active?: boolean;
    disabled?: boolean;
    onClick?: (e: MouseEvent) => void;
    onAuxClick?: (e: MouseEvent) => void;
    onContextMenu?: (e: MouseEvent) => void;
    style?: Css;
}
export declare const ActionButton: FunctionComponent<ActionButtonProps>;

interface AdmonitionProps {
    type: "warning" | "note" | "caution";
    children?: ComponentChildren;
    className?: string;
    style?: Css;
}
export declare const Admonition: FunctionComponent<AdmonitionProps>;

interface ButtonProps {
    text: string;
    name?: string;
    buttonRef?: RefObject<HTMLButtonElement>;
    className?: string;
    icon?: string;
    keyboardShortcut?: string;
    onClick?: () => void;
    kind?: "primary" | "secondary" | "lowProfile";
    disabled?: boolean;
    size?: "normal" | "small" | "micro";
    style?: Css;
    triggerCommand?: Cmd;
    title?: string;
}
export declare const Button: FunctionComponent<ButtonProps>;

/**
 * Generic FullCalendar wrapper. The full FullCalendar `CalendarOptions` surface is loosened here
 * (any option may be passed through); `calendarRef` receives the underlying calendar instance.
 */
interface CalendarProps {
    calendarRef?: RefObject<unknown>;
    [option: string]: unknown;
}
export declare const Calendar: FunctionComponent<CalendarProps>;

interface CKEditorApi {
    focus(): void;
    setText(text: string): void;
}
interface CKEditorProps {
    apiRef: RefObject<CKEditorApi | undefined>;
    currentValue?: string;
    className: string;
    tabIndex?: number;
    config: unknown;
    editor: unknown;
    disableNewlines?: boolean;
    disableSpellcheck?: boolean;
    onChange?: (newValue?: string) => void;
    onClick?: (e: MouseEvent, pos?: unknown) => void;
    onKeyDown?: (e: KeyboardEvent) => void;
    onBlur?: () => void;
    onInitialized?: (editorInstance: unknown) => void;
}
export declare const CKEditor: FunctionComponent<CKEditorProps>;

interface CollapsibleProps {
    title: string;
    children?: ComponentChildren;
    initiallyExpanded?: boolean;
    className?: string;
}
export declare const Collapsible: FunctionComponent<CollapsibleProps>;

interface ExternallyControlledCollapsibleProps {
    title: string;
    children?: ComponentChildren;
    className?: string;
    expanded: boolean | undefined;
    setExpanded(expanded: boolean): void;
}
export declare const ExternallyControlledCollapsible: FunctionComponent<ExternallyControlledCollapsibleProps>;

interface ColorPickerProps {
    currentValue: string | null;
    onChange(newValue: string | null): void;
    presets?: string[];
    disabled?: boolean;
    className?: string;
}
export declare const ColorPicker: FunctionComponent<ColorPickerProps>;

interface DatePickerProps {
    /** The date shown as picked, as `YYYY-MM-DD`, or `undefined` for none. */
    value: string | undefined;
    /** Receives the date picked, as `YYYY-MM-DD`. */
    onChange(date: string): void;
    /**
     * Adds a No date button before the buttons of the days, which calls this. It is pressed while
     * there is no `value`.
     */
    onClear?(): void;
    /**
     * Whether a turn of the mouse wheel moves to the month before or after, and in the months
     * view to the year before or after, and scrolls the buttons of the days when they do not fit.
     * Off by default, so that the wheel scrolls the page that the picker is on. Turn it on where
     * the picker is shown in a popup, such as a dropdown.
     */
    enableScrollWheel?: boolean;
    /** Adds columns beside the days to pick a time: the hours, the minutes, and AM or PM. */
    hasTime?: boolean;
    /**
     * The time shown, as `HH:mm`, or `undefined` for none. Without it, the columns show the first
     * time that the limits allow on the day until a column moves, and a click on a day moves that
     * time without a report.
     */
    time?: string;
    /** Receives the time picked, or `undefined` when the time is removed. */
    onTimeChange?(time: string | undefined): void;
    /**
     * With `hasTime`, whether every value has a time. On by default. When off, the hours and the
     * minutes have a "--" entry for no time, the time is picked once both have a value, and a
     * button after the columns clears it.
     */
    isTimeRequired?: boolean;
    /** Adds a round Done button with a check mark, which calls this. */
    onDone?(): void;
    /** Adds a round Cancel button with an X, which calls this. */
    onCancel?(): void;
    /**
     * The first value that the picker offers, as `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. The days, the
     * months, the years and the buttons before it are disabled, and on its day the times before
     * its time. 1000-01-01 by default.
     */
    minDate?: string;
    /** The last value that the picker offers, as `minDate`. 9999-12-31 by default. */
    maxDate?: string;
    /**
     * What a click picks: a single day (`single`, the default), or the start (`rangeStart`) or the
     * end (`rangeEnd`) of the range from `startDate` to `endDate`. In a range mode, `value` is the
     * end that a click picks, and the days and the buttons past the other end are disabled.
     */
    mode?: "single" | "rangeStart" | "rangeEnd";
    /** The first day of the range, as `YYYY-MM-DD`. */
    startDate?: string;
    /** The last day of the range, as `YYYY-MM-DD`. */
    endDate?: string;
    /** The time of the start of the range, as `HH:mm`. Without it, the start takes in its day. */
    startTime?: string;
    /** The time of the end of the range, as `HH:mm`. Without it, the end takes in its day. */
    endTime?: string;
}
/**
 * A month grid with buttons for today, tomorrow and the first day of next week. It opens on the
 * month of `value`, with that day marked, and shows the month of a new `value`. A swipe sideways
 * on a touch screen, and a turn of the mouse wheel with `enableScrollWheel`, move to the month
 * before or after. With `hasTime`, it also picks a time.
 */
export declare const DatePicker: FunctionComponent<DatePickerProps>;

interface DropdownProps {
    id?: string;
    className?: string;
    buttonClassName?: string;
    buttonProps?: Record<string, unknown>;
    children?: ComponentChildren;
    title?: string;
    dropdownContainerStyle?: Css;
    dropdownContainerClassName?: string;
    dropdownContainerRef?: RefObject<HTMLDivElement | null>;
    hideToggleArrow?: boolean;
    iconAction?: boolean;
    noSelectButtonStyle?: boolean;
    disabled?: boolean;
    text?: ComponentChildren;
    onShown?: () => void;
    onHidden?: () => void;
    /** The side of the toggle the popup prefers, as Floating UI names it: `"top"`, `"bottom-start"`, … */
    placement?: "top" | "top-start" | "top-end" | "right" | "right-start" | "right-end"
        | "bottom" | "bottom-start" | "bottom-end" | "left" | "left-start" | "left-end";
    /**
     * What closes the popup besides Escape and the toggle: `true` a click inside and a press
     * outside, `"inside"` or `"outside"` that one alone, `false` neither.
     */
    autoClose?: boolean | "inside" | "outside";
    dropdownRef?: RefObject<unknown>;
    titlePosition?: "top" | "right" | "bottom" | "left";
    titleOptions?: Record<string, unknown>;
    mobileBackdrop?: boolean;
}
/** A menu under a toggle, whose rows are `FormListItem`s and the other `FormList` rows. */
export declare const Dropdown: FunctionComponent<DropdownProps>;

interface DropdownPanelProps extends DropdownProps {
    /** Caps the panel to the room beside its toggle and scrolls its content inside it. */
    scrollable?: boolean;
}
/** A popup under a toggle for content other than a menu's rows, such as a form or a picker. */
export declare const DropdownPanel: FunctionComponent<DropdownPanelProps>;

interface FormCheckboxProps {
    name?: string;
    label: ComponentChildren;
    hint?: string;
    currentValue: boolean;
    disabled?: boolean;
    onChange(newValue: boolean): void;
    containerStyle?: Css;
}
export declare const FormCheckbox: FunctionComponent<FormCheckboxProps>;

interface FormDropdownListProps<T> extends Omit<DropdownProps, "children"> {
    values: T[];
    keyProperty: keyof T;
    titleProperty: keyof T;
    titleSuffixProperty?: keyof T;
    descriptionProperty?: keyof T;
    currentValue: string;
    onChange(newValue: string): void;
}
export declare function FormDropdownList<T>(props: FormDropdownListProps<T>): VNode<any>;

export declare const FormFileUploadButton: FunctionComponent<Omit<ButtonProps, "onClick"> & { onChange: (files: FileList | null) => void }>;
export declare const FormFileUploadActionButton: FunctionComponent<Omit<ActionButtonProps, "onClick"> & { onChange: (files: FileList | null) => void }>;

interface FormGroupProps {
    name: string;
    labelRef?: RefObject<HTMLLabelElement>;
    label?: string;
    title?: string;
    className?: string;
    error?: string;
    children: VNode<any>;
    description?: ComponentChildren;
    disabled?: boolean;
    style?: Css;
}
export declare const FormGroup: FunctionComponent<FormGroupProps>;

interface FormListItemProps {
    children?: ComponentChildren;
    icon?: string;
    value?: string;
    title?: string;
    active?: boolean;
    badges?: unknown[];
    disabled?: boolean;
    disabledTooltip?: string;
    checked?: boolean | null;
    selected?: boolean;
    container?: boolean;
    onClick?: (e: MouseEvent) => void;
    triggerCommand?: Cmd;
    description?: string;
    className?: string;
    rtl?: boolean;
    postContent?: ComponentChildren;
    itemRef?: RefObject<HTMLLIElement>;
}
export declare const FormListItem: FunctionComponent<FormListItemProps>;

export declare const FormDropdownDivider: FunctionComponent<{}>;

interface FormDropdownSubmenuProps {
    icon: string;
    title: ComponentChildren;
    children?: ComponentChildren;
    onDropdownToggleClicked?: () => void;
}
/**
 * A row that opens its children as a submenu. Outside a `Dropdown` menu, its title is shown as a
 * header above them.
 */
export declare const FormDropdownSubmenu: FunctionComponent<FormDropdownSubmenuProps>;

interface FormRadioGroupProps {
    name: string;
    currentValue?: string;
    values: ({ value: string; label: ComponentChildren; inlineDescription?: ComponentChildren } | false)[];
    onChange(newValue: string): void;
}
export declare const FormRadioGroup: FunctionComponent<FormRadioGroupProps>;

export declare const FormText: FunctionComponent<{ children?: ComponentChildren }>;

interface FormTextAreaProps {
    id?: string;
    currentValue: string;
    onChange?(newValue: string): void;
    onBlur?(newValue: string): void;
    inputRef?: RefObject<HTMLTextAreaElement>;
    className?: string;
    placeholder?: string;
    rows?: number;
    disabled?: boolean;
    readOnly?: boolean;
}
export declare const FormTextArea: FunctionComponent<FormTextAreaProps>;

interface FormTextBoxProps {
    id?: string;
    currentValue?: string;
    onChange?(newValue: string, validity: ValidityState): void;
    onBlur?(newValue: string): void;
    inputRef?: RefObject<HTMLInputElement>;
    type?: string;
    className?: string;
    placeholder?: string;
    disabled?: boolean;
    readOnly?: boolean;
    autoFocus?: boolean;
    name?: string;
}
export declare const FormTextBox: FunctionComponent<FormTextBoxProps>;

interface FormToggleProps {
    currentValue: boolean | null;
    onChange(newValue: boolean): void;
    switchOnName?: string;
    switchOnTooltip?: string;
    switchOffName?: string;
    switchOffTooltip?: string;
    helpPage?: string;
    disabled?: boolean;
    afterName?: ComponentChildren;
    id?: string;
}
export declare const FormToggle: FunctionComponent<FormToggleProps>;

interface IconProps {
    icon?: string;
    className?: string;
    onClick?: (e: MouseEvent) => void;
    title?: string;
    style?: Css;
}
export declare const Icon: FunctionComponent<IconProps>;

interface LinkButtonProps {
    onClick?: () => void;
    text: ComponentChild;
    triggerCommand?: Cmd;
}
export declare const LinkButton: FunctionComponent<LinkButtonProps>;

export declare const LoadingSpinner: FunctionComponent<{}>;

interface ModalProps {
    className?: string;
    title?: ComponentChildren;
    customTitleBarButtons?: ({ title: string; iconClassName: string; onClick: (e: MouseEvent) => void } | null)[];
    size: "xl" | "lg" | "md" | "sm";
    children?: ComponentChildren;
    header?: ComponentChildren;
    footer?: ComponentChildren;
    footerStyle?: Css;
    footerAlignment?: "right" | "between";
    minWidth?: string;
    maxWidth?: number;
    zIndex?: number;
    scrollable?: boolean;
    onSubmit?: () => void;
    onShown?: () => void;
    onHidden: () => void;
    helpPageId?: string;
    modalRef?: RefObject<HTMLDivElement>;
    formRef?: RefObject<HTMLFormElement>;
    bodyStyle?: Css;
    show: boolean;
    stackable?: boolean;
    keepInDom?: boolean;
    noFocus?: boolean;
    sidebar?: ComponentChildren;
    isFullPageOnMobile?: boolean;
}
export declare const Modal: FunctionComponent<ModalProps>;

interface MonthCalendarProps {
    /** The month shown, as `YYYY-MM` or a day in it as `YYYY-MM-DD`. The current one by default. */
    month?: string;
    /** The day marked as active in the `single` mode, as `YYYY-MM-DD`. */
    activeDate?: string;
    /** Receives the day clicked, as `YYYY-MM-DD`. */
    onDateClicked?(date: string): void;
    /**
     * Receives the month that a key, a swipe or the wheel moved to, or that a pick in the months or
     * the years view moved to, as `YYYY-MM`. The calendar shows it until `month` changes. In a
     * range mode, a move to a disabled month gives the nearest month that is not disabled.
     */
    onMonthChanged?(month: string): void;
    /** Whether days that have a day note are underlined. On by default. */
    markDayNotes?: boolean;
    /**
     * What a click picks: a single day (`single`, the default), or the start (`rangeStart`) or the
     * end (`rangeEnd`) of the range from `startDate` to `endDate`. In a range mode, the days that
     * would put the start after the end are disabled, as are the months and the years that have
     * no other days.
     */
    mode?: "single" | "rangeStart" | "rangeEnd";
    /** The first day of the range, as `YYYY-MM-DD`. */
    startDate?: string;
    /** The last day of the range, as `YYYY-MM-DD`. */
    endDate?: string;
    /**
     * The view shown: the days of `month` (`days`, the default), the months of its year
     * (`months`), or the years, which scroll (`years`). A click on a month shows its days and a
     * click on a year shows its months, until `view` changes.
     */
    view?: "days" | "months" | "years";
    /** Receives the view that the header label or a click on a month or a year switched to. */
    onViewChanged?(view: "days" | "months" | "years"): void;
    /**
     * Whether the calendar has its header: arrows to the month, the year or the page of years
     * before and after, around a label that switches from the days to the months and from the
     * months to the years. On by default.
     */
    hasHeader?: boolean;
    /** Whether the days view has a column of week numbers. On by default. */
    hasWeekNumbers?: boolean;
    /**
     * Adds columns beside the days to pick a time: the hours, the minutes, and AM or PM on a
     * 12-hour clock. A swipe, a click on a value, the arrows at the ends of a column and, with
     * `enableScrollWheel`, the mouse wheel move its values, and so do Up, Down, Page Up, Page
     * Down, Home and End on a focused column.
     * In a range mode, the columns pick the time of the start or the end. When both are on the
     * same day, the times that would put the start after the end are disabled.
     */
    hasTime?: boolean;
    /** The time picked in the columns in the `single` mode, as `HH:mm`. Midnight by default. */
    time?: string;
    /** The time of the start of the range, picked in the `rangeStart` mode, as `HH:mm`. */
    startTime?: string;
    /** The time of the end of the range, picked in the `rangeEnd` mode, as `HH:mm`. */
    endTime?: string;
    /**
     * Receives the time that a column moved to, as `HH:mm`: in a range mode, the time of the start
     * or the end. The columns show it until the time given for the mode changes. A click on the
     * day of the other end of the range also moves a time that would put the start after the
     * end, to the time of that end.
     */
    onTimeChanged?(time: string): void;
    /**
     * Whether the hours run from 00 to 23, without AM and PM. By default, the clock of the
     * formatting locale set in the options.
     */
    is24HourClock?: boolean;
    /**
     * Whether a turn of the mouse wheel moves the days view to the month before or after, the
     * months view to the year before or after, and a time column to another value. Off by
     * default, so that the wheel scrolls the page that the calendar is on. Turn it on where the
     * calendar is shown in a popup, such as a dropdown. The years view scrolls under the wheel
     * either way.
     */
    enableScrollWheel?: boolean;
    /**
     * The columns and the rows of years that the years view shows at once, 3 by 3 by default.
     * Each is odd and at least 3, so that the year the view opens on is in the middle: an even
     * number counts as the next odd one, so `{ columns: 6, rows: 4 }` shows 7 by 5.
     */
    yearsGridSize?: { columns: number; rows: number };
}
/**
 * The calendar of the calendar launcher, with week numbers and the days of the adjacent months,
 * always six weeks tall. It follows the first day of the week set in the options. For a
 * FullCalendar view, use `Calendar`. The arrow keys, Page Up, Page Down, Home and End move the
 * focus between the days, and Enter clicks the focused one. A swipe sideways on a touch screen,
 * and a turn of the mouse wheel with `enableScrollWheel`, move to the month before or after. The
 * `months` and `years` views take the same keys, and in the months view the swipe and the wheel
 * move to the year before or after. With `hasTime`, it also picks a time.
 */
export declare const MonthCalendar: FunctionComponent<MonthCalendarProps>;

interface NoteAutocompleteProps {
    id?: string;
    inputRef?: RefObject<HTMLInputElement>;
    text?: string;
    placeholder?: string;
    container?: RefObject<HTMLElement | null | undefined>;
    containerStyle?: Css;
    opts?: Record<string, unknown>;
    onChange?: (suggestion: unknown) => void;
    onTextChange?: (text: string) => void;
    onKeyDown?: (e: KeyboardEvent) => void;
    onBlur?: (newValue: string) => void;
    noteIdChanged?: (noteId: string) => void;
    noteId?: string;
}
export declare const NoteAutocomplete: FunctionComponent<NoteAutocompleteProps>;

interface NoteColorPickerProps {
    /** The target note instance (FNote) or its ID string. */
    note: unknown | string | null;
}
export declare const NoteColorPicker: FunctionComponent<NoteColorPickerProps>;

interface NoteLinkProps {
    className?: string;
    containerClassName?: string;
    notePath: string | string[];
    showNotePath?: boolean;
    showNoteIcon?: boolean;
    style?: Css;
    noPreview?: boolean;
    noTnLink?: boolean;
    highlightedTokens?: string[] | null;
    title?: string;
    viewScope?: unknown;
    noContextMenu?: boolean;
    onContextMenu?: (e: MouseEvent) => void;
}
export declare const NoteLink: FunctionComponent<NoteLinkProps>;

interface RawHtmlProps {
    className?: string;
    html?: string | HTMLElement;
    style?: Css;
    onClick?: (e: MouseEvent) => void;
    tabindex?: number;
    dir?: string;
    containerRef?: RefObject<HTMLSpanElement>;
}
export declare const RawHtml: FunctionComponent<RawHtmlProps>;

interface SegmentedChoiceOption<T extends string> {
    value: T;
    /** Can be omitted for an option shown as an icon alone, which then needs a `title`. */
    label?: string;
    /** An icon class without its `bx` prefix, such as `bx-square`. */
    icon?: string;
    /** The SVG markup of an icon drawn in place of `icon`. */
    iconSvg?: string;
    /** The name of an option shown as an icon alone, used as its tooltip. */
    title?: string;
    /** A drawing shown above the label. */
    glyph?: ComponentChildren;
    /** A number shown as a badge after the label. */
    count?: number;
}
interface SegmentedChoiceProps<T extends string> {
    options: SegmentedChoiceOption<T>[];
    /** The `value` of the highlighted option; a value outside the options highlights none. */
    currentValue: string;
    onChange: (newValue: T) => void;
    className?: string;
    disabled?: boolean;
    /** Shows the options as a dropdown instead on a mobile device. */
    collapseOnMobile?: boolean;
}
/** A row of buttons acting as one exclusive choice, with the current option highlighted. */
export declare const SegmentedChoice: <T extends string>(props: SegmentedChoiceProps<T>) => VNode;

interface SliderProps {
    value: number;
    onChange(newValue: number): void;
    min?: number;
    max?: number;
    step?: number;
    title?: string;
}
export declare const Slider: FunctionComponent<SliderProps>;

/**
 * A card whose segments the reader can put in any order, by carrying the grip on a segment or with
 * the keyboard. The order is the caller's: every change is reported through `onChange`, and the
 * card draws whatever it is handed back.
 *
 * `items` are named by a `key` that outlives the order they stand in; `renderItem` draws a segment
 * for a card that shows more than a name, and `itemCreationButtons` puts a row of buttons at the
 * foot of the card that make another entry, answering with nothing where the reader backs out.
 */
interface SortableItem {
    key: string;
    caption?: ComponentChildren;
    icon?: string;
}
interface ItemCreationButton<T extends SortableItem> {
    label: string;
    icon?: string;
    /** Turns the button off, for a caller that cannot make an entry yet. */
    disabled?: boolean;
    onCreateItem: (event?: MouseEvent) => T | undefined | Promise<T | undefined>;
}
interface SortableCardProps<T extends SortableItem> {
    /** See `CardProps`: the words a filter finds the card by, and whether it is filter-only. */
    filterExtraKeywords?: string;
    filterOnly?: boolean;
    items: T[];
    onChange: (items: T[]) => void;
    renderItem?: (item: T, index: number) => ComponentChildren;
    /** Up to three, drawn as a row of buttons at the foot of the card. */
    itemCreationButtons?: ItemCreationButton<T>[];
    /** Which edge of a segment the grip stands on. The trailing one by default. */
    gripPlacement?: "start" | "end";
    /** Whether the reader can reorder the entries. Off, the card has no grip. True by default. */
    isReorderable?: boolean;
    /** Called with the focused entry for a key the card does not handle itself. */
    onItemKeyDown?: (item: T, event: KeyboardEvent) => void;
    selectedKey?: string;
    onSelect?: (key: string) => void;
    heading?: string;
    description?: ComponentChildren;
    actions?: ComponentChildren;
    className?: string;
}
// Generic, as the component itself is: the entries are the caller's own, so what `onChange` and
// `renderItem` are handed is the caller's type and not what this card asks of it.
export declare const SortableCard: <T extends SortableItem>(props: SortableCardProps<T>) => VNode;

/**
 * Generic Tabulator-based data grid. The full Tabulator `Options` surface is loosened here (any option
 * may be passed through); `data` is the row array, `columns` the column definitions, `modules` the
 * Tabulator modules to register, `events` the event handlers and `tabulatorRef` receives the instance.
 */
interface TableProps {
    tabulatorRef?: RefObject<unknown>;
    className?: string;
    data?: unknown[];
    columns?: unknown[];
    modules?: unknown[];
    events?: Record<string, unknown>;
    index?: string;
    footerElement?: unknown;
    onReady?: () => void;
    [option: string]: unknown;
}
export declare const Table: FunctionComponent<TableProps>;

interface TransProps {
    /** The `t()` of `api.useCustomTranslations()`. Without it, the key is one of Trilium's own. */
    t?: (key: string, options?: Record<string, unknown>) => string;
    i18nKey: string;
    /**
     * An element for each tag in the text: `{ Name: <strong /> }` for `<Name>Ada</Name>`. Start the
     * names with a capital letter, as some names in lower case, such as `link`, do not work.
     */
    components?: Record<string, VNode>;
    /** The values of the placeholders. */
    values?: Record<string, unknown>;
    count?: number;
}
/**
 * Shows a text with elements in it, such as a link, whose place depends on the language. A tag in
 * the text only names an element: its attributes are ignored.
 */
export declare const Trans: FunctionComponent<TransProps>;

interface RightPanelWidgetProps {
    id: string;
    title: string;
    children?: ComponentChildren;
    buttons?: ComponentChildren;
    containerRef?: RefObject<HTMLDivElement>;
    contextMenuItems?: unknown[];
    grow?: boolean;
}
export declare const RightPanelWidget: FunctionComponent<RightPanelWidgetProps>;

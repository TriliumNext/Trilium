import "./DateInput.css";

import clsx from "clsx";
import type {
    ButtonHTMLAttributes, LooseInputHTMLAttributes, RefObject, TargetedFocusEvent,
    TargetedKeyboardEvent
} from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import { formatShortcut, joinShortcut } from "../../services/keyboard_shortcut_display";
import { isMobile } from "../../services/utils";
import {
    type DateInputDraft, type DateTextFormat, type DateValueLimits, formatTime,
    getDateValueLimits, getLimitProblem, getTimeLimitsOfDay, getToday, isDateValue, isTimeValue,
    joinDateValue, limitTime, parseDateText, splitDateValue, WHOLE_DAY
} from "../../utils/date_text";
import { formatDateText, getDatePlaceholder, getDateTextFormat } from "../../utils/formatters";
import type { findDay, focusShownView, getTodayDay } from "../launch_bar/Calendar";
import type DatePicker from "./DatePicker";
import { DropdownPanel, type DropdownCloseReason, type DropdownHandle } from "./Dropdown";
import FormTextBox from "./FormTextBox";
import { useUniqueName } from "./hooks/dom";
import { isInsideOrOwned } from "./open_popups";

export interface DateInputProps {
    /**
     * The date as `YYYY-MM-DD`, or with a time as `YYYY-MM-DDTHH:mm`. Empty for no date. A new
     * value ends an edit. To end an edit and show the same value, call `cancel()` on the handle.
     */
    value: string | null | undefined;
    /**
     * Receives the new value in one of the two forms, or `null` for an emptied field. The host
     * gives it back as `value` in the same update.
     */
    onChange(value: string | null): void;
    /** Whether the text can have a time and the picker shows the time columns. Off by default. */
    hasTime?: boolean;
    /** With `hasTime`, whether every value has a time. On by default. */
    isTimeRequired?: boolean;
    /** Whether the field must have a date. Empty text is then not a date. */
    isRequired?: boolean;
    /**
     * The first value that the field accepts, in one of the two forms of `value`. The calendar
     * disables what comes before it. Without it, 1000-01-01.
     */
    minDate?: string;
    /** The last value that the field accepts, in one of the two forms. Without it, 9999-12-31. */
    maxDate?: string;
    /**
     * Whether the field has its calendar button and its dropdown. On by default. Turn it off for
     * a field that drives a calendar elsewhere in the UI.
     */
    hasDropdown?: boolean;
    /** Marks the field as the one that an external calendar edits. */
    isActive?: boolean;
    /** Called when the field takes the focus, or on mobile when it is tapped. */
    onActivate?(): void;
    /** Receives the date and the time that a calendar must show for the field. */
    onDraftChange?(draft: DateInputDraft): void;
    /**
     * Receives what `check()` returns, after the first render and each time it changes, also
     * when the draft stays as it is.
     */
    onCheck?(result: DateInputCommit): void;
    /** Receives the methods that a host calls: the picks of a calendar, the commit, the cancel. */
    dateInputRef?: RefObject<DateInputHandle | null>;
    /** Also turns off the button, the keys of the dropdown and the picks of the handle. */
    disabled?: boolean;
    /** Also turns off the button, the keys of the dropdown and the picks of the handle. */
    readOnly?: boolean;
    className?: string;
    /**
     * Merged onto the text field, or on mobile onto the button: `id`, `aria-label`, `tabIndex`,
     * data attributes. A `readOnly` or `disabled` here counts as the prop of the same name.
     */
    inputProps?: Omit<LooseInputHTMLAttributes<HTMLInputElement>,
        "value" | "type" | "id" | "onChange" | "onInput" | "onBlur"> & { id?: string };
    inputRef?: RefObject<HTMLInputElement | null>;
}

/**
 * What `check()` and `commit()` return. A failure keeps the date of the text when that date
 * passes and only the time fails, as a required time that is missing or a time outside the limits.
 */
export type DateInputCommit =
    | { isValid: true; value: string | null }
    | { isValid: false; date?: string };

/** The methods that a host calls. */
export interface DateInputHandle {
    /** Sets the date and keeps the time, as a click on a day does. */
    pickDate(date: string): void;
    /** Sets the time, or removes it with `undefined`, as a time column does. */
    pickTime(time: string | undefined): void;
    /** Empties the field, as the Clear button does. */
    clear(): void;
    /** Gives a required time that is missing the time that the calendar shows, as _Done_ does. */
    confirmTime(): void;
    /** Returns what `commit()` would return, and changes nothing. */
    check(): DateInputCommit;
    /** Commits the edit, as Enter does, and returns the result. */
    commit(): DateInputCommit;
    /** Ends the edit without a report, as Escape does. */
    cancel(): void;
    /** Focuses the text field, or on mobile the button. */
    focus(): void;
}

/** The time of the examples in the messages: 2:30 PM. */
const EXAMPLE_TIME = "14:30";

const NO_DRAFT: DateInputDraft = { date: undefined, time: undefined };

/**
 * A text field for a date, and with `hasTime` for a date and a time, with a calendar in a
 * dropdown. It reads typed text in the format of the formatting locale, and in other forms only
 * when they have one reading. A commit (Enter, a pick, _Done_, the focus leaving the field and
 * its dropdown, or `commit()`) reports a valid edit as an ISO 8601 value and writes it in the
 * format of the locale; text that is not a date stays, with a message under the field. On mobile,
 * a button that opens the calendar takes the place of the text.
 *
 * With `hasDropdown={false}`, a calendar elsewhere in the UI edits the field: the field sends
 * its draft and its check out (`onDraftChange`, `onCheck`), and takes the picks of that calendar
 * through `dateInputRef`. The host commits, as the field does not commit when the focus leaves.
 */
export default function DateInput(props: DateInputProps) {
    const { className, isActive, inputProps, onActivate, hasDropdown = true } = props;
    const rootRef = useRef<HTMLDivElement>(null);
    const frameRef = useRef<HTMLDivElement>(null);
    const field = useDateField(props, rootRef);
    const dropdown = useDateDropdown(props, field, rootRef);
    const { inputRef } = field;
    const descriptionId = useUniqueName("date-input-description");
    const messageId = useUniqueName("date-input-message");
    const popupId = useUniqueName("date-input-popup");
    const isTimeShown = !!props.hasTime && props.isTimeRequired !== false;
    const placeholder = getDatePlaceholder(isTimeShown);
    const example = formatDateText(getToday(), isTimeShown ? EXAMPLE_TIME : undefined);
    const isMobileForm = isMobile();
    const isLocked = field.isReadOnly || field.isDisabled;
    const describedBy = field.isMarkShown ? `${descriptionId} ${messageId}` : descriptionId;
    const buttonText = field.text || t("date_input.choose_date");
    const buttonTitle = `${t("date_input.open_calendar")} (${joinShortcut(formatShortcut("F4"))})`;
    const buttonAttributes = getButtonAttributes(inputProps);

    useLayoutEffect(() => {
        inputRef.current?.setCustomValidity(field.isValid ? "" : field.message);
    });

    function onKeyDown(e: TargetedKeyboardEvent<HTMLInputElement>) {
        inputProps?.onKeyDown?.(e);
        if (e.defaultPrevented || e.isComposing || !handleKey(e)) return;
        e.preventDefault();
        e.stopPropagation();
    }

    /** Handles a key in the text field, and returns whether the key goes no further. */
    function handleKey(e: KeyboardEvent) {
        if (hasDropdown && !isLocked && dropdown.handleKey(e)) return true;
        if (e.key === "Enter") {
            if (!field.commit().isValid) return true;
            if (!dropdown.isOpen()) return false;
            dropdown.close(true);
            return true;
        }
        if (e.key !== "Escape") return false;
        // Once the popup has loaded, it takes Escape before the field.
        if (dropdown.isOpen()) {
            dropdown.undo();
            return true;
        }
        if (!field.isEditing) return false;
        field.cancel();
        return true;
    }

    const popup = dropdown.module && (
        <DatePopup id={popupId} module={dropdown.module} props={props} draft={field.draft}
            dropdown={dropdown} />
    );

    return (
        <div
            ref={rootRef}
            className={clsx("date-input", className, isActive && "date-input-active",
                field.isMarkShown && "is-invalid", isMobileForm && "date-input-mobile")}
            onFocusOut={hasDropdown ? dropdown.onFocusOut : undefined}
        >
            {isMobileForm && hasDropdown && (
                <DropdownPanel
                    id={inputProps?.id}
                    dropdownRef={dropdown.ref}
                    mobileBottomSheet
                    hasPopup="dialog"
                    autoClose="outside"
                    ready={!!dropdown.module}
                    text={buttonText}
                    hideToggleArrow
                    buttonClassName="date-input-button"
                    buttonProps={{
                        ...buttonAttributes,
                        "aria-describedby": describedBy,
                        onPointerEnter: dropdown.load,
                        onFocus: dropdown.load,
                        onClick: () => onActivate?.()
                    }}
                    disabled={isLocked}
                    dropdownContainerClassName="calendar-dropdown-menu date-input-popup"
                    onShown={dropdown.onShown}
                    onHidden={dropdown.onHidden}
                >
                    {popup}
                </DropdownPanel>
            )}
            {isMobileForm && !hasDropdown && (
                <button
                    type="button"
                    {...buttonAttributes}
                    className="btn select-button date-input-button"
                    disabled={field.isDisabled}
                    aria-describedby={describedBy}
                    onClick={() => onActivate?.()}
                >
                    {buttonText}
                </button>
            )}
            {!isMobileForm && (
                <div ref={frameRef} className="input-group date-input-frame">
                    <FormTextBox
                        {...inputProps}
                        inputRef={inputRef}
                        currentValue={field.text}
                        placeholder={placeholder}
                        autocomplete="off"
                        spellcheck={false}
                        autocapitalize="off"
                        readOnly={field.isReadOnly}
                        disabled={field.isDisabled}
                        role={hasDropdown ? "combobox" : undefined}
                        aria-haspopup={hasDropdown ? "dialog" : undefined}
                        aria-expanded={hasDropdown ? dropdown.isShown : undefined}
                        aria-controls={dropdown.isShown ? popupId : undefined}
                        aria-autocomplete={hasDropdown ? "none" : undefined}
                        aria-invalid={field.isMarkShown || undefined}
                        aria-describedby={describedBy}
                        onChange={field.type}
                        onCompositionStart={field.startComposition}
                        onCompositionEnd={(e) => field.endComposition(e.currentTarget.value)}
                        onFocus={(e) => {
                            inputProps?.onFocus?.(e);
                            if (hasDropdown) dropdown.load();
                            onActivate?.();
                        }}
                        onKeyDown={onKeyDown}
                        onInvalid={field.mark}
                    />
                    {hasDropdown && (
                        <DropdownPanel
                            dropdownRef={dropdown.ref}
                            anchorRef={frameRef}
                            hasPopup="dialog"
                            placement="bottom-start"
                            autoClose="outside"
                            ready={!!dropdown.module}
                            icon="bx-calendar"
                            title={buttonTitle}
                            bareButton
                            noSelectButtonStyle
                            hideToggleArrow
                            buttonClassName="input-group-text date-input-button"
                            buttonProps={{
                                tabIndex: -1,
                                "aria-label": t("date_input.open_calendar"),
                                // The focus stays in the text field.
                                onMouseDown: (e) => e.preventDefault(),
                                onPointerEnter: dropdown.load
                            }}
                            disabled={isLocked}
                            dropdownContainerClassName="calendar-dropdown-menu date-input-popup"
                            onShown={dropdown.onShown}
                            onHidden={dropdown.onHidden}
                            onPlaced={dropdown.focusRequestedGrid}
                        >
                            {popup}
                        </DropdownPanel>
                    )}
                </div>
            )}
            <span id={descriptionId} hidden>
                {t("date_input.format_description", { format: placeholder, example })}
            </span>
            {field.isMarkShown && (
                <div id={messageId} className="date-input-message">{field.message}</div>
            )}
        </div>
    );
}

/** The code of the picker, which a field loads when it is first used. */
interface PickerModule {
    DatePicker: typeof DatePicker;
    focusShownView: typeof focusShownView;
    findDay: typeof findDay;
    getTodayDay: typeof getTodayDay;
}

let pickerModule: Promise<PickerModule> | undefined;

function loadPickerModule() {
    pickerModule ??= Promise.all([ import("./DatePicker"), import("../launch_bar/Calendar") ])
        .then(([ picker, calendar ]) => ({
            DatePicker: picker.default,
            focusShownView: calendar.focusShownView,
            findDay: calendar.findDay,
            getTodayDay: calendar.getTodayDay
        }));
    return pickerModule;
}

type DateField = ReturnType<typeof useDateField>;
type DateDropdown = ReturnType<typeof useDateDropdown>;

interface DatePopupProps {
    id: string;
    module: PickerModule;
    props: DateInputProps;
    draft: DateInputDraft;
    dropdown: DateDropdown;
}

/** The content of the dropdown: a dialog with the picker. */
function DatePopup({ id, module, props, draft, dropdown }: DatePopupProps) {
    const elementRef = useRef<HTMLDivElement>(null);
    const { DatePicker: Picker } = module;
    const { picks } = dropdown;

    useLayoutEffect(() => {
        dropdown.popupRef.current = elementRef.current;
        return () => {
            dropdown.popupRef.current = null;
        };
    }, []);

    return (
        <div
            ref={elementRef} id={id} role="dialog" className="date-input-dialog"
            aria-label={t("date_input.choose_date")}
            onFocusOut={dropdown.onFocusOut} onKeyDown={dropdown.onPopupKeyDown}
        >
            <Picker
                value={draft.date}
                onChange={picks.onChange}
                onClear={props.isRequired ? undefined : picks.onClear}
                enableScrollWheel
                hasTime={props.hasTime}
                time={draft.time}
                onTimeChange={picks.onTimeChange}
                isTimeRequired={props.isTimeRequired}
                onDone={props.hasTime ? picks.onDone : undefined}
                onCancel={props.hasTime ? picks.onCancel : undefined}
                minDate={props.minDate}
                maxDate={props.maxDate}
            />
        </div>
    );
}

/**
 * The dropdown of a field: whether it is open, its keys, the loading of the picker, and the picks
 * of the picker, which go through the actions of the field.
 */
function useDateDropdown(
    props: DateInputProps, field: DateField, rootRef: RefObject<HTMLDivElement | null>
) {
    const ref = useRef<DropdownHandle | null>(null);
    const popupRef = useRef<HTMLDivElement | null>(null);
    const isOpenRef = useRef(false);
    const isGridFocusRequested = useRef(false);
    const [ isShown, setShown ] = useState(false);
    const [ module, setModule ] = useState<PickerModule>();
    const hasTime = !!props.hasTime;

    function load() {
        void loadPickerModule().then(setModule);
    }

    /** Focuses the day of the draft, the tab stop of the grid, or else today if it is enabled. */
    function focusGrid() {
        isGridFocusRequested.current = false;
        const root = popupRef.current;
        if (!module || !root) return;
        const today = field.draft.date ? null : module.findDay(root, module.getTodayDay());
        if (today && today.getAttribute("aria-disabled") !== "true") {
            today.focus({ preventScroll: true });
        } else {
            module.focusShownView(root, { preventScroll: true });
        }
    }

    function open(isGridFocused: boolean) {
        if (isOpenRef.current) {
            if (isGridFocused) focusGrid();
            return;
        }
        isGridFocusRequested.current = isGridFocused;
        load();
        ref.current?.show();
    }

    /** Closes the dropdown from the field, and with `isFocusReturned` focuses the field. */
    function close(isFocusReturned: boolean) {
        ref.current?.hide();
        if (isFocusReturned) field.focus();
    }

    /** Without a time, a pick commits and closes the dropdown. */
    function finishPick() {
        if (hasTime) return;
        field.commit();
        close(true);
    }

    return {
        ref,
        popupRef,
        module,
        isShown,
        load,
        close,
        isOpen: () => isOpenRef.current,
        /** Takes F4, Down, Alt+Down and Alt+Up, and returns whether it took the key. */
        handleKey(e: KeyboardEvent) {
            const isPlain = !e.ctrlKey && !e.metaKey && !e.shiftKey;
            if (e.key === "F4" && isPlain && !e.altKey) {
                if (isOpenRef.current) close(true);
                else open(false);
            } else if (e.key === "ArrowDown" && isPlain) {
                open(true);
            } else if (e.key === "ArrowUp" && isPlain && e.altKey) {
                close(true);
            } else {
                return false;
            }
            return true;
        },
        undo() {
            field.undoPicks();
            close(true);
        },
        focusRequestedGrid() {
            if (isGridFocusRequested.current) focusGrid();
        },
        onShown() {
            isOpenRef.current = true;
            setShown(true);
            field.forgetPicks();
            if (!rootRef.current?.contains(document.activeElement)) field.focus();
        },
        onHidden(reason: DropdownCloseReason) {
            isOpenRef.current = false;
            setShown(false);
            if (reason === "handle") return;
            if (reason === "outside") {
                // A tap on the dimmed page of a phone takes back the picks.
                if (isMobile()) field.undoPicks();
                else field.commit();
                return;
            }
            if (reason === "escape") field.undoPicks();
            field.focus();
        },
        /** Commits and closes once the focus has left the field and its dropdown. */
        onFocusOut(e: TargetedFocusEvent<HTMLElement>) {
            const root = rootRef.current;
            if (!root || isInsideOrOwned(root, e.relatedTarget)) return;
            // A window that loses the focus keeps it in the field.
            if (!document.hasFocus()) return;
            field.commit();
            close(false);
        },
        /** Takes Tab at the last stop of the popup, and Shift+Tab at the first, to the field. */
        onPopupKeyDown(e: TargetedKeyboardEvent<HTMLDivElement>) {
            if (e.key !== "Tab" || e.defaultPrevented) return;
            const stops = getTabStops(e.currentTarget);
            if (e.target !== (e.shiftKey ? stops[0] : stops.at(-1))) return;
            e.preventDefault();
            field.focus();
        },
        picks: {
            onChange(date: string) {
                field.rememberPicks();
                field.pickDate(date);
                finishPick();
            },
            onTimeChange(time: string | undefined) {
                field.rememberPicks();
                field.pickTime(time);
            },
            onClear() {
                field.rememberPicks();
                field.clear();
                finishPick();
            },
            onDone() {
                field.confirmTime();
                if (field.commit().isValid) close(true);
            },
            onCancel() {
                field.undoPicks();
                close(true);
            }
        }
    };
}

/** The attributes of `inputProps` that also fit the button of the mobile form. */
function getButtonAttributes(inputProps: DateInputProps["inputProps"]) {
    const {
        readOnly: _readOnly, disabled: _disabled, onKeyDown: _onKeyDown, onFocus: _onFocus,
        placeholder: _placeholder, ...attributes
    } = inputProps ?? {};
    return attributes as ButtonHTMLAttributes<HTMLButtonElement>;
}

/** The elements of `root` that Tab stops on, in order. */
function getTabStops(root: HTMLElement) {
    const candidates = root.querySelectorAll<HTMLElement>(
        "a[href], button, input, select, textarea, [tabindex]");
    return [ ...candidates ].filter((element) => element.tabIndex >= 0
        && !element.matches(":disabled") && !element.closest("[inert]"));
}

/** What the field keeps between renders. */
interface FieldState {
    /** The `value` of the last render, which tells a new value from the host. */
    value: string | null;
    /** The text of the edit, or `null` while the field shows `value`. */
    text: string | null;
    /** The draft of the edit. Without an edit, the draft is that of `value`. */
    draft: DateInputDraft;
    /** Whether the mark shows while the field fails. */
    isMarked: boolean;
    /** What the last commit reported, which `commit()` returns until the next render. */
    committed: DateInputCommit | null;
    isComposing: boolean;
    /**
     * The text and the draft before the first pick since the dropdown opened or the user typed,
     * which _Cancel_ gives back.
     */
    beforePicks: { text: string | null, draft: DateInputDraft } | null;
}

/** The settings of a field that its checks and its picks follow. */
interface FieldRules {
    hasTime: boolean;
    /** Whether every value has a time. */
    isTimeRequired: boolean;
    isRequired: boolean;
    limits: DateValueLimits;
    format: DateTextFormat;
}

/** What text gives a field: a date with an optional time, or the problem of the text. */
interface TextReading {
    date?: string;
    time?: string;
    problem?: "empty" | "invalid" | "two-digit-year";
}

/** What a commit gives, and the message of a failure. */
interface FieldCheck {
    result: DateInputCommit;
    message: string;
}

/**
 * The state of a field, what a render shows of it, and the actions that change it. The handle
 * of the host gets the actions of {@link DateInputHandle}.
 */
function useDateField(props: DateInputProps, rootRef: RefObject<HTMLDivElement | null>) {
    const latest = useRef(props);
    latest.current = props;
    const ownInputRef = useRef<HTMLInputElement | null>(null);
    const stateRef = useRef<FieldState>({
        value: props.value || null, text: null, draft: NO_DRAFT, isMarked: false,
        committed: null, isComposing: false, beforePicks: null
    });
    const state = stateRef.current;
    const [ , redraw ] = useState(0);
    // The result of the last commit applies until this render.
    state.committed = null;
    // A new value from the host ends the edit.
    const value = props.value || null;
    if (value !== state.value) {
        state.value = value;
        state.text = null;
        state.isMarked = false;
        state.beforePicks = null;
    }
    const actions = useMemo(() => createFieldActions(state, latest, rootRef, () => {
        redraw((count) => count + 1);
    }), []);

    const rules = getRules(props);
    const isEditing = state.text !== null;
    const draft = isEditing ? state.draft : getValueDraft(props.value, props);
    const fieldCheck = state.text === null
        ? checkValue(props.value, rules)
        : checkText(state.text, rules);
    const { result } = fieldCheck;
    if (result.isValid) state.isMarked = false;
    // A value that is not a date or is outside the limits shows the mark at once.
    const isValueMarked = !isEditing && !!props.value;
    useFieldCallbacks(props, draft, result);

    useLayoutEffect(() => {
        const { dateInputRef } = latest.current;
        if (!dateInputRef) return;
        const { pickDate, pickTime, clear, confirmTime, check, commit, cancel, focus } = actions;
        dateInputRef.current = {
            pickDate, pickTime, clear, confirmTime, check, commit, cancel, focus
        };
        return () => {
            dateInputRef.current = null;
        };
    }, [ props.dateInputRef ]);

    return {
        ...actions,
        inputRef: props.inputRef ?? ownInputRef,
        text: state.text ?? getValueText(props.value, props),
        draft,
        isEditing,
        isValid: result.isValid,
        message: fieldCheck.message,
        isMarkShown: !result.isValid && (state.isMarked || isValueMarked),
        isReadOnly: !!(props.readOnly || props.inputProps?.readOnly),
        isDisabled: !!(props.disabled || props.inputProps?.disabled)
    };
}

/**
 * The actions of a field. They read and change `state` at once, so a `commit()` after a pick in
 * the same handler finds the pick, and then `update()` draws the new state.
 */
function createFieldActions(
    state: FieldState, latest: RefObject<DateInputProps>,
    rootRef: RefObject<HTMLDivElement | null>, update: () => void
) {
    const getProps = () => latest.current;
    const getText = () => state.text ?? getValueText(getProps().value, getProps());
    const getDraft = () => (state.text === null
        ? getValueDraft(getProps().value, getProps())
        : state.draft);
    const isLocked = () => {
        const { readOnly, disabled, inputProps } = getProps();
        return !!(readOnly || disabled || inputProps?.readOnly || inputProps?.disabled);
    };

    function setEdit(text: string, draft: DateInputDraft) {
        state.text = text;
        state.draft = draft;
        update();
    }

    function setPick(draft: DateInputDraft) {
        setEdit(draft.date ? formatDateText(draft.date, draft.time) : "", draft);
    }

    function getCheck(): FieldCheck {
        const rules = getRules(getProps());
        if (state.text !== null) return checkText(state.text, rules);
        if (state.committed) return { result: state.committed, message: "" };
        return checkValue(getProps().value, rules);
    }

    /** Takes typed text. During an IME composition, the draft waits for its end. */
    function type(text: string) {
        const draft = state.isComposing
            ? getDraft()
            : getTypedDraft(text, getDraft(), getRules(getProps()));
        state.beforePicks = null;
        setEdit(text, draft);
    }

    return {
        type,
        startComposition() {
            state.isComposing = true;
        },
        endComposition(text: string) {
            state.isComposing = false;
            type(text);
        },
        mark() {
            state.isMarked = true;
            update();
        },
        pickDate(date: string) {
            if (isLocked() || !isDateValue(date)) return;
            const rules = getRules(getProps());
            const reading = readFieldText(getText(), rules);
            // The time of the text, or else the time of the draft.
            const source = reading.time === undefined ? getDraft() : reading;
            let time = rules.hasTime ? source.time : undefined;
            if (time) time = limitTime(date, time, rules.limits);
            setPick({ date, time });
        },
        pickTime(time: string | undefined) {
            const rules = getRules(getProps());
            const isTime = time === undefined || isTimeValue(time);
            if (isLocked() || !rules.hasTime || !isTime) return;
            const text = getText();
            const reading = readFieldText(text, rules);
            if (reading.date) {
                setPick({ date: reading.date, time });
                return;
            }
            // The time waits in the draft for a date. Text that is not a date gets the mark.
            if (reading.problem !== "empty") state.isMarked = true;
            setEdit(text, { ...getDraft(), time });
        },
        clear() {
            if (!isLocked()) setEdit("", NO_DRAFT);
        },
        confirmTime() {
            const rules = getRules(getProps());
            if (isLocked() || !rules.isTimeRequired) return;
            const reading = readFieldText(getText(), rules);
            if (!reading.date || reading.time !== undefined) return;
            const first = getTimeLimitsOfDay(reading.date, rules.limits)?.min ?? WHOLE_DAY.min;
            setPick({ date: reading.date, time: formatTime(first) });
        },
        check() {
            return getCheck().result;
        },
        commit(): DateInputCommit {
            const { result } = getCheck();
            if (!result.isValid) {
                state.isMarked = true;
                update();
                return result;
            }
            if (state.text === null) return result;
            state.text = null;
            state.isMarked = false;
            state.committed = result;
            update();
            const { value, onChange } = getProps();
            if (result.value !== (value || null)) onChange(result.value);
            return result;
        },
        cancel() {
            state.text = null;
            state.isMarked = false;
            update();
        },
        /** Focuses the text field, or on mobile the button. */
        focus() {
            rootRef.current?.querySelector<HTMLElement>("input, button")?.focus();
        },
        /** Keeps what _Cancel_ gives back, before the first pick since the dropdown opened. */
        rememberPicks() {
            state.beforePicks ??= { text: state.text, draft: state.draft };
        },
        forgetPicks() {
            state.beforePicks = null;
        },
        /** Gives back the text and the draft from before the picks. */
        undoPicks() {
            if (!state.beforePicks) return;
            state.text = state.beforePicks.text;
            state.draft = state.beforePicks.draft;
            state.beforePicks = null;
            update();
        }
    };
}

/**
 * Sends the draft and the check to the host after a render, when they changed. The draft is not
 * sent at the first render: the host takes it from `splitDateValue(value)`.
 */
function useFieldCallbacks(props: DateInputProps, draft: DateInputDraft, result: DateInputCommit) {
    const sent = useRef<{ draft?: string, result?: string }>({});
    const draftKey = `${draft.date} ${draft.time}`;
    const resultKey = JSON.stringify(result);
    useLayoutEffect(() => {
        if (sent.current.draft !== undefined && sent.current.draft !== draftKey) {
            props.onDraftChange?.(draft);
        }
        if (sent.current.result !== resultKey) props.onCheck?.(result);
        sent.current = { draft: draftKey, result: resultKey };
    });
}

function getRules(props: DateInputProps): FieldRules {
    const hasTime = !!props.hasTime;
    return {
        hasTime,
        isTimeRequired: hasTime && props.isTimeRequired !== false,
        isRequired: !!props.isRequired,
        limits: getDateValueLimits(props.minDate, props.maxDate),
        format: getDateTextFormat()
    };
}

/** The text of `value`: its date, and its time with `hasTime`, or `value` if it is not a value. */
function getValueText(value: string | null | undefined, { hasTime }: DateInputProps) {
    if (!value) return "";
    const { date, time } = splitDateValue(value);
    return date ? formatDateText(date, hasTime ? time : undefined) : value;
}

function getValueDraft(value: string | null | undefined, { hasTime }: DateInputProps) {
    const { date, time } = splitDateValue(value);
    return { date, time: hasTime ? time : undefined };
}

/**
 * The draft after typing `text`: a reading becomes the draft, with its time or without one, and
 * emptied text leaves no date. Text without a reading keeps `draft`.
 */
function getTypedDraft(text: string, draft: DateInputDraft, rules: FieldRules): DateInputDraft {
    const reading = readFieldText(text, rules);
    if (reading.problem === "empty") return NO_DRAFT;
    if (!reading.date) return draft;
    return { date: reading.date, time: reading.time };
}

function readFieldText(text: string, rules: FieldRules): TextReading {
    if (!text.trim()) return { problem: "empty" };
    const result = parseDateText(text, rules.format, { hasTime: rules.hasTime });
    if (!result) return { problem: "invalid" };
    return "problem" in result ? { problem: result.problem } : result;
}

/** What a commit of the typed `text` gives. */
function checkText(text: string, rules: FieldRules): FieldCheck {
    const reading = readFieldText(text, rules);
    if (reading.problem === "empty") {
        return rules.isRequired ? fail(t("date_input.date_required")) : pass(null);
    }
    if (reading.problem === "two-digit-year") {
        return fail(t("date_input.four_digit_year", { example: getExample(false) }));
    }
    if (!reading.date) {
        return fail(t("date_input.invalid", { example: getExample(rules.isTimeRequired) }));
    }
    const { date, time } = reading;
    const dateProblem = getLimitProblem(date, undefined, rules.limits);
    if (dateProblem) return fail(getLimitMessage(dateProblem, rules));
    // The date passes, so a failure of the time keeps it.
    if (rules.isTimeRequired && !time) {
        return fail(t("date_input.time_required", { example: getExample(true) }), date);
    }
    const timeProblem = getLimitProblem(date, time, rules.limits);
    if (timeProblem) return fail(getLimitMessage(timeProblem, rules), date);
    return pass(joinDateValue({ date, time }) ?? null);
}

/** What a commit gives without an edit: `value` itself, unless it fails. */
function checkValue(value: string | null | undefined, rules: FieldRules): FieldCheck {
    if (!value) return rules.isRequired ? fail(t("date_input.date_required")) : pass(null);
    const { date, time } = splitDateValue(value);
    if (!date) return fail(t("date_input.invalid", { example: getExample(rules.isTimeRequired) }));
    const problem = getLimitProblem(date, rules.hasTime ? time : undefined, rules.limits);
    return problem ? fail(getLimitMessage(problem, rules)) : pass(value);
}

function pass(value: string | null): FieldCheck {
    return { result: { isValid: true, value }, message: "" };
}

function fail(message: string, date?: string): FieldCheck {
    return { result: date ? { isValid: false, date } : { isValid: false }, message };
}

/** The message that names the limit that a date fails, in the format of the field. */
function getLimitMessage(problem: "before_min" | "after_max", rules: FieldRules) {
    const isBeforeMin = problem === "before_min";
    const limit = isBeforeMin ? rules.limits.min : rules.limits.max;
    const { date: day, time } = splitDateValue(limit);
    const date = day ? formatDateText(day, rules.hasTime ? time : undefined) : limit;
    return isBeforeMin
        ? t("date_input.before_min", { date })
        : t("date_input.after_max", { date });
}

/** Today in the format of the field, with an example time. */
function getExample(withTime: boolean) {
    return formatDateText(getToday(), withTime ? EXAMPLE_TIME : undefined);
}

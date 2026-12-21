import "./PickerInput.css";

import clsx from "clsx";
import type {
    ButtonHTMLAttributes, ComponentChildren, LooseInputHTMLAttributes, RefObject,
    TargetedFocusEvent, TargetedKeyboardEvent
} from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import { formatShortcut, joinShortcut } from "../../services/keyboard_shortcut_display";
import { isMobile } from "../../services/utils";
import ActionButton from "./ActionButton";
import { DropdownPanel, type DropdownCloseReason, type DropdownHandle } from "./Dropdown";
import FormTextBox from "./FormTextBox";
import { useUniqueName } from "./hooks/dom";
import { getTabStops, isInsideOrOwned } from "./open_popups";

/** The props that the host of a picker input sets, whatever the kind of the input. */
export interface PickerFieldProps {
    /** The value, in an ISO 8601 form. Empty for none. A new value ends an edit. */
    value: string | null | undefined;
    /** Receives the new value, or `null` for an emptied field. */
    onChange(value: string | null): void;
    /** Whether the field must have a value. Empty text is then not valid. */
    isRequired?: boolean;
    /**
     * Adds an X after the text, which empties the field and commits. It shows while the field
     * has text, and never in a required, read-only or disabled field, or on mobile.
     */
    hasClearButton?: boolean;
    /**
     * A value that an empty field shows in place of its format, in the forms of `value`: on mobile,
     * dimmed on the button.
     */
    placeholderValue?: string;
    /** Also turns off the button, the keys of the dropdown and the picks. */
    disabled?: boolean;
    /** Also turns off the button, the keys of the dropdown and the picks. */
    readOnly?: boolean;
    /**
     * The id of the text field, or on mobile of the button. `OptionCardSection` and `FormGroup` set
     * it to bind their label.
     */
    id?: string;
    className?: string;
    /**
     * Merged onto the text field, or on mobile onto the button: `aria-label`, `tabIndex`, data
     * attributes. A `readOnly` or `disabled` here counts as the prop of the same name.
     */
    inputProps?: Omit<LooseInputHTMLAttributes<HTMLInputElement>,
        "value" | "type" | "id" | "onChange" | "onInput" | "onBlur">;
    inputRef?: RefObject<HTMLInputElement | null>;
}

/** What `check()` and `commit()` return. */
export type FieldCommit = { isValid: true; value: string | null } | { isValid: false };

/** What a commit gives, and the message of a failure. */
export interface FieldCheck<Result extends FieldCommit = FieldCommit> {
    result: Result;
    message: string;
}

/**
 * How a kind of field reads, writes and checks its text. Its functions get text and values that
 * are not empty: the field handles an empty one itself. The field reads the kind at its first
 * render, so pass a constant.
 */
export interface FieldKind<P extends PickerFieldProps, Draft, Picks extends object> {
    /** The draft of an empty field. */
    noDraft: Draft;
    /** The message of an empty field that must have a value. */
    getRequiredMessage(): string;
    /** The text of `value`, in the format of the locale, or `value` if it is not a value. */
    getValueText(value: string, props: P): string;
    /** The draft of `value`, or `noDraft` if it is not a value. */
    getValueDraft(value: string, props: P): Draft;
    /** The text that a pick of `draft` writes. */
    getPickText(draft: Draft, props: P): string;
    /** The draft after typing `text`: its reading, or `draft` for text without one. */
    getTypedDraft(text: string, draft: Draft, props: P): Draft;
    /** What a commit of the typed `text` gives. */
    checkText(text: string, props: P): FieldCheck;
    /** What a commit gives without an edit: `value` itself, unless it fails. */
    checkValue(value: string, props: P): FieldCheck;
    /** The actions that pick a value of this kind, which the field adds to its own. */
    createPicks(editor: FieldEditor<P, Draft>): Picks;
}

/** What the picks of a kind read and change. */
export interface FieldEditor<P, Draft> {
    getProps(): P;
    /**
     * The text that the field shows: the text of the edit, or else the text of `value` or of a
     * commit in the same update.
     */
    getText(): string;
    /** The draft of the edit, or else the draft of `value` or of a commit in the same update. */
    getDraft(): Draft;
    /** Whether the field is read-only or disabled, which turns off the picks. */
    isLocked(): boolean;
    /** Sets the text and the draft of the edit. */
    setEdit(text: string, draft: Draft): void;
    /** Sets the draft of a pick, with its text. */
    setPick(draft: Draft): void;
    /** Shows the mark while the field fails. */
    mark(): void;
}

/** What the render and the dropdown of a picker input use of the state of its field. */
export interface PickerField {
    inputRef: RefObject<HTMLInputElement | null>;
    /** The text that the field shows. */
    text: string;
    /** The text of `placeholderValue`, or an empty string. */
    placeholderText: string;
    isEditing: boolean;
    isValid: boolean;
    /** Why the field fails, or an empty string. */
    message: string;
    isMarkShown: boolean;
    isReadOnly: boolean;
    isDisabled: boolean;
    type(text: string): void;
    startComposition(): void;
    endComposition(text: string): void;
    mark(): void;
    clear(): void;
    commit(): FieldCommit;
    cancel(): void;
    focus(): void;
    forgetPicks(): void;
    undoPicks(): void;
}

/** What a picker input loads for its dropdown, and how it focuses the picker. */
export interface PickerSource<M> {
    /** Loads the code of the picker. The field calls it on each focus and hover. */
    load(): Promise<M>;
    /** Focuses the picker in `popup`, for Down in the field. */
    focus(module: M, popup: HTMLElement): void;
}

/** The dropdown of a picker input, as `usePickerDropdown()` keeps it. */
export type PickerDropdown = ReturnType<typeof usePickerDropdown>;

export interface PickerInputProps {
    /** The class of the kind of field, such as `date-input`. */
    kindClassName: string;
    props: PickerFieldProps;
    field: PickerField;
    dropdown: PickerDropdown;
    rootRef: RefObject<HTMLDivElement | null>;
    /** Whether the field has its button and its dropdown. */
    hasDropdown: boolean;
    /** Marks the field as the one that a picker elsewhere in the UI edits. */
    isActive?: boolean;
    /** Called when the field takes the focus, or on mobile when it is tapped. */
    onActivate?(): void;
    /** The boxicons name of the button, such as `bx-calendar`. */
    icon: string;
    /** The name of the button, such as "Open calendar". */
    openLabel: string;
    /** The name of the dialog, and the text of the mobile button without a value. */
    chooseLabel: string;
    placeholder: string;
    /** A value in the format of the field, which the description of the format shows. */
    example: string;
    /** The picker, once its code has loaded. */
    children?: ComponentChildren;
}

/** The gap, in pixels, between the field and the tip of the dropdown's arrow. */
const ARROW_GAP = 3;
/** The width of the field's focus outline: `.input-group:focus-within` in theme-next/forms.css. */
const FOCUS_OUTLINE_WIDTH = 3;

/**
 * A text field with a button that opens a picker in a dropdown: the view of `DateInput` and
 * `TimeInput`. It renders the state of `usePickerField()` and `usePickerDropdown()`. On mobile, a
 * button that opens the picker takes the place of the text.
 */
export default function PickerInput({
    kindClassName, props, field, dropdown, rootRef, hasDropdown, isActive, onActivate, icon,
    openLabel, chooseLabel, placeholder, example, children
}: PickerInputProps) {
    const { id, className, inputProps } = props;
    const frameRef = useRef<HTMLDivElement>(null);
    const { inputRef } = field;
    const descriptionId = useUniqueName("picker-input-description");
    const messageId = useUniqueName("picker-input-message");
    const popupId = useUniqueName("picker-input-popup");
    const isMobileForm = isMobile();
    const isLocked = field.isReadOnly || field.isDisabled;
    const describedBy = field.isMarkShown ? `${descriptionId} ${messageId}` : descriptionId;
    const isPlaceholderShown = !field.text && !!field.placeholderText;
    const buttonText = field.text || field.placeholderText || chooseLabel;
    const buttonClassName = clsx("picker-input-button",
        isPlaceholderShown && "picker-input-placeholder");
    const buttonTitle = `${openLabel} (${joinShortcut(formatShortcut("F4"))})`;
    const buttonAttributes = getButtonAttributes(inputProps);
    const isClearShown = !!props.hasClearButton && !props.isRequired && !isLocked && !!field.text;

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

    const popup = dropdown.isLoaded && (
        <PickerDialog id={popupId} label={chooseLabel} dropdown={dropdown}>{children}</PickerDialog>
    );

    return (
        <div
            ref={rootRef}
            className={clsx("picker-input", kindClassName, className,
                isActive && "picker-input-active", field.isMarkShown && "is-invalid",
                isMobileForm && "picker-input-mobile")}
            onFocusOut={hasDropdown ? dropdown.onFocusOut : undefined}
        >
            {isMobileForm && hasDropdown && (
                <DropdownPanel
                    id={id}
                    dropdownRef={dropdown.ref}
                    mobileBottomSheet
                    placement="bottom"
                    hasArrow
                    offset={ARROW_GAP}
                    hasPopup="dialog"
                    autoClose="outside"
                    ready={dropdown.isLoaded}
                    text={buttonText}
                    hideToggleArrow
                    buttonClassName={buttonClassName}
                    buttonProps={{
                        ...buttonAttributes,
                        "aria-describedby": describedBy,
                        onPointerEnter: dropdown.load,
                        onFocus: dropdown.load,
                        onClick: () => onActivate?.()
                    }}
                    disabled={isLocked}
                    dropdownContainerClassName="calendar-dropdown-menu picker-input-popup"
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
                    id={id}
                    className={clsx("btn select-button", buttonClassName)}
                    disabled={field.isDisabled}
                    aria-describedby={describedBy}
                    onClick={() => onActivate?.()}
                >
                    {buttonText}
                </button>
            )}
            {!isMobileForm && (
                <div ref={frameRef} className="input-group picker-input-frame">
                    <FormTextBox
                        {...inputProps}
                        id={id}
                        inputRef={inputRef}
                        currentValue={field.text}
                        placeholder={field.placeholderText || placeholder}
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
                    {isClearShown && (
                        // Bootstrap squares the corners of each child of an `.input-group`, which
                        // would cut the round hover of the X, so the X goes in a wrapper.
                        <span className="picker-input-clear">
                            <ActionButton
                                icon="bx bx-x"
                                text={t("date_picker.clear")}
                                tabIndex={-1}
                                // The focus stays in the text field.
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => {
                                    field.clear();
                                    field.commit();
                                    field.focus();
                                }}
                            />
                        </span>
                    )}
                    {hasDropdown && (
                        <DropdownPanel
                            dropdownRef={dropdown.ref}
                            anchorRef={frameRef}
                            hasPopup="dialog"
                            placement="bottom"
                            hasArrow
                            offset={FOCUS_OUTLINE_WIDTH + ARROW_GAP}
                            autoClose="outside"
                            ready={dropdown.isLoaded}
                            icon={icon}
                            title={buttonTitle}
                            bareButton
                            noSelectButtonStyle
                            hideToggleArrow
                            buttonClassName="input-group-text picker-input-button"
                            buttonProps={{
                                tabIndex: -1,
                                "aria-label": openLabel,
                                // The focus stays in the text field.
                                onMouseDown: (e) => e.preventDefault(),
                                onPointerEnter: dropdown.load
                            }}
                            disabled={isLocked}
                            dropdownContainerClassName="calendar-dropdown-menu picker-input-popup"
                            onShown={dropdown.onShown}
                            onHidden={dropdown.onHidden}
                            onPlaced={dropdown.focusRequestedPicker}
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
                <div id={messageId} className="picker-input-message">{field.message}</div>
            )}
        </div>
    );
}

/** The state that a field keeps between renders. */
interface FieldState<Draft> {
    /** The `value` of the last render, which tells a new value from the host. */
    value: string | null;
    /** The text of the edit, or `null` while the field shows `value`. */
    text: string | null;
    /** The draft of the edit. Without an edit, the draft is that of `value`. */
    draft: Draft;
    /** Whether the mark shows while the field fails. */
    isMarked: boolean;
    /**
     * What the last commit reported. Until the next render, `commit()` returns it and the field
     * reads its value in place of `value`, which the host has not given back yet.
     */
    committed: FieldCommit | null;
    isComposing: boolean;
    /**
     * The text and the draft before the first pick since the dropdown opened or the user typed,
     * which _Cancel_ gives back.
     */
    beforePicks: { text: string | null, draft: Draft } | null;
}

/**
 * The state of a picker input, what a render shows of it, and its actions: those of every field
 * and the picks of `kind`. The actions read and change the state at once, so a `commit()` after a
 * pick in the same handler finds the pick, a pick after a `commit()` builds on the committed
 * value, and the field then draws the new state.
 */
export function usePickerField<P extends PickerFieldProps, Draft, Picks extends object>(
    props: P, kind: FieldKind<P, Draft, Picks>, rootRef: RefObject<HTMLElement | null>
) {
    const latest = useRef(props);
    latest.current = props;
    const ownInputRef = useRef<HTMLInputElement | null>(null);
    const stateRef = useRef<FieldState<Draft>>({
        value: props.value || null, text: null, draft: kind.noDraft, isMarked: false,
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
    const actions = useMemo(() => {
        const fieldActions = createFieldActions(state, latest, kind, rootRef, () => {
            redraw((count) => count + 1);
        });
        return { ...fieldActions, ...kind.createPicks(fieldActions) };
    }, []);

    const isEditing = state.text !== null;
    const fieldCheck = actions.getCheck();
    const { result } = fieldCheck;
    if (result.isValid) state.isMarked = false;
    // A value that is not valid shows the mark at once.
    const isValueMarked = !isEditing && !!props.value;

    return {
        ...actions,
        inputRef: props.inputRef ?? ownInputRef,
        text: actions.getText(),
        placeholderText: props.placeholderValue
            ? kind.getValueText(props.placeholderValue, props)
            : "",
        draft: actions.getDraft(),
        result,
        isEditing,
        isValid: result.isValid,
        message: fieldCheck.message,
        isMarkShown: !result.isValid && (state.isMarked || isValueMarked),
        isReadOnly: !!(props.readOnly || props.inputProps?.readOnly),
        isDisabled: !!(props.disabled || props.inputProps?.disabled)
    };
}

/**
 * The dropdown of a picker input: whether it is open, its keys and its focus, and the loading of
 * the picker from `source`. The host wires the picks of the picker to the field.
 */
export function usePickerDropdown<M>(
    field: PickerField, rootRef: RefObject<HTMLDivElement | null>, source: PickerSource<M>
) {
    const ref = useRef<DropdownHandle | null>(null);
    const popupRef = useRef<HTMLDivElement | null>(null);
    const isOpenRef = useRef(false);
    const isFocusRequested = useRef(false);
    const [ isShown, setShown ] = useState(false);
    const [ module, setModule ] = useState<M>();

    function load() {
        // An updater, as the module can be a function.
        void source.load().then((loaded) => setModule(() => loaded));
    }

    function focusPicker() {
        isFocusRequested.current = false;
        const popup = popupRef.current;
        if (module !== undefined && popup) source.focus(module, popup);
    }

    function open(isPickerFocused: boolean) {
        if (isOpenRef.current) {
            if (isPickerFocused) focusPicker();
            return;
        }
        isFocusRequested.current = isPickerFocused;
        load();
        ref.current?.show();
    }

    /** Closes the dropdown from the field, and with `isFocusReturned` focuses the field. */
    function close(isFocusReturned: boolean) {
        ref.current?.hide();
        if (isFocusReturned) field.focus();
    }

    return {
        ref,
        popupRef,
        module,
        isLoaded: module !== undefined,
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
        /** Commits, and closes the dropdown once the commit passes. */
        finish() {
            if (field.commit().isValid) close(true);
        },
        /** Takes back the picks and closes the dropdown, as Escape and _Cancel_ do. */
        undo() {
            field.undoPicks();
            close(true);
        },
        focusRequestedPicker() {
            if (isFocusRequested.current) focusPicker();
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
        }
    };
}

/** Gives `ref` the handle that `create` builds, while the field is mounted. */
export function useInputHandle<H>(ref: RefObject<H | null> | undefined, create: () => H) {
    useLayoutEffect(() => {
        if (!ref) return;
        ref.current = create();
        return () => {
            ref.current = null;
        };
    }, [ ref ]);
}

/** A check that passes with `value`. */
export function pass(value: string | null): FieldCheck {
    return { result: { isValid: true, value }, message: "" };
}

/** A check that fails with `message`. */
export function fail(message: string): FieldCheck {
    return { result: { isValid: false }, message };
}

interface PickerDialogProps {
    id: string;
    label: string;
    dropdown: PickerDropdown;
    children?: ComponentChildren;
}

/** The content of the dropdown: a dialog around the picker. */
function PickerDialog({ id, label, dropdown, children }: PickerDialogProps) {
    const elementRef = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        dropdown.popupRef.current = elementRef.current;
        return () => {
            dropdown.popupRef.current = null;
        };
    }, []);

    return (
        <div
            ref={elementRef} id={id} role="dialog" className="picker-input-dialog"
            aria-label={label}
            onFocusOut={dropdown.onFocusOut} onKeyDown={dropdown.onPopupKeyDown}
        >
            {children}
        </div>
    );
}

/** The actions of every field, with the readers and the writers that the picks of a kind use. */
function createFieldActions<P extends PickerFieldProps, Draft>(
    state: FieldState<Draft>, latest: RefObject<P>, kind: FieldKind<P, Draft, object>,
    rootRef: RefObject<HTMLElement | null>, update: () => void
) {
    const getProps = () => latest.current;

    /** The value of a commit in the same update, or else `value`. */
    function getValue() {
        return state.committed?.isValid ? state.committed.value : getProps().value || null;
    }

    function getText() {
        if (state.text !== null) return state.text;
        const value = getValue();
        return value ? kind.getValueText(value, getProps()) : "";
    }

    function getDraft() {
        if (state.text !== null) return state.draft;
        const value = getValue();
        return value ? kind.getValueDraft(value, getProps()) : kind.noDraft;
    }

    /** What a commit gives now. Without an edit, the result of a commit in the same update. */
    function getCheck(): FieldCheck {
        const props = getProps();
        if (state.text !== null) {
            return state.text.trim() ? kind.checkText(state.text, props) : checkEmpty();
        }
        if (state.committed) return { result: state.committed, message: "" };
        return props.value ? kind.checkValue(props.value, props) : checkEmpty();
    }

    function checkEmpty() {
        return getProps().isRequired ? fail(kind.getRequiredMessage()) : pass(null);
    }

    function isLocked() {
        const { readOnly, disabled, inputProps } = getProps();
        return !!(readOnly || disabled || inputProps?.readOnly || inputProps?.disabled);
    }

    function setEdit(text: string, draft: Draft) {
        state.text = text;
        state.draft = draft;
        update();
    }

    /** Takes typed text. During an IME composition, the draft waits for its end. */
    function type(text: string) {
        let draft = getDraft();
        if (!state.isComposing) {
            draft = text.trim() ? kind.getTypedDraft(text, draft, getProps()) : kind.noDraft;
        }
        state.beforePicks = null;
        setEdit(text, draft);
    }

    return {
        getProps,
        getText,
        getDraft,
        getCheck,
        isLocked,
        setEdit,
        setPick(draft: Draft) {
            setEdit(kind.getPickText(draft, getProps()), draft);
        },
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
        /** Empties the field, as the Clear button does. */
        clear() {
            if (!isLocked()) setEdit("", kind.noDraft);
        },
        /** Returns what `commit()` would return, and changes nothing. */
        check() {
            return getCheck().result;
        },
        /** Commits the edit, as Enter does, and returns the result. */
        commit(): FieldCommit {
            const { result } = getCheck();
            if (!result.isValid) {
                state.isMarked = true;
                update();
                return result;
            }
            if (state.text === null) return result;
            const previous = getValue();
            state.text = null;
            state.isMarked = false;
            state.committed = result;
            update();
            if (result.value !== previous) getProps().onChange(result.value);
            return result;
        },
        /** Ends the edit without a report, as Escape does. */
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

/** The attributes of `inputProps` that also fit the button of the mobile form. */
function getButtonAttributes(inputProps: PickerFieldProps["inputProps"]) {
    const {
        readOnly: _readOnly, disabled: _disabled, onKeyDown: _onKeyDown, onFocus: _onFocus,
        placeholder: _placeholder, ...attributes
    } = inputProps ?? {};
    return attributes as ButtonHTMLAttributes<HTMLButtonElement>;
}

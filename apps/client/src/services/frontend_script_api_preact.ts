// Scripts build their vnodes with core's `h`, so compat's `options.vnode` hook is what gives their
// components `defaultProps` and their numeric styles a `px` unit.
import "preact/compat";

import type { Trans as ScriptTrans } from "@triliumnext/commons/src/lib/script_api_preact.js";
import { type ComponentProps, createContext, Fragment, h, VNode } from "preact";
import * as hooks from "preact/hooks";
import { Trans } from "react-i18next";

import NoteColorPicker from "../menus/custom-items/NoteColorPicker";
import Calendar from "../widgets/collections/calendar/calendar";
import Table from "../widgets/collections/table/tabulator";
import { MonthCalendar } from "../widgets/launch_bar/Calendar";
import ActionButton from "../widgets/react/ActionButton";
import Admonition from "../widgets/react/Admonition";
import Button from "../widgets/react/Button";
import CKEditor from "../widgets/react/CKEditor";
import Collapsible, { ExternallyControlledCollapsible } from "../widgets/react/Collapsible";
import ColorPicker from "../widgets/react/ColorPicker";
import DatePicker from "../widgets/react/DatePicker";
import Dropdown, { DropdownPanel } from "../widgets/react/Dropdown";
import FormCheckbox from "../widgets/react/FormCheckbox";
import FormDropdownList from "../widgets/react/FormDropdownList";
import { FormFileUploadActionButton, FormFileUploadButton } from "../widgets/react/FormFileUpload";
import FormGroup from "../widgets/react/FormGroup";
import { FormDropdownDivider, FormDropdownSubmenu, FormListItem } from "../widgets/react/FormList";
import FormRadioGroup from "../widgets/react/FormRadioGroup";
import FormText from "../widgets/react/FormText";
import FormTextArea from "../widgets/react/FormTextArea";
import FormTextBox from "../widgets/react/FormTextBox";
import FormToggle from "../widgets/react/FormToggle";
import * as hooksContent from "../widgets/react/hooks/content";
import * as hooksDom from "../widgets/react/hooks/dom";
import * as hooksDrag from "../widgets/react/hooks/drag";
import * as hooksEditor from "../widgets/react/hooks/editor";
import * as hooksEvents from "../widgets/react/hooks/events";
import * as hooksHighlight from "../widgets/react/hooks/highlight";
import * as hooksLegacy from "../widgets/react/hooks/legacy";
import * as hooksNote from "../widgets/react/hooks/note";
import * as hooksNoteContext from "../widgets/react/hooks/note_context";
import * as hooksNoteTypes from "../widgets/react/hooks/note_types";
import * as hooksOptions from "../widgets/react/hooks/options";
import * as hooksShortcuts from "../widgets/react/hooks/shortcuts";
import * as hooksTooltip from "../widgets/react/hooks/tooltip";
import * as hooksTree from "../widgets/react/hooks/tree";
import Icon from "../widgets/react/Icon";
import LinkButton from "../widgets/react/LinkButton";
import LoadingSpinner from "../widgets/react/LoadingSpinner";
import { ScriptModal } from "../widgets/react/Modal";
import NoteAutocomplete from "../widgets/react/NoteAutocomplete";
import NoteLink from "../widgets/react/NoteLink";
import RawHtml from "../widgets/react/RawHtml";
import SegmentedChoice from "../widgets/react/SegmentedChoice";
import Slider from "../widgets/react/Slider";
import { SortableCard } from "../widgets/react/SortableCard";
import RightPanelWidget from "../widgets/sidebar/RightPanelWidget";
import { t } from "./i18n";

export interface WidgetDefinition {
    parent: "left-pane" | "center-pane" | "note-detail-pane" | "right-pane",
    render: () => VNode,
    position?: number,
}

export interface WidgetDefinitionWithType extends WidgetDefinition {
    type: "preact-widget"
}

export interface LauncherWidgetDefinitionWithType {
    type: "preact-launcher-widget"
    render: () => VNode
}

export const preactAPI = Object.freeze({
    // Core
    h,
    Fragment,
    createContext,

    /**
     * Method that must be run for widget scripts that run on Preact, using JSX. The method just returns the same definition, reserved for future typechecking and perhaps validation purposes.
     *
     * @param definition the widget definition.
     */
    defineWidget(definition: WidgetDefinition) {
        return {
            type: "preact-widget",
            ...definition
        };
    },

    defineLauncherWidget(definition: Omit<LauncherWidgetDefinitionWithType, "type">) {
        return {
            type: "preact-launcher-widget",
            ...definition
        };
    },

    // Basic widgets
    ActionButton,
    Admonition,
    Button,
    Calendar,
    CKEditor,
    Collapsible, ExternallyControlledCollapsible,
    ColorPicker,
    DatePicker,
    Dropdown, DropdownPanel,
    FormCheckbox,
    FormDropdownList,
    FormFileUploadButton, FormFileUploadActionButton,
    FormGroup,
    FormListItem, FormDropdownDivider, FormDropdownSubmenu,
    FormRadioGroup,
    FormText,
    FormTextArea,
    FormTextBox,
    FormToggle,
    Icon,
    LinkButton,
    LoadingSpinner,
    Modal: ScriptModal,
    MonthCalendar,
    NoteAutocomplete,
    NoteColorPicker,
    NoteLink,
    RawHtml,
    SegmentedChoice,
    Slider,
    SortableCard,
    Table,
    Trans: TranslatedText as typeof ScriptTrans,

    // Specialized widgets
    RightPanelWidget,

    ...hooks,
    ...hooksContent,
    ...hooksDom,
    ...hooksDrag,
    ...hooksEditor,
    ...hooksEvents,
    ...hooksHighlight,
    ...hooksLegacy,
    ...hooksNote,
    ...hooksNoteContext,
    ...hooksNoteTypes,
    ...hooksOptions,
    ...hooksShortcuts,
    ...hooksTooltip,
    ...hooksTree
});

/**
 * `Trans` for scripts. A tag in the text only names an element: its attributes are removed, because
 * `Trans` gives them precedence over the props that the script sets.
 */
function TranslatedText({
    t: translate = (key, options) => t(key, { ...options }), ...props
}: ComponentProps<typeof ScriptTrans>) {
    return h(Trans as unknown as typeof ScriptTrans, {
        ...props,
        t: (key, options) => translate(key, options).replace(TAG, "<$1$2>")
    });
}

/** A tag in a text. The last one can lack its `>`, as `Trans` adds a closing tag at the end. */
const TAG = /<(\/?[\w-]+)[^>]*?(\/?)(?:>|$)/g;

// --- Drift guard ------------------------------------------------------------
// The shared `trilium:preact` component surface lives in @triliumnext/commons
// (self-contained, consumed by the in-editor language service). This fails to compile — naming the offending member — if
// that surface declares a component/helper that's no longer exposed by the real
// `preactAPI` here. (Preact core + hooks are re-exported straight from `preact`,
// so they aren't part of the shared surface and aren't checked.)
type _PublicPreactExports = keyof typeof import("@triliumnext/commons/src/lib/script_api_preact.js");
type _MissingPreactMembers = Exclude<_PublicPreactExports, keyof typeof preactAPI>;
const _preactDriftGuard: [_MissingPreactMembers] extends [never] ? true : _MissingPreactMembers = true;

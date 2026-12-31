import "./CollectionProperties.css";

import { SearchResultDetails, SearchResultDetailsResponse } from "@triliumnext/commons";
import clsx from "clsx";
import { t } from "i18next";
import { ComponentChildren, createContext } from "preact";
import { useContext, useRef, useState } from "preact/hooks";

import appContext from "../../components/app_context";
import FNote from "../../entities/fnote";
import dialogService from "../../services/dialog";
import server from "../../services/server";
import toast from "../../services/toast";
import { getErrorMessage, isShare } from "../../services/utils";
import { ICON_MAPPINGS, resolveViewType, ViewTypeOptions } from "../collections/interface";
import { searchTermsFor } from "../collections/search/SearchResultCard";
import ActionButton from "../react/ActionButton";
import { Card } from "../react/Card";
import Dropdown from "../react/Dropdown";
import { FormDropdownDivider, FormListItem } from "../react/FormList";
import { useTriliumEvent } from "../react/hooks/events";
import { useNoteLabel, useNoteProperty } from "../react/hooks/note";
import { useNoteContext } from "../react/hooks/note_context";
import Icon from "../react/Icon";
import Modal from "../react/Modal";
import {
    CheckBoxProperty, NumberProperty, PropertyHelp, ViewProperty, ViewPropertySection
} from "../react/NotePropertyMenu";
import { bookPropertiesConfig } from "./collection-properties-config";

export const VIEW_TYPE_MAPPINGS: Record<ViewTypeOptions, string> = {
    grid: t("book_properties.grid"),
    list: t("book_properties.list"),
    searchPreview: t("book_properties.search-preview"),
    calendar: t("book_properties.calendar"),
    table: t("book_properties.table"),
    geoMap: t("book_properties.geo-map"),
    board: t("book_properties.board"),
    presentation: t("book_properties.presentation"),
    dashboard: t("book_properties.dashboard"),
    tasks: t("book_properties.tasks")
};

const MAX_OPEN_TABS = 50;

/** Whether a collection shows its archived notes, which every view offers. */
export const INCLUDE_ARCHIVED_PROPERTY: CheckBoxProperty = {
    type: "checkbox",
    icon: "bx bx-archive",
    label: t("book_properties.include_archived_notes"),
    bindToLabel: "includeArchived"
};

/**
 * How many levels below its children a collection shows, for the views that show a whole subtree.
 * Offered in a view's properties dialog only.
 */
export const MAX_NESTING_DEPTH_PROPERTY: NumberProperty & PropertyHelp = {
    type: "number",
    icon: "bx bx-subdirectory-right",
    label: t("book_properties_config.max-nesting-depth"),
    helpTooltip: t("book_properties_config.max-nesting-depth-description"),
    bindToLabel: "maxNestingDepth",
    disabled: (note) => note.type === "search"
};

interface CollectionPropertiesProps {
    note: FNote;
    /** The view's controls on the left of the bar, after the view type switcher and the settings. */
    leftChildren?: ComponentChildren;
    centerChildren?: ComponentChildren;
    rightChildren?: ComponentChildren;
    /** Entries appended below a divider at the end of the settings dropdown. */
    optionsChildren?: ComponentChildren;
}

/**
 * Which of its own controls {@link CollectionProperties} shows, for a collection embedded where its view
 * type cannot change or its settings are out of place, such as on a presentation slide.
 */
export const CollectionControls = createContext({ viewTypeSwitcher: true, viewOptions: true });

/**
 * The bar above a collection that switches its view, sets its options and holds the view's own
 * controls, such as a calendar's navigation. A shared page keeps only the view's own controls, as a
 * visitor cannot change the note, and so does a collection whose `CollectionControls` are all off.
 * Either has no bar for a view without controls of its own, apart from a saved search outside a
 * shared page, whose bar opens its results.
 */
export default function CollectionProperties(props: CollectionPropertiesProps) {
    const controls = useContext(CollectionControls);
    const hasViewControls = !!(props.leftChildren || props.centerChildren || props.rightChildren);
    const hasOwnControls = !isShare
        && (controls.viewTypeSwitcher || controls.viewOptions || props.note.type === "search");
    return hasViewControls || hasOwnControls ? <CollectionPropertiesBar {...props} /> : null;
}

function CollectionPropertiesBar({
    note,
    leftChildren,
    centerChildren,
    rightChildren,
    optionsChildren
}: CollectionPropertiesProps) {
    const [ viewType, setViewType ] = useViewType(note);
    const noteType = useNoteProperty(note, "type");
    const [ isOpening, setIsOpening ] = useState(false);
    const controls = useContext(CollectionControls);

    return ([ "book", "search" ].includes(noteType ?? "") &&
        <div className="collection-properties">
            <div className="left-container">
                {!isShare && <>
                    {controls.viewTypeSwitcher && (
                        <ViewTypeSwitcher noteType={noteType} viewType={viewType} setViewType={setViewType} />
                    )}
                    {controls.viewOptions && (
                        <ViewOptions note={note} viewType={viewType} optionsChildren={optionsChildren} />
                    )}
                </>}
                {leftChildren}
            </div>
            <div className="center-container">
                {centerChildren}
            </div>
            <div className="right-container">
                {rightChildren}
                {noteType === "search" && !isShare && (
                    <OpenAllButton note={note} isOpening={isOpening} setIsOpening={setIsOpening} />
                )}
            </div>
        </div>
    );
}

function OpenAllButton({ note, isOpening, setIsOpening }: {
    note: FNote;
    isOpening: boolean;
    setIsOpening: (value: boolean) => void;
}) {
    const noteIds = note.getChildNoteIds();
    const count = noteIds.length;

    const handleOpenAll = async () => {
        if (count === 0) return;

        if (count > MAX_OPEN_TABS) {
            toast.showError(t("book_properties.open_all_limit_exceeded", { count, max: MAX_OPEN_TABS }));
            return;
        }

        if (count > 10) {
            const confirmed = await dialogService.confirm(t("book_properties.open_all_confirm", { count }));
            if (!confirmed) return;
        }

        setIsOpening(true);
        try {
            const detailsByNoteId = await getResultDetails(note, noteIds);
            const highlightedTokens = note.highlightedTokenInfos ?? note.highlightedTokens;
            for (let i = 0; i < noteIds.length; i++) {
                const noteId = noteIds[i];
                const isLast = i === noteIds.length - 1;
                const searchTerms = searchTermsFor(detailsByNoteId.get(noteId), highlightedTokens);
                await appContext.tabManager.openTabWithNoteWithHoisting(noteId, {
                    activate: isLast,
                    viewScope: searchTerms?.length ? { searchTerms } : null
                });
            }
        } finally {
            setIsOpening(false);
        }
    };

    return (
        <ActionButton
            icon={isOpening ? "bx bx-loader-alt bx-spin" : "bx bx-window-open"}
            text={t("book_properties.open_all_in_tabs_tooltip")}
            onClick={handleOpenAll}
            disabled={count === 0 || isOpening}
        />
    );
}

/**
 * The details of the results being opened, for `searchTermsFor()` to read their matched terms.
 * Empty if the request fails, so the tabs still open and fall back to the query's tokens.
 */
async function getResultDetails(searchNote: FNote, noteIds: string[]) {
    try {
        const { results } = await server.post<SearchResultDetailsResponse>(
            `search-note/${searchNote.noteId}/result-details`, { noteIds }
        );
        return new Map(results.map((details) => [ details.noteId, details ]));
    } catch (e) {
        logError(`Could not load the matched terms of search note '${searchNote.noteId}': ${getErrorMessage(e)}`);
        return new Map<string, SearchResultDetails>();
    }
}

export function useViewType(note: FNote | null | undefined) {
    const [ viewType, setViewType ] = useNoteLabel(note, "viewType");
    return [ resolveViewType(note, viewType) ?? "grid", setViewType ] as const;
}

function ViewTypeSwitcher({ noteType, viewType, setViewType }: {
    noteType: string | null | undefined;
    viewType: ViewTypeOptions;
    setViewType: (newValue: ViewTypeOptions) => void;
}) {
    // The search preview fetches a saved search's result details, so only search notes offer it.
    // The basic views stay above the divider, the richer collection views below it.
    const isSearchNote = noteType === "search";
    const basicViewTypes: ViewTypeOptions[] = isSearchNote
        ? [ "searchPreview", "list", "grid" ]
        : [ "grid", "list" ];
    const otherViewTypes = (Object.keys(VIEW_TYPE_MAPPINGS) as ViewTypeOptions[])
        .filter((key) => key !== "searchPreview" && !basicViewTypes.includes(key));
    const renderViewType = (key: ViewTypeOptions) => (
        <FormListItem
            key={key}
            onClick={() => setViewType(key)}
            checked={viewType === key}
            checkable
            icon={ICON_MAPPINGS[key]}
            badges={key === "dashboard" || key === "tasks" ? [{ text: t("note_types.beta-feature") }] : undefined}
        >{VIEW_TYPE_MAPPINGS[key]}</FormListItem>
    );
    // Keyboard shortcut
    const dropdownContainerRef = useRef<HTMLDivElement>(null);
    const { ntxId: ownNtxId } = useNoteContext();
    useTriliumEvent("toggleRibbonTabBookProperties", ({ ntxId }) => {
        if (!ownNtxId || ntxId !== ownNtxId) return;
        dropdownContainerRef.current?.querySelector("button")?.focus();
    });

    return (
        <Dropdown
            dropdownContainerRef={dropdownContainerRef}
            text={<>
                <Icon icon={ICON_MAPPINGS[viewType]} />&nbsp;
                {VIEW_TYPE_MAPPINGS[viewType]}
            </>}
        >
            {basicViewTypes.map(renderViewType)}
            <FormDropdownDivider />
            {otherViewTypes.map(renderViewType)}
        </Dropdown>
    );
}

function ViewOptions({ note, viewType, optionsChildren }: {
    note: FNote,
    viewType: ViewTypeOptions,
    optionsChildren?: ComponentChildren
}) {
    const properties = bookPropertiesConfig[viewType].properties;

    return (
        <Dropdown
            buttonClassName="bx bx-cog icon-action"
            hideToggleArrow
            mobileBottomSheet
        >
            {properties.map((property, index) => (
                <ViewProperty key={index} note={note} property={property} />
            ))}
            {properties.length > 0 && <FormDropdownDivider />}

            <ViewProperty note={note} property={{
                type: "checkbox",
                icon: "bx bx-hide",
                label: t("book_properties.hide_child_notes"),
                bindToLabel: "subtreeHidden"
            } as CheckBoxProperty} />

            <ViewProperty note={note} property={INCLUDE_ARCHIVED_PROPERTY} />

            {optionsChildren && <>
                <FormDropdownDivider />
                {optionsChildren}
            </>}
        </Dropdown>
    );
}

/**
 * Which notes a collection gathers, as opposed to how its view draws them: a card shared by the
 * properties dialogs, placed after their General card.
 */
export function IncludedNotesCard({ note, archivedLabel }: {
    note: FNote;
    /** Names the archived toggle in the view's own words, such as a board's cards and columns. */
    archivedLabel?: string;
}) {
    const archivedProperty = archivedLabel
        ? { ...INCLUDE_ARCHIVED_PROPERTY, label: archivedLabel }
        : INCLUDE_ARCHIVED_PROPERTY;

    return (
        <Card className="collection-included-notes" heading={t("book_properties.included_notes")}>
            <ViewPropertySection note={note} property={archivedProperty} />
            <ViewPropertySection note={note} property={MAX_NESTING_DEPTH_PROPERTY} />
        </Card>
    );
}

/**
 * The dialog holding a collection's settings beyond its bar, such as its templates, as a column of
 * cards.
 */
export function CollectionPropertiesDialog({ className, title, show, stackable, onHidden, children }: {
    className: string;
    title: string;
    show: boolean;
    /** Opens over a dialog already shown, such as the new-event sheet on a phone. */
    stackable?: boolean;
    onHidden: () => void;
    children: ComponentChildren;
}) {
    return (
        <Modal
            className={clsx("collection-properties-dialog", className)}
            portal
            title={title}
            size="lg"
            scrollable
            show={show}
            stackable={stackable}
            onHidden={onHidden}
        >
            {children}
        </Modal>
    );
}

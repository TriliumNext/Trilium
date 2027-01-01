import "./Empty.css";

import { useContext, useEffect, useRef, useState } from "preact/hooks";

import appContext from "../../components/app_context";
import FNote from "../../entities/fnote";
import { t } from "../../services/i18n";
import search from "../../services/search";
import { isMobile } from "../../services/utils";
import FormGroup from "../react/FormGroup";
import NoteAutocomplete, { type NoteAutocompleteHandle } from "../react/NoteAutocomplete";
import { ParentComponent } from "../react/react_utils";
import { TypeWidgetProps } from "./type_widget";

export default function Empty({ ntxId }: TypeWidgetProps) {
    return (
        <>
            <WorkspaceSwitcher ntxId={ntxId ?? null} />
            <NoteSearch ntxId={ntxId ?? null} />
        </>
    );
}

function NoteSearch({ ntxId }: { ntxId: string | null }) {
    if (isMobile()) {
        return <MobileNoteSearch />;
    }

    return <DesktopNoteSearch ntxId={ntxId} />;
}

function MobileNoteSearch() {
    return (
        <div
            className="empty-tab-search-mobile"
            onClick={() => appContext.triggerCommand("jumpToNote")}
        >
            <span className="bx bx-search empty-tab-search-mobile-icon" />
            <span className="empty-tab-search-mobile-placeholder">{t("empty.search_placeholder")}</span>
        </div>
    );
}

function DesktopNoteSearch({ ntxId }: { ntxId: string | null }) {
    const resultsContainerRef = useRef<HTMLDivElement>(null);
    const handleRef = useRef<NoteAutocompleteHandle>(null);

    useEffect(() => {
        handleRef.current?.showRecentNotes();
    }, []);

    return (
        <>
            <FormGroup name="empty-tab-search" label={t("empty.open_note_instruction")} className="empty-tab-search">
                <NoteAutocomplete
                    placeholder={t("empty.search_placeholder")}
                    container={resultsContainerRef}
                    handleRef={handleRef}
                    opts={{
                        hideGoToSelectedNoteButton: true,
                        allowCreatingNotes: true,
                        allowJumpToSearchNotes: true,
                    }}
                    onChange={suggestion => {
                        if (!suggestion?.notePath) {
                            return false;
                        }
                        const activeNoteContext = appContext.tabManager.getNoteContextById(ntxId) ?? appContext.tabManager.getActiveContext();
                        if (activeNoteContext) {
                            activeNoteContext.setNote(suggestion.notePath);
                        }
                    }}
                />
            </FormGroup>
            <div ref={resultsContainerRef} className="note-detail-empty-results" />
        </>
    );
}

function WorkspaceSwitcher({ ntxId }: { ntxId: string | null }) {
    const [ workspaceNotes, setWorkspaceNotes ] = useState<FNote[]>();
    const parentComponent = useContext(ParentComponent);

    function refresh() {
        search.searchForNotes("#workspace #!template").then(setWorkspaceNotes);
    }

    useEffect(refresh, []);

    return (
        <div class="workspace-notes">
            {workspaceNotes?.map(workspaceNote => (
                <div
                    className="workspace-note"
                    title={t("empty.enter_workspace", { title: workspaceNote.title })}
                    onClick={() => parentComponent?.triggerCommand("hoistNote", { noteId: workspaceNote.noteId, ntxId })}
                >
                    <div className={`${workspaceNote.getIcon()} workspace-icon`} />
                    <div>{workspaceNote.title}</div>
                </div>
            ))}
        </div>
    );
}

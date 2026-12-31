// Also imported by the map itself, which the styles of its container belong to: the header's are
// wanted before it has finished loading, so they cannot wait for that module to arrive.
import "./NoteMap.css";

import appContext from "../../components/app_context";
import { t } from "../../services/i18n";
import ActionButton from "../react/ActionButton";
import { useActiveNoteContext } from "../react/hooks/tree";
import LazyComponent from "../react/LazyComponent";
import RightPanelWidget from "./RightPanelWidget";
import SidebarHelp from "./SidebarHelp";

/**
 * The card is rendered here and the map itself loaded on demand from within it, rather than the whole
 * widget being loaded on demand from the pane: the lazy wrapper is a `display: contents` element, which
 * leaves no box but is still an element as far as selectors are concerned, so a card behind it is no
 * longer a child of the tab body and misses everything the pane styles by that relation — its dividing
 * border, the first card's header padding, the sharing out of the tab's height.
 *
 * It is the one card of the tab that grows, taking whatever room the lists below it leave over — a
 * map is worth whatever height it is given, and there is no height at which it is finished being
 * read, which is true of none of the lists. Where it stops being squeezed is in NoteMap.css.
 */
export default function NoteMap() {
    const { notePath } = useActiveNoteContext();

    return (
        <RightPanelWidget
            id="noteMap"
            title={t("note_map.title")}
            buttons={<>
                <SidebarHelp section="noteMap" />
                {/* One rung of the same ladder the quick-edit popup already offers: a press here takes the
                    map from a card to the greater part of the window, and the popup's own expand takes it
                    on to a tab. What it opens is this card's own map, drawn in `expanded` mode: the
                    connections map of the same note.

                    The popup rather than a split, because a map that sits beside the note
                    being read looks as though it follows it and doesn't; a glance that goes away when it
                    has sent the reader somewhere makes no such promise. */}
                {notePath && (
                    <ActionButton
                        icon="bx bx-expand-alt"
                        text={t("note_map.expand")}
                        onClick={() => void appContext.triggerCommand("openInPopup", {
                            noteIdOrPath: notePath,
                            viewScope: { viewMode: "note-map" }
                        })}
                    />
                )}
            </>}
            grow
            noPadding
        >
            <LazyComponent loader={() => import("./NoteMapGraph.jsx")} />
        </RightPanelWidget>
    );
}

import { type CommandNames } from "../../../components/app_context";
import FNote from "../../../entities/fnote";
import contextMenu, { type ContextMenuEvent, type MenuItem } from "../../../menus/context_menu";
import NoteColorPicker from "../../../menus/custom-items/NoteColorPicker";
import link_context_menu from "../../../menus/link_context_menu";
import branches from "../../../services/branches";
import { t } from "../../../services/i18n";

export default function openWidgetContextMenu(note: FNote, notePath: string, branchId: string, e: ContextMenuEvent, { isReadOnly, onRefresh }: {
    /** Whether the dashboard is read-only, which leaves out removing the widget and its color picker. */
    isReadOnly: boolean;
    /** When provided (i.e. the widget is a render note or web view), adds a "Refresh" item that re-renders it. */
    onRefresh?: () => void;
}) {
    const items: MenuItem<CommandNames>[] = [ ...link_context_menu.getItems(e) ];

    if (onRefresh) {
        items.push({ kind: "separator" });
        items.push({ title: t("dashboard_view.refresh-widget"), uiIcon: "bx bx-refresh", handler: () => onRefresh() });
    }

    if (!isReadOnly) {
        items.push({ kind: "separator" });
        items.push({ title: t("dashboard_view.remove-widget"), uiIcon: "bx bx-trash", handler: () => branches.deleteNotes([ branchId ], false, false) });
        items.push({ kind: "separator" });
        items.push({ kind: "custom", componentFn: () => NoteColorPicker({ note }) });
    }

    contextMenu.show({
        x: e.pageX,
        y: e.pageY,
        items,
        selectMenuItemHandler: ({ command }) => link_context_menu.handleLinkContextMenuItem(command, e, notePath)
    });
}

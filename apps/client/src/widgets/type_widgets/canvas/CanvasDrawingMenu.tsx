import { MainMenu, useDevice } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { RefObject } from "preact";

import Icon from "../../react/Icon";
import { DEFAULT_SIDEBAR, SEARCH_TAB, useExcalidrawTranslation } from "./CanvasEmbedTools";

interface CanvasDrawingMenuProps {
    apiRef: RefObject<ExcalidrawImperativeAPI | null>;
    isEditable: boolean;
}

/** The main menu of Excalidraw in a canvas drawing. Renders inside `<Excalidraw>`. */
export default function CanvasDrawingMenu({ apiRef, isEditable }: CanvasDrawingMenuProps) {
    const { t } = useExcalidrawTranslation();

    return (
        <MainMenu>
            <MainMenu.DefaultItems.LoadScene />
            <MainMenu.DefaultItems.SaveAsImage />
            <MainMenu.Separator />
            <MainMenu.Item
                icon={<Icon icon="bx bx-search" />}
                onSelect={() => apiRef.current?.toggleSidebar({
                    name: DEFAULT_SIDEBAR, tab: SEARCH_TAB, force: true
                })}
            >
                {t("search.title")}
            </MainMenu.Item>
            {isEditable && (
                <MainMenu.Item
                    icon={<Icon icon="bx bx-library" />}
                    onSelect={() => apiRef.current?.toggleSidebar({ name: DEFAULT_SIDEBAR })}
                >
                    {t("toolBar.library")}
                </MainMenu.Item>
            )}
            <MainMenu.DefaultItems.Help />
        </MainMenu>
    );
}

/**
 * The main menu of Excalidraw in a canvas note. On the desktop layout, the menu of
 * `CanvasToolChooser` holds the background. Renders inside `<Excalidraw>`.
 */
export function CanvasNoteMenu() {
    const isPhoneLayout = useDevice().editor.isMobile;

    return (
        <MainMenu>
            <MainMenu.DefaultItems.LoadScene />
            <MainMenu.DefaultItems.Help />
            <MainMenu.DefaultItems.ClearCanvas />
            {isPhoneLayout && <MainMenu.DefaultItems.ChangeCanvasBackground />}
        </MainMenu>
    );
}

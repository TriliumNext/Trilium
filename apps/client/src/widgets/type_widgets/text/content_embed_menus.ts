import type { RefObject } from "preact";
import { useEffect, useMemo } from "preact/hooks";

import type { CommandNames } from "../../../components/app_context";
import contextMenu, {
    type ContextMenuOptions, type ContextMenuPlace, type MenuItem
} from "../../../menus/context_menu";
import linkContextMenu from "../../../menus/link_context_menu";
import { keepEditorFocused } from "../../../menus/text_editor_context_menu";
import {
    type ContentEmbedTool, type ContentEmbedToolbarItem, type ContentEmbedToolProvider,
    registerContentEmbedTools
} from "./content_embed_tools";
import { findTextEditorAround } from "./editable_embed";

/** A menu that a button of the embed toolbar opens below it. */
export interface ContentEmbedMenu {
    id: string;
    /** The name of the menu, shown as the tooltip of its button. */
    title: string;
    /** The text of the button, such as the current setting. */
    text: string;
    items: MenuItem<CommandNames>[];
    /** Offers an input at the top of the menu that filters its items. */
    filterable?: boolean;
}

/** A command of the content that a button of the embed toolbar runs. */
export interface ContentEmbedCommand {
    id: string;
    /** The name of the command, shown as the tooltip of its button. */
    title: string;
    /** The SVG of the icon of its button. */
    icon: string;
    run(): void;
}

/** What `ContentEmbedMenus` adds to the embed toolbar besides its buttons. */
export interface ContentEmbedMenusOptions {
    /** Whether the toolbar and the menu of the embed offer the Editable toggle. On by default. */
    hasEditableFlag?: boolean;
    /** An SVG icon that the box size dropdown shows in place of the name of the box size. */
    boxSizeIcon?: string;
    /** The items of the embed toolbar to hide. The menu of the embed still offers them. */
    hiddenToolbarItems?: readonly ContentEmbedToolbarItem[];
    /** Whether the toolbar and the menu of the embed set where it is placed in the text. */
    hasPositions?: boolean;
    /** The name that the mobile formatting toolbar gives the buttons of the embed. */
    toolbarTitle?: string;
    /** Whether the content takes the text that the toolbar of the text editor inserts. */
    acceptsText?: boolean;
}

/**
 * Adds a button for each of `commands` and `menus` to the toolbar of the embed around `rootRef`,
 * besides the Editable toggle unless `hasEditableFlag` is off, and `menuItems` to the menu of the
 * embed. All follow their arguments as they change.
 */
export function useContentEmbedMenus(
    rootRef: RefObject<HTMLElement | null>,
    menus: ContentEmbedMenu[],
    menuItems: MenuItem<CommandNames>[] = [],
    {
        commands = [], hasEditableFlag = true, boxSizeIcon, hiddenToolbarItems,
        hasPositions = false, toolbarTitle, acceptsText = false
    }: ContentEmbedMenusOptions & { commands?: ContentEmbedCommand[] } = {}
) {
    // The toolbar reads the options when the provider of the selected embed changes.
    const provider = useMemo(
        () => new ContentEmbedMenus(rootRef, {
            hasEditableFlag, boxSizeIcon, hiddenToolbarItems, hasPositions, toolbarTitle,
            acceptsText
        }),
        [
            rootRef, hasEditableFlag, boxSizeIcon, hiddenToolbarItems, hasPositions, toolbarTitle,
            acceptsText
        ]
    );

    useEffect(() => provider.setMenus(menus, menuItems, commands));

    useEffect(() => {
        const root = rootRef.current;
        if (!root) return;

        return registerContentEmbedTools(root, provider);
    }, [ rootRef, provider ]);
}

/** The buttons of the embed toolbar that run commands, and those that open menus. */
export class ContentEmbedMenus implements ContentEmbedToolProvider {
    readonly hasEditableFlag: boolean;
    readonly boxSizeIcon: string | undefined;
    readonly hiddenToolbarItems: readonly ContentEmbedToolbarItem[] | undefined;
    readonly hasPositions: boolean;
    readonly toolbarTitle: string | undefined;
    readonly acceptsText: boolean;
    private menus: ContentEmbedMenu[] = [];
    private menuItems: MenuItem<CommandNames>[] = [];
    private commands: ContentEmbedCommand[] = [];
    /** The menu that is open, whose button shows as on. */
    private openMenuId: string | null = null;
    /** The menu that closed last. */
    private closedMenuId: string | null = null;
    private listeners = new Set<() => void>();
    /** The tools as last notified, to notify the listeners only when they change. */
    private shownTools = "";

    constructor(
        private readonly rootRef: RefObject<HTMLElement | null>,
        {
            hasEditableFlag = true, boxSizeIcon, hiddenToolbarItems, hasPositions = false,
            toolbarTitle, acceptsText = false
        }: ContentEmbedMenusOptions = {}
    ) {
        this.hasEditableFlag = hasEditableFlag;
        this.boxSizeIcon = boxSizeIcon;
        this.hiddenToolbarItems = hiddenToolbarItems;
        this.hasPositions = hasPositions;
        this.toolbarTitle = toolbarTitle;
        this.acceptsText = acceptsText;
    }

    /** Sets the menus and the commands of the buttons, and the items of the menu of the embed. */
    setMenus(
        menus: ContentEmbedMenu[],
        menuItems: MenuItem<CommandNames>[] = [],
        commands: ContentEmbedCommand[] = []
    ) {
        this.menus = menus;
        this.menuItems = menuItems;
        this.commands = commands;
        this.update();
    }

    getMenuItems() {
        return this.menuItems;
    }

    getTools(): ContentEmbedTool[] {
        const commands = this.commands.map(({ id, title, icon }) => ({
            id, label: title, icon, group: "commands"
        }));
        const menus = this.menus.map(({ id, title, text }) => ({
            id,
            label: title,
            text,
            opensMenu: true,
            isOn: id === this.openMenuId,
            group: "menus"
        }));
        return [ ...commands, ...menus ];
    }

    execute(id: string) {
        this.commands.find((command) => command.id === id)?.run();
    }

    openMenu(id: string, anchor: HTMLElement) {
        const menu = this.menus.find((candidate) => candidate.id === id);
        // A press on the button of the open menu only closes the menu.
        if (!menu || (contextMenu.dismissedByLastPress && this.closedMenuId === id)) return;

        const { pageX, pageY } = linkContextMenu.getOriginBelow(anchor);
        showMenuFromEmbed(this.rootRef.current, menu, { x: pageX, y: pageY }, {
            onShow: () => this.setOpenMenu(id),
            onHide: () => {
                this.closedMenuId = id;
                this.setOpenMenu(null);
            }
        });
    }

    subscribe(callback: () => void) {
        this.listeners.add(callback);
        return () => {
            this.listeners.delete(callback);
        };
    }

    private setOpenMenu(id: string | null) {
        this.openMenuId = id;
        this.update();
    }

    private update() {
        const shownTools = JSON.stringify(this.getTools());
        if (shownTools !== this.shownTools) {
            this.shownTools = shownTools;
            for (const listener of this.listeners) {
                listener();
            }
        }
    }
}

/**
 * Opens `menu` at `place`. The text editor around `element`, which is in an embed, stays focused
 * while the menu is up.
 */
export function showMenuFromEmbed(
    element: HTMLElement | null,
    { items, filterable, focusFilter }: Pick<
        ContextMenuOptions<CommandNames>, "items" | "filterable" | "focusFilter"
    >,
    place: ContextMenuPlace,
    { onShow, onHide }: { onShow: () => void; onHide: () => void }
) {
    const editor = findTextEditorAround(element);
    const editorFocus = editor && keepEditorFocused(editor);
    void contextMenu.show({
        ...place,
        items,
        filterable,
        focusFilter,
        selectMenuItemHandler: () => {},
        onShow: (container) => {
            editorFocus?.onShow?.(container);
            onShow();
        },
        onHide: () => {
            editorFocus?.onHide?.();
            onHide();
        }
    });
}

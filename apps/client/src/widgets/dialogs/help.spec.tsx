import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import keyboardActions from "../../services/keyboard_actions";
import { renderInto } from "../../test/render";
import type { ModalProps } from "../react/Modal";
import { ParentComponent } from "../react/react_utils";
import HelpDialog from "./help";

vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../react/Modal", () => ({
    default: ({ children, customTitleBarButtons, onHidden, show }: ModalProps) => (show
        ? (
            <div className="modal-stub">
                <button className="modal-close" onClick={onHidden} />
                {customTitleBarButtons?.map((button) => button && (
                    <button
                        key={button.iconClassName}
                        className={button.iconClassName}
                        onClick={button.onClick}
                    />
                ))}
                {children}
            </div>
        )
        : null)
}));

const ALT = "keyboard_shortcut_keys.alt";

describe("HelpDialog", () => {
    afterEach(() => vi.restoreAllMocks());

    it("lists the configured shortcuts, joining those of a pair of commands", async () => {
        const { container } = await openHelp({
            jumpToNote: [ "CommandOrControl+J" ],
            moveNoteUp: [ "Alt+F1" ],
            moveNoteDown: [ "Alt+F2", "Alt+F3" ],
            backInNoteHistory: []
        });

        await vi.waitFor(() => {
            expect(keysOf(container, "help.moveNoteUpDown"))
                .toEqual([ ALT, "F1", ALT, "F2", ALT, "F3" ]);
        });
        expect(keysOf(container, "help.showJumpToNoteDialog")).toContain("J");
        // An action without a shortcut, and a command without an action.
        for (const description of [ "help.goBackForwards", "help.quickSearch" ]) {
            expect(rowOf(container, description).textContent).toContain("help.notSet");
        }
        expect(rowOf(container, "help.moveNoteUpDown").textContent).not.toContain("help.notSet");
        // A shortcut that is not configurable.
        expect(keysOf(container, "help.jumpToParentNote")).toHaveLength(1);
    });

    it("opens the settings of the shortcuts, and closes", async () => {
        const { container } = await openHelp({});
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        container.querySelector<HTMLElement>(".bxs-pencil")?.click();
        expect(triggerCommand)
            .toHaveBeenCalledExactlyOnceWith("showOptions", { section: "_optionsShortcuts" });

        await act(async () => container.querySelector<HTMLElement>(".modal-close")?.click());
        expect(container.querySelector(".modal-stub")).toBeNull();
    });

    async function openHelp(shortcuts: Record<string, string[]>) {
        vi.spyOn(keyboardActions, "getAction").mockImplementation((async (name: string) => (
            name in shortcuts ? { effectiveShortcuts: shortcuts[name] } : undefined
        )) as unknown as typeof keyboardActions.getAction);
        const component = new Component();
        const container = renderInto(
            <ParentComponent.Provider value={component}><HelpDialog /></ParentComponent.Provider>
        );
        expect(container.querySelector(".modal-stub")).toBeNull();
        await act(async () => {
            await component.handleEvent("showCheatsheet", {});
        });
        expect(container.querySelector(".modal-stub")).not.toBeNull();
        return { container };
    }

    function rowOf(container: Element, description: string) {
        const row = [ ...container.querySelectorAll("li") ]
            .find((item) => item.textContent?.endsWith(description));
        if (!row) throw new Error(`The dialog has no row for ${description}.`);
        return row;
    }

    function keysOf(container: Element, description: string) {
        return [ ...rowOf(container, description).querySelectorAll("kbd") ]
            .map((key) => key.textContent);
    }
});

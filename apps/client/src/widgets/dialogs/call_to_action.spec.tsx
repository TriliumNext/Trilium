import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import options from "../../services/options";
import utils from "../../services/utils";
import { renderInto } from "../../test/render";
import type { ModalProps } from "../react/Modal";
import CallToActionDialog from "./call_to_action";
import { dismissCallToAction, getCallToActions } from "./call_to_action_definitions";

const platform = vi.hoisted(() => ({ isMac: false }));

vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/utils")>()),
    isMac: () => platform.isMac
}));
vi.mock("../react/Modal", () => ({
    default: ({ children, footer, onHidden, show, title }: ModalProps) => (show
        ? (
            <div className="modal-stub">
                <h5>{title}</h5>
                {children}
                <footer>{footer}</footer>
                <button className="modal-close" onClick={onHidden} />
            </div>
        )
        : null)
}));

describe("the calls to action", () => {
    let save: ReturnType<typeof vi.spyOn>;
    let restart: ReturnType<typeof vi.spyOn>;
    let reload: ReturnType<typeof vi.spyOn>;
    let trigger: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        platform.isMac = true;
        // Everything applies: the old theme on a Mac, with scripts that are not allowed to run.
        options.load({
            backendScriptingEnabled: "false", backgroundEffects: "false",
            hasUserBackendScripts: "true", seenCallToActions: "[]", theme: "light"
        } as never);
        save = vi.spyOn(options, "save").mockImplementation(async (key, value) => {
            options.set(key, value);
        });
        restart = vi.spyOn(utils, "restartDesktopApp").mockReturnValue(undefined);
        reload = vi.spyOn(utils, "reloadFrontendApp").mockReturnValue(undefined);
        trigger = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("apply only where they have something to offer, until they are dismissed", async () => {
        expect(ids()).toEqual([ "background_effects", "scripting_disabled", "next_theme" ]);

        await dismissCallToAction("scripting_disabled");
        await dismissCallToAction("scripting_disabled");
        expect(save).toHaveBeenCalledExactlyOnceWith("seenCallToActions", '["scripting_disabled"]');
        expect(ids()).toEqual([ "background_effects", "next_theme" ]);

        // A list that cannot be read counts as empty.
        options.set("seenCallToActions", "nonsense");
        expect(ids()).toContain("scripting_disabled");

        platform.isMac = false;
        options.set("backendScriptingEnabled", "true");
        for (const theme of [ "next", "next-light", "next-dark" ]) {
            options.set("theme", theme);
            expect(ids(), theme).toEqual([]);
        }
        options.set("backendScriptingEnabled", "false");
        expect(ids()).toEqual([ "scripting_disabled" ]);
        options.set("hasUserBackendScripts", "false");
        expect(ids()).toEqual([]);
    });

    it("are shown one after the other, each dismissed before it acts", async () => {
        const container = renderInto(<CallToActionDialog />);
        const title = () => container.querySelector("h5")?.textContent;
        const press = async (index: number) => {
            const button = container.querySelectorAll<HTMLElement>("footer button")[index];
            await act(async () => button.click());
        };

        expect(title()).toBe("call_to_action.background_effects_title");
        await press(1);
        expect(save.mock.calls).toEqual([
            [ "seenCallToActions", '["background_effects"]' ], [ "backgroundEffects", "true" ]
        ]);
        expect(restart).toHaveBeenCalledOnce();

        await vi.waitFor(() =>
            expect(title()).toBe("call_to_action.scripting_disabled_title"));
        await press(1);
        expect(trigger)
            .toHaveBeenCalledExactlyOnceWith("showOptions", { section: "_optionsSecurity" });

        // The first button only dismisses.
        await vi.waitFor(() => expect(title()).toBe("call_to_action.next_theme_title"));
        await press(0);
        await vi.waitFor(() => expect(container.querySelector(".modal-stub")).toBeNull());
        expect(options.get("theme")).toBe("light");
        expect(reload).not.toHaveBeenCalled();
        expect(getCallToActions()).toEqual([]);
    });

    it("switch to the new theme with its background effects", async () => {
        options.set("seenCallToActions", '["background_effects","scripting_disabled"]');
        const container = renderInto(<CallToActionDialog />);
        const [ , apply ] = container.querySelectorAll<HTMLElement>("footer button");
        await act(async () => apply.click());
        await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
        expect([ options.get("theme"), options.get("backgroundEffects") ])
            .toEqual([ "next", "true" ]);
    });

    it("come back the next time when the dialog is closed without an answer", async () => {
        const container = renderInto(<CallToActionDialog />);
        await act(async () => container.querySelector<HTMLElement>(".modal-close")?.click());
        expect(container.querySelector(".modal-stub")).toBeNull();
        expect(ids()).toHaveLength(3);
    });

    function ids() {
        return getCallToActions().map(({ id }) => id);
    }
});

import { afterEach, describe, expect, it, vi } from "vitest";

import toast from "../services/toast.js";
import appContext, { type BeforeUploadListener } from "./app_context.js";
import Component from "./component.js";
import type TabManager from "./tab_manager.js";

afterEach(() => {
    appContext.components = [];
    appContext.beforeUnloadListeners = [];
    vi.restoreAllMocks();
});

describe("AppContext commands", () => {
    it("runs a command in the component that has it, and turns any other into an event", () => {
        const logoutCommand = vi.fn(() => "handled");
        appContext.components = [
            new Component(), Object.assign(new Component(), { logoutCommand })
        ];
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockReturnValue(undefined);

        expect(appContext.triggerCommand("logout")).toBe("handled");
        expect(logoutCommand).toHaveBeenCalledExactlyOnceWith({});
        expect(triggerEvent).not.toHaveBeenCalled();

        appContext.triggerCommand("unhoist");
        expect(triggerEvent).toHaveBeenCalledExactlyOnceWith("unhoist", {});
    });

    it("finds the component of an element from any element inside it", () => {
        const component = new Component();
        const outer = document.createElement("div");
        const inner = outer.appendChild(document.createElement("span"));
        expect(appContext.getComponentByEl(inner)).toBeUndefined();

        outer.setAttribute("data-component-id", component.componentId);
        $(outer).prop("component", component);
        expect(appContext.getComponentByEl(inner)).toBe(component);
    });
});

describe("AppContext before the page unloads", () => {
    const unload = () => $(window).triggerHandler("beforeunload");

    it("asks to wait until every listener has saved, and forgets a removed one", () => {
        const showMessage = vi.spyOn(toast, "showMessage").mockImplementation(() => {});
        const editor = Object.assign(new Component(), { beforeUnloadEvent: vi.fn(() => true) });
        const upload = vi.fn(() => true);
        appContext.addBeforeUnloadListener(editor as unknown as BeforeUploadListener);
        appContext.addBeforeUnloadListener(upload);

        expect(unload()).toBeUndefined();
        expect(editor.beforeUnloadEvent).toHaveBeenCalledOnce();
        expect(upload).toHaveBeenCalledOnce();
        expect(showMessage).not.toHaveBeenCalled();

        // The browser asks the user whether to leave when the handler returns a string.
        editor.beforeUnloadEvent.mockReturnValueOnce(false);
        expect(unload()).toEqual(expect.any(String));
        // The other listeners still get to save.
        expect(upload).toHaveBeenCalledTimes(2);
        expect(showMessage).toHaveBeenCalledOnce();

        upload.mockReturnValue(false);
        expect(unload()).toEqual(expect.any(String));
        appContext.removeBeforeUnloadListener(upload);
        expect(unload()).toBeUndefined();
        expect(upload).toHaveBeenCalledTimes(3);
        expect(editor.beforeUnloadEvent).toHaveBeenCalledTimes(4);
    });
});

describe("AppContext on a change of the address", () => {
    const { tabManager } = appContext;

    afterEach(() => {
        appContext.tabManager = tabManager;
        window.history.replaceState(null, "", "/");
    });

    it("shows the note of the address, or runs its search", async () => {
        const switchToHistoryEntry = vi.fn();
        appContext.tabManager = { switchToHistoryEntry } as unknown as TabManager;
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);

        window.location.hash = "#root/abcd1234?ntxId=tab1&viewMode=source";
        await vi.waitFor(() => expect(switchToHistoryEntry).toHaveBeenCalledWith(
            "tab1", "root/abcd1234", expect.objectContaining({ viewMode: "source" })));
        expect(triggerCommand).not.toHaveBeenCalled();

        switchToHistoryEntry.mockClear();
        window.location.hash = "#?searchString=needle";
        await vi.waitFor(() => expect(triggerCommand)
            .toHaveBeenCalledWith("openLinkSearch", { searchString: "needle" }));
        expect(switchToHistoryEntry).not.toHaveBeenCalled();
    });
});

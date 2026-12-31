import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import type FNote from "../../entities/fnote";
import utils, { isElectron } from "../../services/utils";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { useNoteContext } from "../react/hooks/note_context";
import type { ModalProps } from "../react/Modal";
import { ParentComponent } from "../react/react_utils";
import OptionsDialog, { isOptionPageVisibleOnPlatform } from "./OptionsDialog";

// `isStandalone` is a const in the target, read here as a live getter so each scenario can flip it.
// `vi.hoisted` runs before the hoisted `vi.mock` factory, so the factory can reference it.
const ctrl = vi.hoisted(() => ({ standalone: false }));

// Importing the dialog pulls in the options stack, so keep the real `utils` module (e.g. `isShare`,
// needed when `options.ts` initialises) and only swap out the platform checks.
vi.mock("../../services/utils", async (importActual) => ({
    ...(await importActual<typeof import("../../services/utils")>()),
    isElectron: vi.fn(() => true),
    get isStandalone() {
        return ctrl.standalone;
    }
}));

vi.mock("../../services/i18n", async (importActual) => ({
    ...(await importActual<typeof import("../../services/i18n")>()),
    t: (key: string) => key
}));
// The header of the page "Other" names a help page, as `OptionsPageHeader` does.
vi.mock("../NoteDetail", async () => {
    const { useContext, useEffect } = await import("preact/hooks");
    const { PageHelpSlot } = await import("../type_widgets/options/components/OptionsPageHeader");
    return {
        default: () => {
            const { noteId } = useNoteContext();
            const setHelpPage = useContext(PageHelpSlot);
            useEffect(() => {
                setHelpPage?.(noteId === "_optionsOther" ? "helpPage" : undefined);
            }, [ noteId, setHelpPage ]);
            return <div className="page-stub">{noteId}</div>;
        }
    };
});
vi.mock("../type_widgets/options/search_page", () => ({
    default: ({ query }: { query: string }) => <div className="results-stub">{query}</div>,
    hasSearchTerms: (query: string) => query.trim().length > 0
}));
vi.mock("../react/Modal", () => ({
    default: ({
        children, customTitleBarButtons, header, modalRef, onHidden, show, sidebar
    }: ModalProps) => (
        <div ref={modalRef} className="modal-stub" hidden={!show}>
            <button className="modal-close" onClick={onHidden} />
            {customTitleBarButtons?.map((button) => button && (
                <button
                    key={button.iconClassName}
                    className={button.iconClassName}
                    onClick={button.onClick}
                />
            ))}
            <div className="modal-header">{header}</div>
            <div className="modal-sidebar">{sidebar}</div>
            <div className="modal-body">{children}</div>
        </div>
    )
}));

function fakePage(label?: "electronOnly" | "serverOnly" | "notInStandalone") {
    return {
        isLabelTruthy: (name: string) => name === label
    } as unknown as FNote;
}

describe("isOptionPageVisibleOnPlatform", () => {
    beforeEach(() => {
        vi.mocked(isElectron).mockReturnValue(true);
        ctrl.standalone = false;
    });

    it("shows pages without a platform label on every platform", () => {
        vi.mocked(isElectron).mockReturnValue(true);
        expect(isOptionPageVisibleOnPlatform(fakePage())).toBe(true);
        vi.mocked(isElectron).mockReturnValue(false);
        expect(isOptionPageVisibleOnPlatform(fakePage())).toBe(true);
    });

    it("shows an #electronOnly page only on the Electron desktop app", () => {
        vi.mocked(isElectron).mockReturnValue(true);
        expect(isOptionPageVisibleOnPlatform(fakePage("electronOnly"))).toBe(true);
        vi.mocked(isElectron).mockReturnValue(false);
        expect(isOptionPageVisibleOnPlatform(fakePage("electronOnly"))).toBe(false);
    });

    it("shows a #serverOnly page only on the server (web/mobile)", () => {
        vi.mocked(isElectron).mockReturnValue(false);
        expect(isOptionPageVisibleOnPlatform(fakePage("serverOnly"))).toBe(true);
        vi.mocked(isElectron).mockReturnValue(true);
        expect(isOptionPageVisibleOnPlatform(fakePage("serverOnly"))).toBe(false);
    });

    it("hides a #notInStandalone page in the standalone build, on either platform it runs as", () => {
        // Standalone serves itself from this browser, so it answers to neither of the labels above
        // and has to be asked about on its own — including where it runs inside Electron.
        for (const electron of [ true, false ]) {
            vi.mocked(isElectron).mockReturnValue(electron);

            ctrl.standalone = false;
            expect(isOptionPageVisibleOnPlatform(fakePage("notInStandalone"))).toBe(true);
            ctrl.standalone = true;
            expect(isOptionPageVisibleOnPlatform(fakePage("notInStandalone"))).toBe(false);
            // Only the labelled pages go: the rest of the settings are still there.
            expect(isOptionPageVisibleOnPlatform(fakePage())).toBe(true);
        }
    });
});

describe("OptionsDialog", () => {
    const openInNewTab = vi.fn(async () => undefined);
    const registerDetachedContext = vi.fn();

    beforeAll(() => {
        buildNote({
            id: "root", title: "Root", children: [
                { id: "regular", title: "Regular note" },
                { id: "_hidden", title: "Hidden", children: [
                    { id: "_options", title: "Options", children: [
                        { id: "_optionsAppearance", title: "Appearance" },
                        { id: "_optionsOther", title: "Other", "#beta": "" },
                        { id: "_optionsServer", title: "Server only", "#serverOnly": "true" }
                    ] }
                ] }
            ]
        });
    });

    beforeEach(() => {
        vi.mocked(isElectron).mockReturnValue(true);
        appContext.tabManager = {
            registerDetachedContext, unregisterDetachedContext: vi.fn(),
            getActiveContextNotePath: () => null, openInNewTab
        } as unknown as typeof appContext.tabManager;
    });

    afterEach(() => vi.restoreAllMocks());

    it("opens on the appearance, the page asked for or the one last viewed", async () => {
        const { container, open } = renderDialog();
        expect(modalOf(container).hidden).toBe(true);
        await open();
        expect(modalOf(container).hidden).toBe(false);
        expect(pageOf(container)).toBe("_optionsAppearance");
        // The commands of the page find its context among the detached ones.
        expect(registerDetachedContext).toHaveBeenLastCalledWith(
            expect.objectContaining({ ntxId: "_options-dialog", noteId: "_optionsAppearance" }));

        await open("_optionsOther");
        expect(pageOf(container)).toBe("_optionsOther");

        await click(container, ".modal-close");
        expect(modalOf(container).hidden).toBe(true);
        await open();
        expect(pageOf(container)).toBe("_optionsOther");
    });

    it("lists the pages of the platform, and keeps the links to pages inside", async () => {
        const { container, open } = renderDialog();
        await open();
        await vi.waitFor(() => {
            expect(container.querySelector(".settings-navigation-item")).not.toBeNull();
        });
        const active = () => [ ...container.querySelectorAll(".settings-navigation-item") ]
            .map((item) => [ item.getAttribute("href"), item.classList.contains("active") ]);
        const path = "#root/_hidden/_options";
        expect(active()).toEqual(
            [ [ `${path}/_optionsAppearance`, true ], [ `${path}/_optionsOther`, false ] ]);

        await click(container, `[href="${path}/_optionsOther"]`);
        await vi.waitFor(() => expect(pageOf(container)).toBe("_optionsOther"));
        expect(active()).toEqual(
            [ [ `${path}/_optionsAppearance`, false ], [ `${path}/_optionsOther`, true ] ]);
    });

    it("opens a link to a regular note in the quick edit popup", async () => {
        const { container, open } = renderDialog();
        await open();
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        const link = document.createElement("a");
        link.setAttribute("href", "#root/regular");
        modalOf(container).append(link);
        await act(async () => link.click());
        link.remove();

        expect(triggerCommand)
            .toHaveBeenCalledExactlyOnceWith("openInPopup", { noteIdOrPath: "root/regular" });
        expect(pageOf(container)).toBe("_optionsAppearance");
    });

    it("shows the results once the search has the focus, until a page is picked", async () => {
        const { container, open } = renderDialog();
        await open();
        await search(container, "font");
        expect(container.querySelector(".results-stub")?.textContent).toBe("font");
        expect(container.querySelector(".page-stub")).toBeNull();
        expect(container.querySelector(".settings-navigation-item.active")).toBeNull();

        await click(container, ".settings-navigation-item");
        expect(container.querySelector(".results-stub")).toBeNull();
        expect(pageOf(container)).toBe("_optionsAppearance");
        expect(fieldOf(container).value).toBe("font");

        await search(container, "font");
        await open();
        expect(container.querySelector(".results-stub")).toBeNull();
        expect(fieldOf(container).value).toBe("");
    });

    it("moves the page to a tab and closes", async () => {
        const { container, open } = renderDialog();
        await open("_optionsOther");
        await click(container, ".bx-expand-alt");
        expect(openInNewTab)
            .toHaveBeenCalledExactlyOnceWith("_optionsOther", "_options", true);
        await vi.waitFor(() => expect(modalOf(container).hidden).toBe(true));
    });

    it("steps between the list and a page on a phone", async () => {
        vi.spyOn(utils, "isMobile").mockReturnValue(true);
        vi.spyOn(window, "matchMedia").mockImplementation((media) => Object.assign(
            new EventTarget(), { matches: true, media }) as unknown as MediaQueryList);
        const { container, open } = renderDialog();
        await open();
        const title = () => container.querySelector(".tn-master-detail-title")?.textContent;
        const results = () => container.querySelector<HTMLElement>(".options-mobile-results");
        expect(container.querySelector(".modal-sidebar")?.childElementCount).toBe(0);
        expect(container.querySelector(".bx-expand-alt")).toBeNull();
        expect(title()).toBe("options.title");
        const items = await vi.waitFor(() => {
            const found = [ ...container.querySelectorAll(".dropdown-item") ];
            expect(found).toHaveLength(2);
            return found;
        });
        expect(items.map((item) => item.getAttribute("data-value")))
            .toEqual([ "_optionsAppearance", "_optionsOther" ]);
        expect(items.map((item) => item.textContent?.includes("common.beta")))
            .toEqual([ false, true ]);

        await click(container, "[data-value=_optionsOther]");
        await vi.waitFor(() => expect(title()).toBe("Other"));
        expect(pageOf(container)).toBe("_optionsOther");
        // The header of the dialog holds the help of the page, which hides its own header here.
        expect(container.querySelector(".modal-header .bx-help-circle")).not.toBeNull();
        await click(container, ".bx-chevron-left");
        expect(title()).toBe("options.title");

        // A page asked for is shown at once.
        await open("_optionsAppearance");
        expect(title()).toBe("Appearance");
        expect(container.querySelector(".modal-header .bx-help-circle")).toBeNull();

        // The list gives way to the results only once there is something to look for.
        await open();
        await search(container, "");
        expect(results()?.hidden).toBe(true);
        expect(container.querySelector("[data-value]")).not.toBeNull();
        await search(container, "font");
        expect(results()?.hidden).toBe(false);
        expect(results()?.textContent).toBe("font");
        expect(container.querySelector("[data-value]")).toBeNull();
    });

    function renderDialog() {
        const component = new Component();
        const container = renderInto(
            <ParentComponent.Provider value={component}><OptionsDialog /></ParentComponent.Provider>
        );
        const open = async (section?: string) => {
            // The effects of the last render bind the handlers of the dialog to its note context.
            await act(async () => {
                await component.handleEvent("showOptions", { section } as { section: string });
            });
        };
        return { container, open };
    }

    async function click(container: Element, selector: string) {
        const element = container.querySelector<HTMLElement>(selector);
        if (!element) throw new Error(`The dialog has no ${selector}.`);
        await act(async () => element.click());
    }

    async function search(container: Element, query: string) {
        const field = fieldOf(container);
        await act(async () => {
            field.dispatchEvent(new Event("focusin", { bubbles: true }));
            field.value = query;
            field.dispatchEvent(new Event("input", { bubbles: true }));
        });
    }

    function fieldOf(container: Element) {
        const field = container.querySelector<HTMLInputElement>("input.settings-search-input");
        if (!field) throw new Error("The dialog has no search field.");
        return field;
    }

    function modalOf(container: Element) {
        const modal = container.querySelector<HTMLElement>(".modal-stub");
        if (!modal) throw new Error("The dialog is not rendered.");
        return modal;
    }

    function pageOf(container: Element) {
        return container.querySelector(".page-stub")?.textContent;
    }
});

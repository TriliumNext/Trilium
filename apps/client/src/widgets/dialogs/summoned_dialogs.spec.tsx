import type { ComponentProps, ComponentType } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext, { type EventNames } from "../../components/app_context";
import Component from "../../components/component";
import * as clipboard from "../../services/clipboard_ext";
import protectedSession from "../../services/protected_session";
import server from "../../services/server";
import utils from "../../services/utils";
import { renderInto } from "../../test/render";
import type { IconPickerModal } from "../react/IconPicker";
import type { ModalProps } from "../react/Modal";
import { ParentComponent } from "../react/react_utils";
import ContentLanguagesDialog from "./content_languages";
import IconPickerDialog from "./icon_picker";
import IncorrectCpuArchDialog from "./incorrect_cpu_arch";
import InfoDialog from "./info";
import PasswordNotSetDialog from "./password_not_set";
import ProtectedSessionPasswordDialog from "./protected_session_password";

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string) => key
}));
vi.mock("../react/Modal", () => ({
    default: ({
        children, className, footer, modalRef, onHidden, onShown, onSubmit, show, size, title
    }: ModalProps) => (show
        ? (
            <form
                className={`modal-stub ${className}`} data-size={size}
                ref={(element) => {
                    if (modalRef) modalRef.current = element as unknown as HTMLDivElement;
                }}
                onSubmit={(e) => {
                    e.preventDefault();
                    void onSubmit?.();
                }}
            >
                <h5>{title}</h5>
                <div className="modal-body">{children}</div>
                <footer>{footer}</footer>
                <button type="button" className="modal-shown" onClick={onShown} />
                <button type="button" className="modal-close" onClick={onHidden} />
            </form>
        )
        : null)
}));
vi.mock("../react/IconPicker", () => ({
    IconPickerModal: ({ onHidden, onSelect, show }: ComponentProps<typeof IconPickerModal>) => (show
        ? (
            <div className="modal-stub">
                <button className="pick" onClick={() => onSelect("bx bx-star")} />
                <button className="modal-close" onClick={onHidden} />
            </div>
        )
        : null)
}));
vi.mock("../type_widgets/options/content_languages_card", () => ({
    ContentLanguagesCard: () => <div className="languages-stub" />
}));

let container: HTMLElement;
let host: Component;

beforeEach(() => {
    host = new Component();
});

afterEach(() => {
    Reflect.deleteProperty(window, "electronApi");
    vi.restoreAllMocks();
});

describe("InfoDialog", () => {
    it("shows its message, and reports once it is dismissed", async () => {
        mount(InfoDialog);
        const callback = vi.fn();
        await summon("showInfoDialog", { message: "All done", callback });
        expect(find("h5").textContent).toBe("info.modalTitle");
        expect(find(".modal-stub").dataset.size).toBe("sm");
        expect(find(".info-dialog-content").textContent).toBe("All done");
        await press(".modal-shown");
        expect(document.activeElement).toBe(find("footer button"));
        expect(callback).not.toHaveBeenCalled();
        await press(".modal-close");
        expect(callback).toHaveBeenCalledOnce();
        expect(modal()).toBeNull();

        const message = <b className="own">Shaped</b>;
        await summon("showInfoDialog", { message, title: "Notice", size: "lg" });
        expect(find("h5").textContent).toBe("Notice");
        expect(find(".modal-stub").dataset.size).toBe("lg");
        expect(find(".modal-body .own").textContent).toBe("Shaped");
        expect(container.querySelector("footer .bx-copy")).toBeNull();
        await press("footer button");
        expect(modal()).toBeNull();
    });

    it("copies what it shows as Markdown", async () => {
        mount(InfoDialog);
        const post = vi.spyOn(server, "post").mockResolvedValue({ markdownContent: "**Shaped**" });
        const copy = vi.spyOn(clipboard, "copyTextWithToast").mockResolvedValue(undefined);
        await summon("showInfoDialog", { message: <b>Shaped</b>, copyToClipboardButton: true });
        await press("footer button:has(.bx-copy)");
        expect(post).toHaveBeenCalledExactlyOnceWith(
            "other/to-markdown", { htmlContent: "<b>Shaped</b>" });
        expect(copy).toHaveBeenCalledExactlyOnceWith("**Shaped**");
        expect(modal()).not.toBeNull();
    });
});

describe("IconPickerDialog", () => {
    it("hands the picked icon to the caller that opened it last, and closes", async () => {
        mount(IconPickerDialog);
        const [ first, second ] = [ vi.fn(), vi.fn() ];
        await summon("showIconPickerDialog", { onSelect: first });
        await press(".modal-close");
        expect(modal()).toBeNull();
        expect(first).not.toHaveBeenCalled();

        await summon("showIconPickerDialog", { onSelect: second });
        await press(".pick");
        expect(second).toHaveBeenCalledExactlyOnceWith("bx bx-star");
        expect(first).not.toHaveBeenCalled();
        expect(modal()).toBeNull();
    });
});

describe("ProtectedSessionPasswordDialog", () => {
    it("starts the session with the typed password, and stays until it is told to close",
        async () => {
        mount(ProtectedSessionPasswordDialog);
        const setup = vi.spyOn(protectedSession, "setupProtectedSession").mockResolvedValue(false);
        await summon("showProtectedSessionPasswordDialog", {});
        await press(".modal-shown");
        const field = find<HTMLInputElement>("input[type=password]");
        expect(document.activeElement).toBe(field);

        field.value = "secret";
        await act(async () => {
            field.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => {
            find("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
        expect(setup).toHaveBeenCalledExactlyOnceWith("secret");
        expect(modal()).not.toBeNull();

        await summon("closeProtectedSessionPasswordDialog", {});
        expect(modal()).toBeNull();
    });
});

describe("PasswordNotSetDialog", () => {
    it("leads to the options of the password", async () => {
        mount(PasswordNotSetDialog);
        const trigger = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        await summon("showPasswordNotSet", {});
        await press(".modal-close");
        expect(modal()).toBeNull();
        expect(trigger).not.toHaveBeenCalled();

        await summon("showPasswordNotSet", {});
        await press("footer button");
        expect(trigger)
            .toHaveBeenCalledExactlyOnceWith("showOptions", { section: "_optionsPassword" });
        expect(modal()).toBeNull();
    });
});

describe("IncorrectCpuArchDialog", () => {
    const RELEASES = "https://github.com/TriliumNext/Trilium/releases/latest";

    it("opens the downloads in the browser, and lets the user go on without them", async () => {
        const isMac = vi.spyOn(utils, "isMac").mockReturnValue(false);
        mount(IncorrectCpuArchDialog);
        await summon("showCpuArchWarning", {});
        expect(find("p").textContent).toBe("cpu_arch_warning.message_windows");
        await press(".modal-shown");
        expect(document.activeElement).toBe(find("footer button:has(.bx-download)"));

        const openWindow = vi.spyOn(window, "open").mockReturnValue(null);
        await press("footer button:has(.bx-download)");
        expect(openWindow).toHaveBeenCalledExactlyOnceWith(RELEASES, "_blank");
        const openExternal = vi.fn();
        Object.assign(window, { electronApi: { shell: { openExternal } } });
        await press("footer button:has(.bx-download)");
        expect(openExternal).toHaveBeenCalledExactlyOnceWith(RELEASES);
        expect(openWindow).toHaveBeenCalledOnce();

        await press("footer button:last-of-type");
        expect(modal()).toBeNull();
        isMac.mockReturnValue(true);
        await summon("showCpuArchWarning", {});
        expect(find("p").textContent).toBe("cpu_arch_warning.message_macos");
    });
});

describe("ContentLanguagesDialog", () => {
    it("shows the languages from its command until it is closed", async () => {
        mount(ContentLanguagesDialog);
        expect(modal()).toBeNull();
        await summon("showContentLanguagesDialog", {});
        expect(find(".modal-body .languages-stub")).toBeInstanceOf(HTMLElement);
        await press(".modal-close");
        expect(modal()).toBeNull();
    });
});

function mount(Dialog: ComponentType) {
    container = renderInto(
        <ParentComponent.Provider value={host}><Dialog /></ParentComponent.Provider>
    );
}

async function summon(name: EventNames, data: object) {
    await act(async () => {
        await host.handleEvent(name, data as never);
    });
}

function modal() {
    return container.querySelector(".modal-stub");
}

function find<T extends HTMLElement = HTMLElement>(selector: string) {
    const element = container.querySelector<T>(selector);
    if (!element) throw new Error(`The dialog has no ${selector}.`);
    return element;
}

async function press(selector: string) {
    await act(async () => find(selector).click());
}

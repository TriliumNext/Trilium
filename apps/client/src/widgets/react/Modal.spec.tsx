import { type ComponentChild, createContext, render } from "preact";
import { useContext, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
    // What a dialog did on its way up, in the order it did it (see "suspends the focus-traps ...").
    const raising: string[] = [];

    return {
        raising,
        /** What `useMediaQuery()` answers, which here is whether the viewport is a phone's. */
        isPhone: false,
        openDialog: vi.fn(async (dialog: JQuery<HTMLElement>) => {
            raising.push("openDialog");
            return dialog;
        }),
        hide: vi.fn(),
        suspendModalFocusTraps: vi.fn(() => {
            raising.push("suspendModalFocusTraps");
            return () => {};
        })
    };
});

vi.mock("../../services/dialog", () => ({
    openDialog: mocks.openDialog
}));

// Only what is reached while a dialog is raised: its own instance, and the tooltip class the
// shared hooks patch as they load (see hooks.tsx).
vi.mock("bootstrap", () => ({
    Modal: {
        getOrCreateInstance: () => ({ hide: mocks.hide }),
        getInstance: () => ({ hide: mocks.hide })
    },
    Tooltip: class {
        static getInstance() { return null; }
        dispose() {}
    },
    Dropdown: class {}
}));

vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));

vi.mock("../../components/app_context", () => ({
    default: { triggerCommand: vi.fn() }
}));

vi.mock("./modal_focustrap", () => ({
    suspendModalFocusTraps: mocks.suspendModalFocusTraps,
    setBootstrapModal: () => {}
}));

vi.mock("./hooks/dom", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./hooks/dom")>()),
    useMediaQuery: () => mocks.isPhone
}));

import appContext from "../../components/app_context";
import { handleSystemBack } from "../../services/system_back";
import Modal, { ScriptModal } from "./Modal";
import { registerOpenPopup } from "./open_popups";

let container: HTMLDivElement;
const initialDevice = window.glob.device;

beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    mocks.openDialog.mockClear();
    mocks.hide.mockClear();
    mocks.suspendModalFocusTraps.mockClear();
    mocks.raising.length = 0;
});

afterEach(() => {
    act(() => render(null, container));
    container.remove();
    mocks.isPhone = false;
    window.glob.device = initialDevice;
});

/**
 * A dialog holding something that changes, so that a test can make it render again without
 * touching the dialog's own props — a keystroke into what it holds, as far as the dialog knows.
 */
function DialogWithTypedInto({ show, onHidden }: { show: boolean; onHidden(): void }) {
    const [ typed, setTyped ] = useState("");

    return (
        <Modal className="test-dialog" size="md" show={show} onHidden={onHidden}>
            {/* Named, the dialog bringing a close button of its own that stands before it. */}
            <button className="typed-into" onClick={() => setTyped(`${typed}x`)}>{typed}</button>
        </Modal>
    );
}

describe("Modal", () => {
    it("mounts a script modal above a contained render note while preserving context and cleanup", async () => {
        const Context = createContext("missing");
        const onClick = vi.fn();

        function Content() {
            return <button onClick={onClick}>{useContext(Context)}</button>;
        }

        container.classList.add("note-detail-render-content");
        container.dataset.ntxId = "source-pane";
        container.style.contain = "size";
        container.style.overflow = "auto";
        await act(async () => {
            render(<Context.Provider value="from render note">
                <ScriptModal className="script-dialog" size="md" show onHidden={() => {}}>
                    <Content />
                </ScriptModal>
            </Context.Provider>, container);
        });

        const dialog = document.querySelector<HTMLElement>(".script-dialog");
        expect(dialog?.parentElement?.parentElement).toBe(document.body);
        expect(dialog?.parentElement?.classList.contains("render-note-scope")).toBe(true);
        expect(container.contains(dialog)).toBe(false);
        expect(mocks.openDialog).toHaveBeenCalledWith(expect.anything(), true, { focus: true }, undefined);

        const button = dialog?.querySelector<HTMLButtonElement>(".modal-body button");
        expect(button?.textContent).toBe("from render note");
        expect(button?.closest("[data-ntx-id]")?.getAttribute("data-ntx-id")).toBe("source-pane");
        await act(async () => button?.click());
        expect(onClick).toHaveBeenCalledOnce();

        await act(async () => render(null, container));
        expect(document.querySelector(".script-dialog")).toBeNull();
        expect(mocks.hide).toHaveBeenCalled();
    });

    it("keeps a script modal's pane without applying render-note styles outside a render note", async () => {
        container.dataset.ntxId = "script-pane";

        await act(async () => {
            render(<ScriptModal className="script-dialog" size="md" show onHidden={() => {}}>body</ScriptModal>, container);
        });

        const dialog = document.querySelector<HTMLElement>(".script-dialog");
        expect(dialog?.closest("[data-ntx-id]")?.getAttribute("data-ntx-id")).toBe("script-pane");
        expect(dialog?.parentElement?.classList.contains("render-note-scope")).toBe(false);
    });

    it("carries the render-note scope and pane into a nested script modal", async () => {
        container.classList.add("note-detail-render-content");
        container.dataset.ntxId = "nested-source-pane";

        await act(async () => {
            render(<ScriptModal className="outer-script" size="md" show onHidden={() => {}}>
                <ScriptModal className="inner-script" size="sm" show stackable onHidden={() => {}}>nested</ScriptModal>
            </ScriptModal>, container);
        });

        for (const className of [ "outer-script", "inner-script" ]) {
            const dialog = document.querySelector<HTMLElement>(`.${className}`);
            expect(dialog?.parentElement?.classList.contains("render-note-scope")).toBe(true);
            expect(dialog?.closest("[data-ntx-id]")?.getAttribute("data-ntx-id")).toBe("nested-source-pane");
        }
    });

    /**
     * The bug this pins: `modalRef.current` stood among the effect's dependencies, and a ref holds
     * nothing while the render that names them runs and the element by the time the effect does —
     * so the first re-render after mounting read as a change and opened the dialog a second time.
     * Opening closes whichever dialog is active, which by then is this one, and the dialog put
     * itself away on the first keystroke typed into it (the calendar's ghost, where it was found).
     */
    it("opens once, however often what it holds is typed into", async () => {
        const onHidden = vi.fn();

        await act(async () => {
            render(<DialogWithTypedInto show onHidden={onHidden} />, container);
        });
        expect(mocks.openDialog).toHaveBeenCalledTimes(1);

        // Twice over: the first re-render is the one the ref's settling used to spoil, and a second
        // says the dependencies have come to rest rather than merely changed the once.
        for (let press = 0; press < 2; press++) {
            await act(async () => {
                container.querySelector("button.typed-into")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
            });
            // The press must actually have re-rendered the dialog, or the test proves nothing.
            expect(container.querySelector("button.typed-into")?.textContent).toBe("x".repeat(press + 1));
            expect(mocks.openDialog).toHaveBeenCalledTimes(1);
        }

        expect(mocks.hide).not.toHaveBeenCalled();
    });

    /**
     * A dialog taken out of the tree while still up leaves Bootstrap's backdrop on the body, there
     * being nothing left to take it away — a dimmed page that cannot be pressed. The calendar's
     * ghost goes exactly that way once its event is made.
     */
    it("puts itself down when it is taken out of the tree while still up", async () => {
        await act(async () => {
            render(<DialogWithTypedInto show onHidden={() => {}} />, container);
        });
        expect(mocks.hide).not.toHaveBeenCalled();

        await act(async () => { render(null, container); });
        expect(mocks.hide).toHaveBeenCalled();
    });

    it("takes itself off the page when Bootstrap shows it after it left the tree while opening", async () => {
        await act(async () => {
            render(<DialogWithTypedInto show onHidden={() => {}} />, container);
        });
        const dialog = container.querySelector<HTMLElement>(".test-dialog");
        expect(dialog).not.toBeNull();

        await act(async () => { render(null, container); });
        mocks.hide.mockClear();
        // Bootstrap's `_showElement()` appends a detached modal to the body, then reports it shown.
        if (dialog) {
            document.body.append(dialog);
            dialog.dispatchEvent(new Event("shown.bs.modal"));
        }
        expect(dialog?.isConnected).toBe(false);
        expect(mocks.hide).toHaveBeenCalled();
    });

    /**
     * Bootstrap marks a raised dialog with `show`, and Preact writes `className` in full whenever
     * the prop changes — so a host that says something about its note in the class took its own
     * dialog off the screen. Picking a colour in the geo map's marker sheet did exactly that: the
     * note's colour class arrived, `show` left with the old attribute, and what remained was a
     * backdrop over an empty page.
     */
    it("keeps the classes Bootstrap wrote when the host's own change", async () => {
        await act(async () => {
            render(<Modal className="test-dialog" size="md" show onHidden={() => {}}>body</Modal>, container);
        });

        const dialog = container.querySelector<HTMLElement>(".test-dialog");
        expect(dialog).toBeTruthy();
        // What Bootstrap puts there once it has raised the dialog, it being mocked out here.
        dialog?.classList.add("show");

        await act(async () => {
            render(<Modal className="test-dialog with-hue" size="md" show onHidden={() => {}}>body</Modal>, container);
        });
        expect(dialog?.classList.contains("show")).toBe(true);
        expect(dialog?.classList.contains("with-hue")).toBe(true);
        expect(dialog?.classList.contains("modal")).toBe(true);

        // A class the host has stopped asking for goes, so this is not merely never writing again.
        await act(async () => {
            render(<Modal className="test-dialog" size="md" show onHidden={() => {}}>body</Modal>, container);
        });
        expect(dialog?.classList.contains("with-hue")).toBe(false);
        expect(dialog?.classList.contains("test-dialog")).toBe(true);
        expect(dialog?.classList.contains("show")).toBe(true);
    });

    it("limits the width of the dialog, not of its backdrop", async () => {
        await act(async () => {
            render(
                <Modal size="md" show onHidden={() => {}} minWidth="400px" maxWidth={600}>
                    body
                </Modal>,
                container
            );
        });
        const styleOf = (selector: string) => {
            const element = container.querySelector<HTMLElement>(selector);
            const { minWidth, maxWidth } = element?.style ?? {};
            return [ minWidth, maxWidth ];
        };
        expect(styleOf(".modal-dialog")).toEqual([ "400px", "600px" ]);
        expect(styleOf(".modal")).toEqual([ "", "" ]);
    });

    it("renders without a class of the host's own", async () => {
        await act(async () => {
            render(<Modal size="md" show onHidden={() => {}}>body</Modal>, container);
        });

        expect(container.querySelector(".modal")?.getAttribute("class")).toBe("modal fade mx-auto");
    });

    /**
     * `openDialog` moves focus onto the new backdrop synchronously, and a focus-trap still active on
     * the dialog underneath pulls it straight back in. Over the Options dialog that lands in the
     * settings search field, whose focus handler shows the search results in place of the page being
     * configured — unmounting the dialog just opened and leaving its portaled markup on screen with
     * nothing behind it. Every card in the "Add AI provider" wizard answered a click with nothing.
     */
    it("suspends the underlying focus-traps before opening", async () => {
        await act(async () => {
            render(<DialogWithTypedInto show onHidden={() => {}} />, container);
        });

        expect(mocks.raising).toEqual([ "suspendModalFocusTraps", "openDialog" ]);
    });

    it("marks a dialog taller than half the screen", async () => {
        let onResize = () => {};
        vi.stubGlobal("ResizeObserver", class {
            constructor(callback: () => void) { onResize = callback; }
            observe() {}
            disconnect() {}
        });
        vi.stubGlobal("innerHeight", 800);

        await act(async () => {
            render(<Modal size="md" show onHidden={() => {}}>body</Modal>, container);
        });
        const dialog = container.querySelector<HTMLElement>(".modal-dialog");
        expect(dialog).not.toBeNull();
        let height = 500;
        Object.defineProperty(dialog, "offsetHeight", { get: () => height });

        act(() => onResize());
        expect(dialog?.classList).toContain("modal-dialog-tall");

        // Going tall widens the dialog, which can rewrap it a little shorter.
        height = 380;
        act(() => onResize());
        expect(dialog?.classList).toContain("modal-dialog-tall");

        height = 300;
        act(() => onResize());
        expect(dialog?.classList).not.toContain("modal-dialog-tall");

        // The screen can change height without the dialog changing size.
        height = 380;
        act(() => onResize());
        expect(dialog?.classList).not.toContain("modal-dialog-tall");
        vi.stubGlobal("innerHeight", 700);
        act(() => { window.dispatchEvent(new Event("resize")); });
        expect(dialog?.classList).toContain("modal-dialog-tall");
        vi.unstubAllGlobals();
    });

    it("closes on the system back while it is shown", async () => {
        await act(async () => {
            render(<Modal size="md" show onHidden={() => {}}>body</Modal>, container);
        });
        expect(handleSystemBack()).toBe(true);
        expect(mocks.hide).toHaveBeenCalledOnce();

        await act(async () => {
            render(<Modal size="md" show={false} onHidden={() => {}}>body</Modal>, container);
        });
        mocks.hide.mockClear();
        expect(handleSystemBack()).toBe(false);
        expect(mocks.hide).not.toHaveBeenCalled();
    });

    it("opens a dialog that starts closed only once it is asked to show", async () => {
        const onHidden = vi.fn();

        await act(async () => {
            render(<DialogWithTypedInto show={false} onHidden={onHidden} />, container);
        });
        expect(mocks.openDialog).not.toHaveBeenCalled();

        await act(async () => {
            render(<DialogWithTypedInto show onHidden={onHidden} />, container);
        });
        expect(mocks.openDialog).toHaveBeenCalledTimes(1);
    });
});

describe("Modal mobile header", () => {
    it("heads the dialog on a phone with a back button, the title and the footer's buttons",
        async () => {
            await renderOnPhone(<PageDialog />);

            const dialog = container.querySelector<HTMLElement>(".modal-dialog");
            expect(dialog?.classList).toContain("modal-dialog-full-page-on-mobile");
            expect(dialog?.classList).toContain("modal-dialog-with-mobile-header");
            const header = dialog?.querySelector(".modal-header");
            expect(header?.classList).toContain("modal-mobile-header");
            expect(header?.children).toHaveLength(3);
            const [ back, title, actions ] = [ ...(header?.children ?? []) ];
            expect(back?.classList).toContain("modal-back-button");
            expect(back?.classList).toContain("bx-chevron-left");
            expect(title?.textContent).toBe("Page");
            expect(actions?.querySelector(".footer-button")).toBeTruthy();
            for (const selector of [
                ".help-button", ".custom-title-bar-button", ".btn-close", ".header-item",
                ".modal-footer"
            ]) {
                expect(dialog?.querySelector(selector)).toBeNull();
            }
        });

    it("closes on the back button and the system back, unless the dialog goes back itself",
        async () => {
            await renderOnPhone(<PageDialog />);
            await act(async () => backButton()?.click());
            expect(mocks.hide).toHaveBeenCalledOnce();

            const onBack = vi.fn();
            await act(async () => render(<PageDialog onBack={onBack} />, container));
            mocks.hide.mockClear();
            await act(async () => backButton()?.click());
            expect(handleSystemBack()).toBe(true);
            expect(onBack).toHaveBeenCalledTimes(2);
            expect(mocks.hide).not.toHaveBeenCalled();
        });

    it("keeps the footer's submit button in the form", async () => {
        const onSubmit = vi.fn();
        await renderOnPhone(<PageDialog onSubmit={onSubmit} />);

        const form = container.querySelector("form");
        const header = form?.firstElementChild;
        expect(header?.classList).toContain("modal-mobile-header");
        const submit = header?.querySelector<HTMLButtonElement>(".footer-button");
        expect(submit).toBeTruthy();
        await act(async () => submit?.click());
        expect(onSubmit).toHaveBeenCalledOnce();
    });

    it("keeps the usual header and footer on a tablet, on the desktop and without the prop",
        async () => {
            const plainDialog = (
                <Modal
                    size="md"
                    title="Page"
                    footer={<button type="button" className="footer-button">OK</button>}
                    show
                    onHidden={() => {}}
                >body</Modal>
            );
            const cases: [ typeof initialDevice, boolean, ComponentChild ][] = [
                [ "mobile", false, <PageDialog /> ],
                [ "desktop", true, <PageDialog /> ],
                [ "mobile", true, plainDialog ]
            ];
            for (const [ device, isPhone, dialog ] of cases) {
                window.glob.device = device;
                mocks.isPhone = isPhone;
                await act(async () => render(dialog, container));
                expect(backButton()).toBeNull();
                expect(container.querySelector(".modal-header > .btn-close")).not.toBeNull();
                expect(container.querySelector(".modal-footer > .footer-button")).not.toBeNull();
                await act(async () => render(null, container));
            }
        });

    it("opens its help page in a popup from the usual header", async () => {
        await act(async () => render(<PageDialog />, container));
        await act(async () => container.querySelector<HTMLButtonElement>(".help-button")?.click());
        expect(appContext.triggerCommand).toHaveBeenCalledWith("openInPopup", {
            noteIdOrPath: "_help_page_help"
        });
    });
});

/**
 * Bootstrap's modal events are native events, so they bubble, and a modal opened from inside another
 * one is a DOM descendant of it. The listeners must therefore answer only for their own element.
 */
describe("Modal stacking", () => {
    it("does not report a nested modal's closing as its own", () => {
        const { outer, inner, onOuterHidden, onInnerHidden } = renderNested();

        fire(inner, "hidden.bs.modal");

        expect(onInnerHidden).toHaveBeenCalledOnce();
        expect(onOuterHidden).not.toHaveBeenCalled();

        fire(outer, "hidden.bs.modal");
        expect(onOuterHidden).toHaveBeenCalledOnce();
    });

    it("does not report a nested modal's start of closing as its own", () => {
        const { outer, inner, onOuterHide, onInnerHide } = renderNested();

        fire(inner, "hide.bs.modal");

        expect(onInnerHide).toHaveBeenCalledOnce();
        expect(onOuterHide).not.toHaveBeenCalled();

        fire(outer, "hide.bs.modal");
        expect(onOuterHide).toHaveBeenCalledOnce();
    });

    it("does not report a nested modal's opening as its own", () => {
        const { inner, onOuterShown, onInnerShown } = renderNested();

        fire(inner, "shown.bs.modal");

        expect(onInnerShown).toHaveBeenCalledOnce();
        expect(onOuterShown).not.toHaveBeenCalled();
    });

    it("marks only the modal that finished opening, until it is hidden", () => {
        const { outer, inner } = renderNested();

        fire(inner, "shown.bs.modal");
        expect(inner.classList.contains("modal-shown")).toBe(true);
        expect(outer.classList.contains("modal-shown")).toBe(false);

        fire(outer, "shown.bs.modal");
        fire(inner, "hidden.bs.modal");
        expect(inner.classList.contains("modal-shown")).toBe(false);
        expect(outer.classList.contains("modal-shown")).toBe(true);
    });
});

describe("Modal status bar tint", () => {
    const userAgent = navigator.userAgent;
    const setUserAgent = (value: string) => Object.defineProperty(navigator, "userAgent", {
        value, configurable: true
    });

    afterEach(() => {
        setUserAgent(userAgent);
        window.glob.device = initialDevice;
    });

    /** Renders a dialog, removes it and returns whether it had the strip. */
    function hasTint(props: { isFullPageOnMobile?: boolean; hasMobileHeader?: boolean } = {}) {
        act(() => render(
            <Modal size="lg" title="Task" show onHidden={() => {}} {...props}>x</Modal>, container
        ));
        expect(container.querySelector(".modal-dialog")).not.toBeNull();
        const found = !!container.querySelector(".modal > .modal-status-bar-tint");
        act(() => render(null, container));
        return found;
    }

    it("is only in the sheets of the mobile layout on iOS", () => {
        setUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)");
        window.glob.device = "mobile";
        expect(hasTint()).toBe(true);
        expect(hasTint({ isFullPageOnMobile: true })).toBe(false);
        expect(hasTint({ hasMobileHeader: true })).toBe(false);

        window.glob.device = "desktop";
        expect(hasTint()).toBe(false);

        window.glob.device = "mobile";
        setUserAgent("Mozilla/5.0 (Linux; Android 16) Mobile");
        expect(hasTint()).toBe(false);
    });
});

describe("Modal focus", () => {
    it("gives focus back on closing, unless another dialog has taken it meanwhile", () => {
        const before = document.createElement("button");
        document.body.appendChild(before);
        before.focus();

        // The chooser is up when its gear opens Options, which takes focus before the chooser's
        // closing transition ends (#12976).
        act(() => render(
            <>
                <Modal className="closing-modal" size="md" title="Closing" show onHidden={() => {}}>
                    closing body
                </Modal>
                <Modal className="next-modal" size="md" title="Next" show={false} keepInDom onHidden={() => {}}>
                    <input className="next-input" />
                </Modal>
            </>,
            container
        ));
        const closing = container.querySelector<HTMLElement>(".closing-modal");
        const nextInput = container.querySelector<HTMLInputElement>(".next-input");
        if (!closing || !nextInput) {
            throw new Error("both modals should be in the DOM");
        }

        nextInput.focus();
        fire(closing, "hidden.bs.modal");
        expect(document.activeElement).toBe(nextInput);

        // Closing with focus still its own hands it back to where it came from.
        closing.tabIndex = -1;
        closing.focus();
        fire(closing, "hidden.bs.modal");
        expect(document.activeElement).toBe(before);

        before.remove();
    });

    it("leaves the focus in a popup opened from elsewhere, but not in one of its own", () => {
        const before = document.createElement("button");
        const popup = document.createElement("div");
        popup.className = "tn-popup";
        popup.tabIndex = -1;
        document.body.append(before, popup);
        before.focus();
        act(() => render(
            <Modal className="closing-modal" size="md" title="Closing" show onHidden={() => {}}>
                <button className="toggle" />
            </Modal>,
            container
        ));
        const closing = container.querySelector<HTMLElement>(".closing-modal");
        const ownToggle = container.querySelector<HTMLElement>(".toggle");
        if (!closing || !ownToggle) {
            throw new Error("The modal was not rendered");
        }
        const openPopupFrom = (anchor: Element) => registerOpenPopup(() => {}, {
            contains: (target) => popup.contains(target),
            getAnchor: () => anchor
        });

        const closeForeign = openPopupFrom(document.body);
        popup.focus();
        fire(closing, "hidden.bs.modal");
        expect(document.activeElement).toBe(popup);
        closeForeign();

        const closeOwn = openPopupFrom(ownToggle);
        popup.focus();
        fire(closing, "hidden.bs.modal");
        expect(document.activeElement).toBe(before);
        closeOwn();

        before.remove();
        popup.remove();
    });
});

function renderNested() {
    const onOuterHide = vi.fn();
    const onInnerHide = vi.fn();
    const onOuterHidden = vi.fn();
    const onInnerHidden = vi.fn();
    const onOuterShown = vi.fn();
    const onInnerShown = vi.fn();

    // Kept in the DOM while hidden, so the pair is nested without Bootstrap having to run.
    act(() => render(
        <Modal
            className="outer-modal"
            size="lg"
            title="Outer"
            show={false}
            keepInDom
            onHide={onOuterHide}
            onHidden={onOuterHidden}
            onShown={onOuterShown}
        >
            <Modal
                className="inner-modal"
                size="sm"
                title="Inner"
                show={false}
                keepInDom
                stackable
                onHide={onInnerHide}
                onHidden={onInnerHidden}
                onShown={onInnerShown}
            >
                inner body
            </Modal>
        </Modal>,
        container
    ));

    const outer = container.querySelector<HTMLElement>(".outer-modal");
    const inner = container.querySelector<HTMLElement>(".inner-modal");
    if (!outer || !inner) {
        throw new Error("both modals should be in the DOM");
    }
    expect(outer.contains(inner)).toBe(true);

    return {
        outer, inner, onOuterHide, onInnerHide, onOuterHidden, onInnerHidden, onOuterShown,
        onInnerShown
    };
}

function fire(element: HTMLElement, type: string) {
    act(() => {
        element.dispatchEvent(new CustomEvent(type, { bubbles: true }));
    });
}

/** A dialog with each part that the mobile header moves or leaves out. */
function PageDialog({ onBack, onSubmit }: { onBack?: () => void; onSubmit?: () => void }) {
    return (
        <Modal
            className="page-dialog"
            size="md"
            title="Page"
            hasMobileHeader
            helpPageId="page_help"
            customTitleBarButtons={[
                { title: "Extra", iconClassName: "bx-star", onClick: () => {} }
            ]}
            header={<span className="header-item" />}
            footer={<button type="submit" className="footer-button">OK</button>}
            show
            onHidden={() => {}}
            onBack={onBack}
            onSubmit={onSubmit}
        >body</Modal>
    );
}

async function renderOnPhone(dialog: ComponentChild) {
    mocks.isPhone = true;
    window.glob.device = "mobile";
    await act(async () => {
        render(dialog, container);
    });
}

function backButton() {
    return container.querySelector<HTMLButtonElement>(".modal-back-button");
}

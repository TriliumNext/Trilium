import { useEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type ToastOptions, toasts } from "../services/toast";
import { buildNote } from "../test/easy-froca";
import BasicWidget, { ReactWrappedWidget } from "./basic_widget";

vi.mock("../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/i18n")>()),
    t: (key: string, values?: object) => (values ? `${key} ${JSON.stringify(values)}` : key)
}));

class DivWidget extends BasicWidget {
    isOn = true;
    doRender() {
        this.$widget = $(`<div class="base" style="color: red"></div>`);
    }
    isEnabled() {
        return this.isOn;
    }
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("BasicWidget", () => {
    it("orders its children by position, which defaults to the order they are added in", () => {
        const parent = new BasicWidget();
        const [ first, second, early ] = [ new DivWidget(), new DivWidget(), new DivWidget() ];
        early.position = 15;
        parent.child(first, second).child(early).child(<span />);

        expect(parent.children.slice(0, 3)).toEqual([ first, early, second ]);
        expect([ first, second ].map((child) => child.getPosition())).toEqual([ 10, 20 ]);
        expect(parent.children[3]).toBeInstanceOf(ReactWrappedWidget);
        expect(first.parent).toBe(parent);

        const [ added, skipped ] = [ new DivWidget(), new DivWidget() ];
        parent.optChild(false, skipped).optChild(true, added);
        expect(parent.children).toContain(added);
        expect(parent.children).not.toContain(skipped);
    });

    it("puts its ID, classes, styles and CSS block on the element it renders", () => {
        const widget = new DivWidget()
            .id("mine").class("one").class("two").css("order", "2")
            .optCss(true, "top", "1px").optCss(false, "bottom", "1px")
            .collapsible().filling().contentSized().cssBlock(".mine { left: 0; }");
        const [ el ] = widget.render();

        expect(el.id).toBe("mine");
        expect([ ...el.classList ]).toEqual([ "base", "component", "one", "two" ]);
        expect(el.getAttribute("data-component-id")).toBe(widget.componentId);
        const { color, order, top, bottom, minWidth, minHeight, flexGrow } = el.style;
        expect({ color, order, top, bottom, flexGrow })
            .toEqual({ color: "red", order: "2", top: "1px", bottom: "", flexGrow: "1" });
        expect([ parseInt(minWidth, 10), parseInt(minHeight, 10) ]).toEqual([ 0, 0 ]);
        expect(el.getAttribute("style")).toContain("contain: none");
        expect(el.querySelector("style")?.textContent).toBe(".mine { left: 0; }");

        const [ tagged ] = new DivWidget().cssBlock("<style>.x { left: 0; }</style>").render();
        expect(tagged.querySelectorAll("style")).toHaveLength(1);
        expect(tagged.querySelector("style")?.textContent).toBe(".x { left: 0; }");
    });

    it("can be shown only while neither it nor its host hides it", () => {
        const widget = new DivWidget();
        widget.isOn = false;
        widget.render();
        expect([ widget.isHiddenInt(), widget.canBeShown() ]).toEqual([ true, false ]);

        widget.toggleInt(true);
        expect([ widget.isHiddenInt(), widget.canBeShown() ]).toEqual([ false, true ]);
        widget.toggleExt(false);
        expect([ widget.isHiddenExt(), widget.canBeShown() ]).toEqual([ true, false ]);
        widget.toggleExt(true);
        expect([ widget.isHiddenExt(), widget.canBeShown() ]).toEqual([ false, true ]);
    });

    it("knows the pane it is in, and leaves the page once removed", () => {
        const widget = new DivWidget();
        expect(widget.getClosestNtxId()).toBeNull();
        const $pane = $(`<div data-ntx-id="pane">`).append(widget.render());
        expect(widget.getClosestNtxId()).toBe("pane");
        widget.remove();
        expect($pane.children()).toHaveLength(0);
    });

    it("reports a widget that fails to render, with its script note when it has one", async () => {
        class BrokenWidget extends DivWidget {
            doRender() {
                super.doRender();
                throw new Error("Broken widget");
            }
        }
        vi.spyOn(console, "log").mockReturnValue(undefined);
        vi.spyOn(console, "error").mockReturnValue(undefined);
        const shown: ToastOptions[] = [];
        const collect = () => shown.push(...toasts.value.splice(0));
        toasts.value = [];
        // The element drawn before the failure still renders.
        expect(new BrokenWidget().render().hasClass("component")).toBe(true);
        collect();
        expect(shown).toHaveLength(1);
        expect(shown[0].id).toMatch(/^custom-widget-failure-unknown-/);
        expect(shown[0].message).toBe(
            `toast.widget-error.message-unknown {"message":"Broken widget"}`);

        const { noteId } = buildNote({ title: "Script" });
        const scripted = new BrokenWidget();
        scripted._noteId = noteId;
        scripted.render();
        await vi.waitFor(() => expect(toasts.value).toHaveLength(1));
        collect();
        expect(shown[1]).toMatchObject({
            id: `custom-widget-failure-${noteId}`,
            notes: [ noteId ],
            message: `toast.widget-error.message-custom ${JSON.stringify(
                { id: noteId, title: "Script", message: "Broken widget" })}`
        });
    });
});

describe("ReactWrappedWidget", () => {
    it("renders its element as the widget, and unmounts it on cleanup", () => {
        const unmounted = vi.fn();
        function Probe() {
            useEffect(() => unmounted, []);
            return <p className="probe">Hello</p>;
        }
        const widget = new ReactWrappedWidget(<Probe />);
        act(() => { widget.render(); });
        expect(widget.$widget.is("p.probe.component")).toBe(true);
        expect(unmounted).not.toHaveBeenCalled();
        act(() => widget.cleanup());
        expect(unmounted).toHaveBeenCalledOnce();
        act(() => widget.cleanup());
        expect(unmounted).toHaveBeenCalledOnce();
    });
});

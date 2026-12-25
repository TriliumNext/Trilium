import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderInto } from "../../../test/render";
import { useNoteFullscreen } from "./note_fullscreen";

const IPAD = "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)";

const cleanups: (() => void)[] = [];

afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    vi.restoreAllMocks();
});

describe("useNoteFullscreen", () => {
    it("asks for the screen everywhere but on iOS", async () => {
        const { target, state, toggle } = mount();
        const request = vi.fn(async () => {
            Object.defineProperty(document, "fullscreenElement", {
                value: target, configurable: true
            });
            document.dispatchEvent(new Event("fullscreenchange"));
        });
        cleanups.push(() => Reflect.deleteProperty(document, "fullscreenElement"));
        target.requestFullscreen = request;

        expect(state()).toEqual([ false, false ]);
        await toggle();
        expect(request).toHaveBeenCalledOnce();
        expect(state()).toEqual([ true, false ]);
    });

    it("fills the page on iOS until the button, Escape or another note leaves it", async () => {
        vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPAD);
        const { target, state, toggle, press, open } = mount();
        const request = vi.fn(async () => {});
        target.requestFullscreen = request;

        await toggle();
        expect(state()).toEqual([ true, true ]);
        expect(request).not.toHaveBeenCalled();
        await toggle();
        expect(state()).toEqual([ false, false ]);

        await toggle();
        press("a");
        expect(state()).toEqual([ true, true ]);
        press("Escape");
        expect(state()).toEqual([ false, false ]);

        await toggle();
        expect(state()).toEqual([ true, true ]);
        open("second");
        expect(state()).toEqual([ false, false ]);
    });

    it("lifts what confines the note while it fills the page, and puts it back", async () => {
        vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPAD);
        const { target, toggle } = mount();
        const outer = document.createElement("div");
        const inner = document.createElement("div");
        outer.style.cssText = "opacity: 0.5; color: red";
        inner.style.cssText = "position: relative; z-index: 3; will-change: transform";
        document.body.append(outer);
        outer.append(inner);
        inner.append(target);
        cleanups.push(() => outer.remove());

        await toggle();
        expect(outer.style.opacity).toBe("1");
        expect(outer.style.getPropertyPriority("opacity")).toBe("important");
        expect(outer.style.color).toBe("red");
        expect(inner.style.zIndex).toBe("auto");
        expect(inner.style.getPropertyValue("will-change")).toBe("auto");

        await toggle();
        expect(outer.style.opacity).toBe("0.5");
        expect(outer.style.getPropertyPriority("opacity")).toBe("");
        expect(inner.style.zIndex).toBe("3");
        expect(inner.style.getPropertyValue("will-change")).toBe("transform");
    });

    it("keeps handwriting out of the fields behind the note", async () => {
        vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPAD);
        const { target, toggle } = mount();
        const page = document.createElement("div");
        page.innerHTML = `<input class="title"><textarea></textarea>
            <div contenteditable="true"></div>
            <input class="already"><div class="fixed" contenteditable="false"></div>`;
        document.body.append(page);
        cleanups.push(() => page.remove());
        const field = (selector: string) => (
            page.querySelector<HTMLElement>(selector) ?? expect.unreachable()
        );
        const own = document.createElement("textarea");
        target.append(own);
        field(".already").inert = true;
        const behind = [ ".title", "textarea", "[contenteditable=true]" ];

        await toggle();
        expect(behind.map((selector) => !!field(selector).inert)).toEqual([ true, true, true ]);
        expect(!!own.inert).toBe(false);
        expect(!!field(".fixed").inert).toBe(false);

        await toggle();
        expect(behind.map((selector) => !!field(selector).inert)).toEqual([ false, false, false ]);
        expect(field(".already").inert).toBe(true);
    });
});

function mount() {
    const target = document.createElement("div");
    document.body.append(target);
    cleanups.push(() => target.remove());
    let current: ReturnType<typeof useNoteFullscreen> | undefined;
    let open = (_noteId: string) => {};
    function Harness() {
        const [ noteId, setNoteId ] = useState("first");
        open = setNoteId;
        current = useNoteFullscreen(target, noteId);
        return null;
    }
    act(() => void renderInto(<Harness />));

    return {
        target,
        state: () => current?.slice(0, 2),
        toggle: () => act(async () => current?.[2]()),
        press: (key: string) => act(() => {
            document.dispatchEvent(new KeyboardEvent("keydown", { key }));
        }),
        open: (noteId: string) => act(() => open(noteId))
    };
}

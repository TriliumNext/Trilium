import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    setZoomFactor: vi.fn(),
    save: vi.fn()
}));

vi.mock("../services/utils.js", async (importOriginal) => {
    const original = await importOriginal<typeof import("../services/utils.js")>();
    return { ...original, default: { ...original.default, isElectron: () => true } };
});
vi.mock("../services/options.js", () => ({
    default: { initializedPromise: new Promise(() => {}), getFloat: () => undefined, save: mocks.save }
}));
vi.mock("../services/native_window.js", () => ({ syncNativeWindowWithTheme: vi.fn() }));

describe("ZoomComponent", () => {
    beforeAll(async () => {
        Object.assign(window, {
            electronApi: { window: { getZoomFactor: () => 1, setZoomFactor: mocks.setZoomFactor } }
        });
        await import("./zoom.js");
    });

    afterEach(() => {
        vi.clearAllMocks();
        document.body.replaceChildren();
    });

    it("zooms the application on Ctrl+wheel, unless the element under the pointer took the wheel", () => {
        const element = document.createElement("div");
        document.body.append(element);

        element.dispatchEvent(ctrlWheel());
        expect(mocks.setZoomFactor).toHaveBeenCalledWith(1.1);
        mocks.setZoomFactor.mockClear();

        element.addEventListener("wheel", (e) => e.preventDefault());
        element.dispatchEvent(ctrlWheel());
        expect(mocks.setZoomFactor).not.toHaveBeenCalled();
    });
});

/** A Ctrl+wheel turn that zooms in. happy-dom ignores `ctrlKey` in the init dictionary. */
function ctrlWheel() {
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100 });
    Object.defineProperty(event, "ctrlKey", { value: true });
    return event;
}

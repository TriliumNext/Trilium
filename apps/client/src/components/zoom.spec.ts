import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
    let markOptionsLoaded = () => {};
    const optionsLoaded = new Promise<void>((resolve) => { markOptionsLoaded = resolve; });
    return {
        setZoomFactor: vi.fn(),
        getZoomFactor: vi.fn(() => 1),
        getFloat: vi.fn((): number | undefined => undefined),
        save: vi.fn(),
        optionsLoaded,
        markOptionsLoaded: () => markOptionsLoaded()
    };
});

vi.mock("../services/utils.js", async (importOriginal) => {
    const original = await importOriginal<typeof import("../services/utils.js")>();
    return { ...original, default: { ...original.default, isElectron: () => true } };
});
vi.mock("../services/options.js", () => ({
    default: {
        initializedPromise: mocks.optionsLoaded,
        getFloat: mocks.getFloat,
        save: mocks.save
    }
}));
vi.mock("../services/native_window.js", () => ({ syncNativeWindowWithTheme: vi.fn() }));

describe("ZoomComponent", () => {
    let zoomComponent: typeof import("./zoom.js").default;

    beforeAll(async () => {
        Object.assign(window, {
            electronApi: {
                window: {
                    getZoomFactor: mocks.getZoomFactor,
                    setZoomFactor: mocks.setZoomFactor
                }
            }
        });
        zoomComponent = (await import("./zoom.js")).default;
    });

    afterEach(() => {
        vi.clearAllMocks();
        mocks.getZoomFactor.mockReturnValue(1);
        document.body.replaceChildren();
    });

    it("starts at the saved zoom once the options have loaded", async () => {
        mocks.getFloat.mockReturnValueOnce(1.3);
        expect(mocks.setZoomFactor).not.toHaveBeenCalled();
        mocks.markOptionsLoaded();
        await mocks.optionsLoaded;
        expect(mocks.setZoomFactor).toHaveBeenCalledExactlyOnceWith(1.3);
        expect(mocks.save).not.toHaveBeenCalled();
    });

    it("steps by a tenth, saves the rounded zoom, and stops at either end of the range", async () => {
        vi.spyOn(console, "log").mockImplementation(() => {});
        mocks.getZoomFactor.mockReturnValue(1.2000000001);
        zoomComponent.zoomInEvent();
        expect(mocks.setZoomFactor).toHaveBeenLastCalledWith(1.3);
        expect(mocks.save).toHaveBeenLastCalledWith("zoomFactor", 1.3);
        zoomComponent.zoomOutEvent();
        expect(mocks.save).toHaveBeenLastCalledWith("zoomFactor", 1.1);
        zoomComponent.zoomResetEvent();
        expect(mocks.save).toHaveBeenLastCalledWith("zoomFactor", 1);
        zoomComponent.setZoomFactorAndSaveEvent({ zoomFactor: 2 });
        expect(mocks.save).toHaveBeenLastCalledWith("zoomFactor", 2);
        expect(mocks.save).toHaveBeenCalledTimes(4);

        mocks.getZoomFactor.mockReturnValue(2);
        zoomComponent.zoomInEvent();
        mocks.getZoomFactor.mockReturnValue(0.5);
        zoomComponent.zoomOutEvent();
        expect(mocks.save).toHaveBeenCalledTimes(4);
        expect(mocks.setZoomFactor).toHaveBeenCalledTimes(4);
    });

    it("zooms the application on Ctrl+wheel, unless the element under the pointer took it", () => {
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

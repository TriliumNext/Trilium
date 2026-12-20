import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ContextMenuOptions } from "./context_menu.js";

const mocks = vi.hoisted(() => ({
    isElectron: vi.fn(() => true),
    show: vi.fn(),
    copyImageReferenceToClipboard: vi.fn(),
    copyImageToClipboard: vi.fn(async () => {})
}));

vi.mock("../services/i18n.js", () => ({ t: (key: string) => key }));
vi.mock("../services/utils.js", () => ({ default: { isElectron: mocks.isElectron } }));
vi.mock("./context_menu.js", () => ({ default: { show: mocks.show } }));
vi.mock("../services/image.js", () => ({
    default: {
        copyImageReferenceToClipboard: mocks.copyImageReferenceToClipboard,
        copyImageToClipboard: mocks.copyImageToClipboard
    }
}));

import imageContextMenu from "./image_context_menu.js";

type Options = ContextMenuOptions<"copyImageReferenceToClipboard" | "copyImageToClipboard">;

describe("image context menu", () => {
    beforeEach(() => {
        document.body.innerHTML = "";
        mocks.isElectron.mockReturnValue(true);
    });

    afterEach(() => {
        vi.clearAllMocks();
    });

    /** Right-clicks `$target` and returns the options of the menu it shows. */
    function rightClick($target: JQuery<HTMLElement>) {
        const event = $.Event("contextmenu", { pageX: 12, pageY: 34 });
        $target.trigger(event);
        expect(event.isDefaultPrevented()).toBe(true);
        const options = mocks.show.mock.calls.at(-1)?.[0] as Options | undefined;
        expect(options).toBeDefined();
        return options as Options;
    }

    /** Picks `command`; the handler is async though `MenuHandler` is typed as returning `void`. */
    function select(options: Options, command: string) {
        return options.selectMenuItemHandler(
            { command } as Parameters<Options["selectMenuItemHandler"]>[0],
            {} as Parameters<Options["selectMenuItemHandler"]>[1]) as unknown as Promise<void>;
    }

    it("offers both copy commands at the pointer and runs them on the image", async () => {
        const $img = $("<img src='api/images/abc/image.png'>").appendTo(document.body);
        imageContextMenu.setupContextMenu($img);

        const options = rightClick($img);
        expect(options).toMatchObject({ x: 12, y: 34 });
        expect(options.items.map((item) => "command" in item ? item.command : undefined))
            .toEqual([ "copyImageReferenceToClipboard", "copyImageToClipboard" ]);

        await select(options, "copyImageReferenceToClipboard");
        expect(mocks.copyImageReferenceToClipboard.mock.calls[0][0][0]).toBe($img[0]);

        await select(options, "copyImageToClipboard");
        expect(mocks.copyImageToClipboard).toHaveBeenCalledWith("api/images/abc/image.png");

        await expect(select(options, "somethingElse")).rejects.toThrow("somethingElse");
    });

    it("acts on the image inside a viewer's container, referencing its wrapper", async () => {
        const $container = $("<div><span class='wrapper'><img src='a.png'></span></div>")
            .appendTo(document.body);
        imageContextMenu.setupContextMenu($container);

        const options = rightClick($container);
        await select(options, "copyImageReferenceToClipboard");
        expect(mocks.copyImageReferenceToClipboard.mock.calls[0][0][0])
            .toBe($container.find(".wrapper")[0]);

        await select(options, "copyImageToClipboard");
        expect(mocks.copyImageToClipboard).toHaveBeenCalledWith("a.png");
    });

    it("logs instead of copying an image without a source", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const $img = $("<img>").appendTo(document.body);
        imageContextMenu.setupContextMenu($img);

        await select(rightClick($img), "copyImageToClipboard");

        expect(error).toHaveBeenCalled();
        expect(mocks.copyImageToClipboard).not.toHaveBeenCalled();
        error.mockRestore();
    });

    it("installs once, and only on Electron", () => {
        const $img = $("<img src='a.png'>").appendTo(document.body);
        imageContextMenu.setupContextMenu($img);
        imageContextMenu.setupContextMenu($img);
        $img.trigger("contextmenu");
        expect(mocks.show).toHaveBeenCalledTimes(1);

        mocks.isElectron.mockReturnValue(false);
        const $other = $("<img src='b.png'>").appendTo(document.body);
        imageContextMenu.setupContextMenu($other);
        const event = $.Event("contextmenu");
        $other.trigger(event);
        expect(event.isDefaultPrevented()).toBe(false);
        expect(mocks.show).toHaveBeenCalledTimes(1);
    });
});

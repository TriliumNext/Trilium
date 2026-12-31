import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import openService from "../../services/open";
import { renderInto } from "../../test/render";
import DirectoryLink, { DirectoryLocation, FileLink } from "./DirectoryLink";

const platform = vi.hoisted(() => ({ isElectron: true }));
vi.mock("../../services/utils.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/utils.js")>()),
    isElectron: () => platform.isElectron
}));

describe("links to the file system", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        platform.isElectron = true;
    });

    it("open a directory, and reveal a file in its own", () => {
        const openDirectory = vi.spyOn(openService, "openDirectory").mockResolvedValue(undefined);
        const revealFile = vi.spyOn(openService, "revealFile").mockReturnValue(undefined);

        expect(press(renderInto(<DirectoryLink directory="/data" />)).defaultPrevented).toBe(true);
        expect(openDirectory).toHaveBeenCalledExactlyOnceWith("/data");
        press(renderInto(<FileLink filePath="/data/document.db" />));
        expect(revealFile).toHaveBeenCalledExactlyOnceWith("/data/document.db");
        expect(openDirectory).toHaveBeenCalledOnce();
    });

    it("are plain text outside the desktop app", () => {
        platform.isElectron = false;
        const container = renderInto(
            <DirectoryLocation label="Backups" directory="/data/backup" actions={<b>Change</b>} />);
        expect(container.querySelector("a")).toBeNull();
        expect(container.querySelector(".directory-location-path")?.textContent)
            .toBe("/data/backup");
        expect(container.querySelector(".directory-location-actions")?.textContent).toBe("Change");
    });

    function press(container: Element) {
        const link = container.querySelector("a");
        if (!link) throw new Error("There is no link to press.");
        const event = new MouseEvent("click", { bubbles: true, cancelable: true });
        act(() => void link.dispatchEvent(event));
        return event;
    }
});

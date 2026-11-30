import type { WebSocketMessage } from "@triliumnext/commons";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { post, processDownloadedBlob, handlers } = vi.hoisted(() => ({
    post: vi.fn(),
    processDownloadedBlob: vi.fn(async () => {}),
    handlers: new Set<(message: WebSocketMessage) => void>()
}));

vi.mock("../../services/server", () => ({ default: { post, get: vi.fn(async () => []) } }));
vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../../services/froca_updater", () => ({ default: { processDownloadedBlob } }));
vi.mock("../../services/ws", () => ({
    subscribeToMessages: (handler: (message: WebSocketMessage) => void) => handlers.add(handler),
    unsubscribeToMessage: (handler: (message: WebSocketMessage) => void) => handlers.delete(handler)
}));

import type FNote from "../../entities/fnote";
import options from "../../services/options";
import BlobStub from "./BlobStub";
import type { TypeWidgetProps } from "./type_widget";

const container = document.createElement("div");
document.body.appendChild(container);
const note = { noteId: "stubNote", blobId: "stubBlob" } as FNote;

async function mount() {
    await act(async () => render(<BlobStub {...{ note, ntxId: "pane", noteContext: undefined } as unknown as TypeWidgetProps} />, container));
}

async function send(message: WebSocketMessage) {
    await act(async () => {
        for (const handler of handlers) {
            handler(message);
        }
    });
}

const text = () => container.querySelector(".note-detail-blob-stub")?.textContent ?? "";
const buttons = () => [ ...container.querySelectorAll("button") ].map((button) => button.textContent?.trim());

beforeEach(() => {
    post.mockReset();
    options.set("syncServerHost", "");
});

afterEach(async () => {
    await act(async () => render(null, container));
});

describe("BlobStub", () => {
    it("downloads the content at once and shows that it is downloading", async () => {
        post.mockResolvedValue({ status: "downloading" });

        await mount();

        expect(post).toHaveBeenCalledWith("sync/download-blob/stubBlob");
        expect(text()).toContain("blob_stub.downloading");
        expect(buttons()).toEqual([]);

        // Another blob's outcome leaves this one downloading.
        await send({ type: "blob-download", blobId: "otherBlob", outcome: "failed" });
        expect(text()).toContain("blob_stub.downloading");
    });

    it("offers to try again after a failed download, and downloads again", async () => {
        post.mockResolvedValue({ status: "downloading" });
        await mount();

        await send({ type: "blob-download", blobId: "stubBlob", outcome: "failed" });
        expect(text()).toContain("blob_stub.download_failed");
        const tryAgain = [ ...container.querySelectorAll("button") ].find((button) => button.textContent?.trim() === "blob_stub.try_again");
        expect(tryAgain).toBeDefined();

        await act(async () => tryAgain?.click());
        expect(post).toHaveBeenCalledTimes(2);
        expect(text()).toContain("blob_stub.downloading");
    });

    it("says the content is not available when the sync server has none, or there is no sync server", async () => {
        post.mockResolvedValue({ status: "downloading" });
        await mount();
        await send({ type: "blob-download", blobId: "stubBlob", outcome: "unavailable" });
        expect(text()).toContain("blob_stub.not_synced");
        expect(buttons()).not.toContain("blob_stub.try_again");

        await act(async () => render(null, container));
        post.mockResolvedValue({ status: "unavailable" });
        await mount();
        expect(text()).toContain("blob_stub.not_synced");
    });

    it("opens the note on the sync server", async () => {
        options.set("syncServerHost", "https://sync.example.com//");
        const open = vi.spyOn(window, "open").mockImplementation(() => null);
        post.mockResolvedValue({ status: "unavailable" });
        await mount();

        const openOnServer = [ ...container.querySelectorAll("button") ].find((button) => button.textContent?.trim() === "blob_stub.open_on_server");
        expect(openOnServer).toBeDefined();
        await act(async () => openOnServer?.click());

        expect(open).toHaveBeenCalledWith("https://sync.example.com/#root/stubNote", "_blank", "noopener,noreferrer");
        open.mockRestore();
    });

    it("treats a failed request as a failed download", async () => {
        post.mockRejectedValue(new Error("offline"));

        await mount();

        expect(text()).toContain("blob_stub.download_failed");
    });

    it("reloads the note when its content arrived before the request", async () => {
        post.mockResolvedValue({ status: "downloaded" });

        await mount();

        expect(processDownloadedBlob).toHaveBeenCalledWith("stubBlob");
    });

    it("stops listening once removed", async () => {
        post.mockResolvedValue({ status: "downloading" });
        await mount();
        expect(handlers.size).toBe(1);

        await act(async () => render(null, container));

        expect(handlers.size).toBe(0);
    });
});

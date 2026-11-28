import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
    let markReady = () => {};
    const ready = new Promise<void>((resolve) => {
        markReady = resolve;
    });
    return {
        isReady: false,
        ready,
        markReady: () => {
            h.isReady = true;
            markReady();
        },
        encrypt: vi.fn(async (text: string) => Buffer.from(`v11${text}`)),
        decrypt: vi.fn(async (blob: Buffer) => ({
            result: blob.toString().slice(3), shouldReEncrypt: blob.toString().endsWith("!")
        }))
    };
});

vi.mock("electron", () => ({
    default: {
        app: { isReady: () => h.isReady, whenReady: () => h.ready },
        safeStorage: {
            isAsyncEncryptionAvailable: async () => true,
            encryptStringAsync: (text: string) => h.encrypt(text),
            decryptStringAsync: (blob: Buffer) => h.decrypt(blob)
        }
    }
}));

const { osKeyProtector } = await import("./os_keyring.js");

describe("the protector over safeStorage", () => {
    it("waits for Electron to be ready before it asks the operating system", async () => {
        Object.defineProperty(process, "platform", { value: "win32", configurable: true });
        const available = osKeyProtector.isAvailable();
        const sealed = osKeyProtector.seal("the data key");
        const opened = osKeyProtector.open(Buffer.from("v11the data key"));
        await Promise.resolve();
        expect(h.encrypt).not.toHaveBeenCalled();
        expect(h.decrypt).not.toHaveBeenCalled();

        h.markReady();
        expect(await available).toBe(true);
        expect((await sealed).toString()).toBe("v11the data key");
        expect(await opened).toEqual({ text: "the data key", shouldReEncrypt: false });
    });

    it("passes on that the operating system rotated its key", async () => {
        expect(await osKeyProtector.open(Buffer.from("v11rotated!")))
            .toEqual({ text: "rotated!", shouldReEncrypt: true });
    });
});

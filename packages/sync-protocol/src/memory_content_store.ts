import type { Content } from "./content.js";
import type { ContentStore } from "./contents.js";

/** The blobs of a device in memory, for tests and the simulation. */
export class MemoryContentStore implements ContentStore {
    readonly blobs = new Map<string, Uint8Array>();
    private readonly contents = new Map<string, Content>();
    private readonly pending = new Set<string>();

    /** It can't undo anything, so an error leaves what was written before it. */
    transaction<T>(action: () => T) {
        return action();
    }

    getContent(blobId: string) {
        return this.contents.get(blobId);
    }

    setContent(content: Content) {
        this.contents.set(content.blobId, content);
    }

    isPending(chunkId: string) {
        return this.pending.has(chunkId);
    }

    setPending(chunkId: string, isPending: boolean) {
        if (isPending) {
            this.pending.add(chunkId);
        } else {
            this.pending.delete(chunkId);
        }
    }

    async readBlob(blobId: string, start: number, end: number): Promise<Uint8Array> {
        const blob = this.blobs.get(blobId);
        if (!blob) {
            throw new Error(`The blob ${blobId} isn't on this device`);
        }

        return blob.slice(start, end);
    }
}

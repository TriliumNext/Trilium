import type { PluginOptions } from "@triliumnext/commons/src/lib/plugin_ui.js";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getPluginManifestOfMime } = vi.hoisted(() => ({ getPluginManifestOfMime: vi.fn() }));
vi.mock("./plugins", () => ({ getPluginManifestOfMime }));

import Component from "../components/component";
import LoadResults from "../services/load_results";
import server from "../services/server";
import { ParentComponent } from "../widgets/react/react_utils";
import type { TypeWidgetProps } from "../widgets/type_widgets/type_widget";
import utils from "../services/utils";
import { downloadPluginFile, MAX_PLUGIN_DOWNLOAD_SIZE, PluginNoteContext, usePluginOptions } from "./plugin_host";

const container = document.createElement("div");
document.body.appendChild(container);

describe("usePluginOptions", () => {
    let host: Component;
    let stored: Record<"synced" | "local", Record<string, string>>;
    let options: PluginOptions | undefined;

    beforeEach(() => {
        host = new Component();
        stored = { synced: { ".drawio-config": "{\"language\":\"de\"}" }, local: { ui: "min" } };
        getPluginManifestOfMime.mockReturnValue({ id: "drawio" });
        vi.spyOn(server, "get").mockImplementation(async () => structuredClone(stored));
        vi.spyOn(server, "put").mockImplementation(async (url: string, body: unknown) => {
            const [ , scope, key ] = /options\/(synced|local)\/(.+)$/.exec(url) ?? [];
            stored[scope as "synced"][decodeURIComponent(key)] = (body as { value: string }).value;
        });
    });
    afterEach(async () => {
        await act(async () => render(null, container));
        vi.restoreAllMocks();
    });

    async function show(scope: "synced" | "local", mime = "application/vnd.jgraph.mxfile") {
        function Probe() {
            options = usePluginOptions(scope);
            return null;
        }
        const props = {
            note: { noteId: "n1", mime }, ntxId: "pane", noteContext: undefined
        } as unknown as TypeWidgetProps;
        await act(async () => render((
            <ParentComponent.Provider value={host}>
                <PluginNoteContext.Provider value={props}>
                    <Probe />
                </PluginNoteContext.Provider>
            </ParentComponent.Provider>
        ), container));
    }

    async function report(...names: string[]) {
        const loadResults = new LoadResults([]);
        for (const name of names) loadResults.addPluginOption(name);
        await act(async () => {
            await host.handleEvent("entitiesReloaded", { loadResults });
        });
    }

    it("reads the options of the plugin in one scope, and writes one", async () => {
        await show("synced");
        await vi.waitFor(() => expect(options?.status).toBe("ready"));
        expect(server.get).toHaveBeenCalledWith("plugins/drawio/options");
        expect(options?.values).toEqual({ ".drawio-config": "{\"language\":\"de\"}" });

        await act(async () => options?.set("recentColors", "#fff"));
        expect(server.put)
            .toHaveBeenCalledWith("plugins/drawio/options/synced/recentColors", { value: "#fff" });
        expect(options?.values)
            .toEqual({ ".drawio-config": "{\"language\":\"de\"}", recentColors: "#fff" });

        // An empty value removes the key.
        await act(async () => options?.set(".drawio-config", ""));
        expect(options?.values).toEqual({ recentColors: "#fff" });
    });

    it("keeps a value that it wrote when a read from before the write answers after it", async () => {
        await show("synced");
        await vi.waitFor(() => expect(options?.status).toBe("ready"));

        // A read starts, for a change made elsewhere, and its answer is from before the write.
        const before = structuredClone(stored);
        let answerRead: () => void = () => {};
        vi.mocked(server.get).mockImplementationOnce(() => new Promise((resolve) => {
            answerRead = () => resolve(before);
        }));
        await report("plugin:drawio:synced:other");
        await act(async () => options?.set("recentColors", "#fff"));
        await act(async () => answerRead());

        await vi.waitFor(() => expect(options?.values).toEqual({ ".drawio-config": "{\"language\":\"de\"}", recentColors: "#fff" }));
        // The read that the write overtook is asked again, as its answer was dropped.
        expect(server.get).toHaveBeenCalledTimes(3);
    });

    it("reads again when an option of its plugin and scope changes elsewhere", async () => {
        await show("local");
        await vi.waitFor(() => expect(options?.values).toEqual({ ui: "min" }));
        vi.mocked(server.get).mockClear();

        await report("plugin:other_plugin:local:ui", "plugin:drawio:synced:ui", "theme");
        expect(server.get).not.toHaveBeenCalled();

        stored.local.ui = "sketch";
        await report("plugin:drawio:local:ui");
        await vi.waitFor(() => expect(options?.values).toEqual({ ui: "sketch" }));
        expect(server.get).toHaveBeenCalledTimes(1);
    });

    it("refuses a note that no installed plugin displays", async () => {
        getPluginManifestOfMime.mockReturnValue(undefined);
        vi.spyOn(console, "error").mockImplementation(() => {});
        await expect(show("synced", "application/x-unknown"))
            .rejects.toThrow("No installed plugin displays this note.");
    });
});

describe("downloadPluginFile", () => {
    afterEach(() => vi.restoreAllMocks());

    it("saves a file only for a plugin with the permission, under a plain file name", async () => {
        const triggerDownload = vi.spyOn(utils, "triggerDownload").mockImplementation(() => {});
        const allowed = { id: "drawio", name: "Draw.io", version: "1", apiVersion: 1, permissions: [ "downloads" as const ] };

        await expect(downloadPluginFile({ ...allowed, permissions: undefined }, { name: "a.txt", mime: "text/plain", data: "a" }))
            .rejects.toThrow("the permission 'downloads'");
        expect(triggerDownload).not.toHaveBeenCalled();

        await downloadPluginFile(allowed, { name: "Diagram.png", mime: "image/png", data: new Blob([ "png" ]) });
        expect(triggerDownload).toHaveBeenLastCalledWith("Diagram.png", "data:image/png;base64,cG5n");

        // A path, characters that no file name holds and an unknown type are left out.
        await downloadPluginFile(allowed, { name: "../../.ssh/<id>.txt", mime: "Text/HTML; x", data: "hi" });
        expect(triggerDownload).toHaveBeenLastCalledWith("id.txt", "data:application/octet-stream;base64,aGk=");
        for (const name of [ "", "...", 3 ]) {
            await downloadPluginFile(allowed, { name, mime: "text/plain", data: "" } as never);
            expect(triggerDownload.mock.lastCall?.[0]).toBe("download");
        }

        await expect(downloadPluginFile(allowed, { name: "a", mime: "text/plain", data: 5 } as never)).rejects.toThrow("Blob or a string");
        const tooLarge = new Blob([ new Uint8Array(MAX_PLUGIN_DOWNLOAD_SIZE + 1) ]);
        await expect(downloadPluginFile(allowed, { name: "big.bin", mime: "application/octet-stream", data: tooLarge })).rejects.toThrow("at most");
        expect(triggerDownload).toHaveBeenCalledTimes(5);
    });
});

import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import LoadResults from "../../../services/load_results";
import options from "../../../services/options";
import server from "../../../services/server";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../react_utils";
import {
    useColorScheme, useTriliumOption, useTriliumOptionInt, useTriliumOptionJson, useUserThemes
} from "./options";

const logError = vi.hoisted(() => vi.fn());
vi.mock("../../../services/ws", () => ({ default: { logError } }));

const reloadFrontendApp = vi.hoisted(() => vi.fn());
vi.mock("../../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../services/utils")>()),
    reloadFrontendApp
}));

afterEach(() => {
    vi.restoreAllMocks();
});

describe("useColorScheme", () => {
    it("follows the theme", async () => {
        const host = new Component();
        const seen: string[] = [];
        function Harness() {
            seen.push(useColorScheme());
            return null;
        }
        await act(async () => {
            renderInto(
                <ParentComponent.Provider value={host}><Harness /></ParentComponent.Provider>);
        });
        for (const themeStyle of [ "dark", "light" ] as const) {
            await act(async () => { await host.handleEvent("themeChanged", { themeStyle }); });
            expect(seen.at(-1)).toBe(themeStyle);
        }
    });
});

describe("useTriliumOption", () => {
    it("follows the changes of its own option made elsewhere", async () => {
        options.load({ theme: "light" });
        const host = new Component();
        const seen: string[] = [];
        function Harness() {
            seen.push(useTriliumOption("theme")[0]);
            return null;
        }
        await act(async () => {
            renderInto(
                <ParentComponent.Provider value={host}><Harness /></ParentComponent.Provider>);
        });
        for (const name of [ "zoomFactor", "theme" ] as const) {
            options.set("theme", "dark");
            const loadResults = new LoadResults([]);
            loadResults.addOption(name);
            await act(async () => {
                await host.handleEvent("entitiesReloaded", { loadResults });
            });
            expect(seen.at(-1)).toBe(name === "theme" ? "dark" : "light");
        }
    });

    it("reads and writes numbers and JSON, reloading the page where asked to", async () => {
        options.load({ maxContentWidth: "800", customFontList: '["a"]' } as never);
        const save = vi.spyOn(options, "save").mockResolvedValue(undefined);
        let width: ReturnType<typeof useTriliumOptionInt> | undefined;
        let list: ReturnType<typeof useTriliumOptionJson<string[]>> | undefined;
        function Harness() {
            width = useTriliumOptionInt("maxContentWidth");
            list = useTriliumOptionJson<string[]>("customFontList" as never, true);
            return null;
        }
        renderInto(<Harness />);
        expect([ width?.[0], list?.[0] ]).toEqual([ 800, [ "a" ] ]);

        await act(async () => width?.[1](900));
        expect(save).toHaveBeenLastCalledWith("maxContentWidth", 900);
        expect(width?.[0]).toBe(900);
        expect(reloadFrontendApp).not.toHaveBeenCalled();
        await act(async () => list?.[1]([ "a", "b" ]));
        expect(save).toHaveBeenLastCalledWith("customFontList", '["a","b"]');
        expect(list?.[0]).toEqual([ "a", "b" ]);
        expect(reloadFrontendApp).toHaveBeenCalledOnce();
    });

    it("logs a failed save and puts the previous value back", async () => {
        options.load({ theme: "light" });
        const save = vi.spyOn(options, "save").mockRejectedValue(new Error("Disk full"));

        let setTheme: ((value: string) => Promise<void>) | undefined;
        function Harness() {
            const [ theme, set ] = useTriliumOption("theme");
            setTheme = set;
            return <span>{theme}</span>;
        }
        const container = renderInto(<Harness />);
        expect(container.textContent).toBe("light");

        await act(async () => {
            await setTheme?.("dark");
        });

        expect(save).toHaveBeenCalledWith("theme", "dark");
        await vi.waitFor(() => expect(logError).toHaveBeenCalledWith("Disk full"));
        expect(container.textContent).toBe("light");
    });
});

describe("useUserThemes", () => {
    it("lists the themes the server knows, and none when it answers nothing", async () => {
        const themes = [ { val: "mine", title: "Mine", noteId: "theme1" } ];
        const get = vi.spyOn(server, "get").mockResolvedValueOnce(themes);
        let seen: ReturnType<typeof useUserThemes> | undefined;
        function Harness() {
            seen = useUserThemes();
            return null;
        }
        await act(async () => void renderInto(<Harness />));
        await vi.waitFor(() => expect(seen).toEqual(themes));
        expect(get).toHaveBeenCalledExactlyOnceWith("options/user-themes");

        get.mockResolvedValueOnce(undefined);
        await act(async () => void renderInto(<Harness />));
        await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(2));
        await act(async () => {});
        expect(seen).toEqual([]);
    });
});

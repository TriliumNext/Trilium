import type { AppInfo } from "@triliumnext/commons";
import type { ReactElement } from "preact/compat";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import contributors from "../../../../../contributors.json";
import Component from "../../components/component";
import server from "../../services/server";
import { enableMouseEventProperties } from "../../test/dom_events";
import { renderInto } from "../../test/render";
import type { ModalProps } from "../react/Modal";
import { ParentComponent } from "../react/react_utils";
import AboutDialog from "./about";

vi.mock("../../services/i18n", () => ({
    t: (key: string, values: Record<string, unknown> = {}) =>
        [ key, ...Object.entries(values).map(([ name, value ]) => `${name}=${value}`) ].join(" ")
}));
vi.mock("react-i18next", () => ({
    Trans: ({ components }: { components: Record<string, ReactElement> }) => (
        <>{Object.values(components)}</>
    )
}));
vi.mock("../react/Modal.js", () => ({
    default: ({ children, className, onHidden, show }: ModalProps) => (show
        ? (
            <div className={`modal-stub ${className}`}>
                <button className="modal-close" onClick={onHidden} />
                {children}
            </div>
        )
        : null)
}));

const REVISION = "0123456789abcdef";

describe("AboutDialog", () => {
    beforeAll(enableMouseEventProperties);
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("shows the versions, the build and the data directory, asked for only once", async () => {
        const { component, container, get } = await openAbout();
        expect(container.querySelector(".modal-stub")?.classList.contains("stable")).toBe(true);
        expect(container.querySelector(".channel-name")).toBeNull();
        expect(iconOf(container)).toBe("default");
        const sheet = container.querySelector(".about-dialog-property-sheet");
        expect(sheet?.textContent)
            .toContain("about.version appVersion=1.2.3 dbVersion=240 syncVersion=37");
        const commit = container.querySelector(".build-info a");
        expect(commit?.getAttribute("href"))
            .toBe(`https://github.com/TriliumNext/Trilium/commit/${REVISION}`);
        expect(commit?.textContent).toBe("0123456");
        expect(sheet?.textContent).toContain("/data/trilium");

        await act(async () => container.querySelector<HTMLElement>(".modal-close")?.click());
        expect(container.querySelector(".modal-stub")).toBeNull();
        await open(component);
        expect(container.querySelector(".modal-stub")).not.toBeNull();
        expect(get).toHaveBeenCalledExactlyOnceWith("app-info");
    });

    it("marks a nightly build, and leaves out what the server does not tell", async () => {
        const { container } = await openAbout({
            appVersion: "1.2.3-test-1", buildRevision: "", dataDirectory: undefined
        });
        expect(container.querySelector(".modal-stub")?.classList.contains("nightly")).toBe(true);
        expect(container.querySelector(".channel-name")?.textContent).toBe("about.channel.nightly");
        expect(iconOf(container)).toBe("nightly");
        expect(container.querySelector(".build-info a")).toBeNull();
        expect(container.textContent).not.toContain("about.data_directory");
    });

    it("credits every contributor, with the role of those who have one", async () => {
        const { container } = await openAbout();
        const links = [ ...container.querySelectorAll(".contributor-list a") ].slice(0, -1);
        expect(links.map((link) => [ link.textContent, link.getAttribute("href") ])).toEqual(
            contributors.contributors.map(({ fullName, name, url }) => [ fullName ?? name, url ]));
        const roles = contributors.contributors.flatMap(({ role }) => (role ? [ role ] : []));
        expect([ ...container.querySelectorAll(".contributor-role") ].map((el) => el.textContent))
            .toEqual(roles.map((role) => `about.contributor_roles.${role}`));
    });

    it("shows the classic icon while the original developer's role is hovered", async () => {
        const { container } = await openAbout();
        vi.useFakeTimers();
        const hover = (role: string, type: "mouseenter" | "mouseleave") => act(() => {
            const label = [ ...container.querySelectorAll(".contributor-role") ]
                .find((el) => el.textContent === `about.contributor_roles.${role}`);
            label?.parentElement?.dispatchEvent(new MouseEvent(type));
        });
        const wait = (ms: number) => act(() => {
            vi.advanceTimersByTime(ms);
        });

        // Left before the delay is over.
        hover("original-dev", "mouseenter");
        wait(400);
        hover("original-dev", "mouseleave");
        wait(400);
        expect(iconOf(container)).toBe("default");

        hover("original-dev", "mouseenter");
        wait(500);
        expect(iconOf(container)).toBe("classic");
        hover("original-dev", "mouseleave");
        expect(iconOf(container)).toBe("default");

        hover("lead-dev", "mouseenter");
        wait(1000);
        expect(iconOf(container)).toBe("default");
    });

    async function openAbout(fields: Partial<AppInfo> = {}) {
        const info = {
            appVersion: "1.2.3", dbVersion: 240, syncVersion: 37, buildRevision: REVISION,
            buildDate: "2026-01-01T10:00:00Z", dataDirectory: "/data/trilium", ...fields
        } as unknown as AppInfo;
        const get = vi.spyOn(server, "get").mockResolvedValue(info);
        const component = new Component();
        const container = renderInto(
            <ParentComponent.Provider value={component}><AboutDialog /></ParentComponent.Provider>
        );
        await open(component);
        return { component, container, get };
    }

    async function open(component: Component) {
        await act(async () => {
            await component.handleEvent("openAboutDialog", {});
        });
    }

    function iconOf(container: Element) {
        return container.querySelector(".about-dialog-content .icon")?.getAttribute("data-icon");
    }
});

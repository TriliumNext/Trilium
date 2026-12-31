import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const serverGet = vi.fn<(url: string) => Promise<string | Uint8Array>>();

vi.mock("../../../services/server", () => ({
    default: { get: (url: string) => serverGet(url) }
}));

// Pinned rather than read from the environment: the tiles' units are what the assertions read,
// and the host machine's locale must not decide whether they say km or mi.
vi.mock("../../../utils/formatters", () => ({
    getMeasurementSystem: () => "metric",
    formatDateTime: (date: Date) => date.toISOString().slice(0, 10)
}));

// i18next is never initialized under test, so t() is rendered deterministic instead: the key with
// the interpolated values appended, e.g. "gpx_preview.unit_km|11.1".
vi.mock("../../../services/i18n", () => ({
    t: (key: string, opts?: Record<string, unknown>) => [ key, ...Object.values(opts ?? {}) ].join("|")
}));

// Collapsible pulls the real hooks module, which imports half the app (app_context, keyboard
// actions) at module scope; only the two hooks it actually uses are stood in for.
vi.mock("../../react/hooks/dom", () => ({
    useElementSize: () => ({ width: 100, height: 100 }),
    useUniqueName: () => "test-collapsible"
}));

const { default: GpxPreview } = await import("./GpxPreview");

type PreviewProps = Parameters<typeof GpxPreview>[0];

const GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1" creator="test">
    <metadata><name>Ridge loop</name><desc>Up and back down</desc></metadata>
    <trk><trkseg>
        <trkpt lat="0" lon="0"><ele>100</ele><time>2024-06-01T10:00:00Z</time></trkpt>
        <trkpt lat="0" lon="0.05"><ele>150</ele><time>2024-06-01T10:30:00Z</time></trkpt>
        <trkpt lat="0" lon="0.1"><ele>120</ele><time>2024-06-01T11:00:00Z</time></trkpt>
    </trkseg></trk>
</gpx>`;

let container: HTMLDivElement;

beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
});

afterEach(() => {
    act(() => render(null, container));
    container.remove();
    vi.clearAllMocks();
});

function mount({ noteId = "gpx1", title = "hike.gpx", color = null as string | null, blob = { blobId: "blobA" } } = {}) {
    const note = {
        noteId,
        title,
        mime: "application/gpx+xml",
        getLabelValue: () => color
    } as unknown as PreviewProps["note"];
    render(<GpxPreview note={note} blob={blob as PreviewProps["blob"]} />, container);
}

function tileValue(label: string): string | undefined {
    for (const tile of container.querySelectorAll(".gpx-stat")) {
        if (tile.querySelector(".gpx-stat-label")?.textContent === label) {
            return tile.querySelector(".gpx-stat-value")?.textContent ?? undefined;
        }
    }
    return undefined;
}

describe("GpxPreview", () => {
    it("fetches the file raw and lays the track's numbers out as tiles", async () => {
        serverGet.mockResolvedValue(GPX);

        mount();
        await vi.waitFor(() => expect(container.querySelector(".gpx-preview")).not.toBeNull());
        expect(serverGet).toHaveBeenCalledWith("notes/gpx1/open");

        // 0.1° along the equator ≈ 11.1 km, walked in an hour. The decimal separator is the
        // machine's, so the fraction is matched rather than spelled.
        expect(tileValue("gpx_preview.distance")).toMatch(/^gpx_preview\.unit_km\|11[.,]1$/);
        expect(tileValue("gpx_preview.duration")).toBe("gpx_preview.duration_hours_minutes|1|0");
        expect(tileValue("gpx_preview.avg_speed")).toMatch(/^gpx_preview\.unit_kmh\|11[.,]1$/);
        expect(tileValue("gpx_preview.elevation_gain")).toBe("gpx_preview.unit_m|50");
        expect(tileValue("gpx_preview.elevation_loss")).toBe("gpx_preview.unit_m|30");
        expect(tileValue("gpx_preview.max_elevation")).toBe("gpx_preview.unit_m|150");
        expect(tileValue("gpx_preview.recorded_on")).toBe("2024-06-01");
        expect(tileValue("gpx_preview.points")).toBe("3");
        expect(tileValue("gpx_preview.segments")).toBe("1");
        // A single track and no routes/waypoints say nothing worth a tile — and one journey is
        // nothing to list either.
        expect(tileValue("gpx_preview.tracks")).toBeUndefined();
        expect(tileValue("gpx_preview.routes")).toBeUndefined();
        expect(tileValue("gpx_preview.waypoints")).toBeUndefined();
        expect(container.querySelector(".gpx-journeys")).toBeNull();

        // The file's own name and description are shown (the note is titled differently).
        expect(container.querySelector(".gpx-preview-name")?.textContent).toBe("Ridge loop");
        expect(container.querySelector(".gpx-preview-description")?.textContent).toBe("Up and back down");

        // The elevation profile is drawn, spanning the track's extremes.
        expect(container.querySelector(".gpx-profile-line")).not.toBeNull();
        expect(container.querySelector(".gpx-profile-max")?.textContent).toBe("gpx_preview.unit_m|150");
        expect(container.querySelector(".gpx-profile-min")?.textContent).toBe("gpx_preview.unit_m|100");

        // And the way to the whole track is pointed out. (Inside a geo map's own pane the hint is
        // suppressed by the pane's CSS, which a DOM assertion here cannot see.)
        expect(container.querySelector(".gpx-preview-map-hint")?.textContent).toContain("gpx_preview.map_hint");
    });

    it("lists the journeys when the file holds more than one, each with its own distance", async () => {
        serverGet.mockResolvedValue(`<?xml version="1.0" encoding="UTF-8"?>
<gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1" creator="test">
    <trk><name>Day one</name><trkseg>
        <trkpt lat="0" lon="0"/><trkpt lat="0" lon="0.01"/>
    </trkseg></trk>
    <rte>
        <rtept lat="0" lon="1"/><rtept lat="0" lon="1.02"/>
    </rte>
</gpx>`);

        mount();
        await vi.waitFor(() => expect(container.querySelector(".gpx-journeys")).not.toBeNull());

        // A track and a route together are headed as neither alone would be.
        expect(container.querySelector(".gpx-journeys .collapsible-title")?.textContent)
            .toContain("gpx_preview.journeys_with_count|2");

        const rows = [ ...container.querySelectorAll(".gpx-journey-list > li") ];
        expect(rows.map((row) => row.querySelector(".gpx-journey-name")?.textContent))
            .toEqual([ "Day one", "gpx_preview.unnamed" ]);
        // 0.01° and 0.02° along the equator: ~1.11 km and ~2.22 km.
        expect(rows[0].querySelector(".gpx-journey-distance")?.textContent).toMatch(/^gpx_preview\.unit_km\|1[.,]11$/);
        expect(rows[1].querySelector(".gpx-journey-distance")?.textContent).toMatch(/^gpx_preview\.unit_km\|2[.,]22$/);
    });

    it("heads a listing of one kind of journey by that kind, with its count", async () => {
        const points = `lat="0" lon="0"/><POINT lat="0" lon="0.01"/>`;
        const track = `<trk><trkseg><trkpt ${points.replace("POINT", "trkpt")}</trkseg></trk>`;
        const route = `<rte><rtept ${points.replace("POINT", "rtept")}</rte>`;
        const headings: (string | null | undefined)[] = [];
        const counts: (string | undefined)[][] = [];
        for (const [ noteId, journeys ] of [
            [ "tracks", track + track ], [ "routes", route + route ]
        ]) {
            serverGet.mockResolvedValue(
                `<gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1">${journeys}</gpx>`);
            mount({ noteId });
            await vi.waitFor(() => expect(container.querySelector(
                `.${noteId === "tracks" ? "bx-trip" : "bx-directions"}`
            )).not.toBeNull());
            headings.push(container.querySelector(".gpx-journeys .collapsible-title")?.textContent);
            counts.push([ tileValue("gpx_preview.tracks"), tileValue("gpx_preview.routes") ]);
        }

        expect(headings[0]).toContain("gpx_preview.tracks_with_count|2");
        expect(headings[1]).toContain("gpx_preview.routes_with_count|2");
        expect(counts).toEqual([ [ "2", undefined ], [ undefined, "2" ] ]);
        // Without times or elevations, the file has neither these tiles nor a profile.
        expect(tileValue("gpx_preview.distance")).toBeDefined();
        expect(tileValue("gpx_preview.duration")).toBeUndefined();
        expect(tileValue("gpx_preview.elevation_gain")).toBeUndefined();
        expect(container.querySelector(".gpx-profile")).toBeNull();
    });

    it("gives a trip under an hour in minutes", async () => {
        serverGet.mockResolvedValue(GPX.replace("T10:30:00Z", "T10:20:00Z")
            .replace("T11:00:00Z", "T10:45:00Z"));
        mount();
        await vi.waitFor(() => expect(tileValue("gpx_preview.duration"))
            .toBe("gpx_preview.duration_minutes|45"));
    });

    it("gives no speed for a recording that never moved", async () => {
        serverGet.mockResolvedValue(GPX.replace("lon=\"0.05\"", "lon=\"0\"")
            .replace("lon=\"0.1\"", "lon=\"0\""));
        mount();
        await vi.waitFor(() => expect(tileValue("gpx_preview.duration")).toBeDefined());
        expect(tileValue("gpx_preview.avg_speed")).toBeUndefined();
    });

    it("shows a file that holds waypoints only, without a track to measure", async () => {
        serverGet.mockResolvedValue(`<gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1">
            <wpt lat="0" lon="0"/></gpx>`);
        mount();
        await vi.waitFor(() => expect(tileValue("gpx_preview.waypoints")).toBe("1"));
        expect(container.querySelector(".gpx-waypoint-name")?.textContent)
            .toBe("gpx_preview.unnamed");
        expect(container.querySelectorAll(".gpx-stat")).toHaveLength(1);
    });

    it("reads out the point of the profile nearest to the pointer", async () => {
        serverGet.mockResolvedValue(GPX);
        mount();
        await vi.waitFor(() => expect(container.querySelector(".gpx-profile-plot")).not.toBeNull());
        const plot = container.querySelector<HTMLElement>(".gpx-profile-plot");
        const hover = async (clientX: number) => {
            await act(async () => {
                plot?.dispatchEvent(new PointerEvent("pointermove", { clientX, bubbles: true }));
            });
            return container.querySelector(".gpx-profile-tooltip")?.textContent ?? null;
        };

        // A plot that is not laid out has no position to read.
        expect(await hover(100)).toBeNull();
        if (plot) plot.getBoundingClientRect = () => new DOMRect(50, 0, 200, 100);

        // The three points are at 0, half and all of the track, as high as 100, 150 and 120 meters.
        expect(await hover(50 + 80)).toContain("gpx_preview.unit_m|150");
        expect(container.querySelector(".gpx-profile-crosshair")?.getAttribute("x1"))
            .toMatch(/^(500|499\.9|500\.0)/);
        expect(await hover(50 + 40)).toContain("gpx_preview.unit_m|100");
        expect(await hover(50 + 170)).toContain("gpx_preview.unit_m|120");
        // Past either end, the pointer reads the end.
        expect(await hover(0)).toContain("gpx_preview.unit_m|100");
        expect(await hover(900)).toContain("gpx_preview.unit_m|120");

        await act(async () => { plot?.dispatchEvent(new PointerEvent("pointerleave")); });
        expect(container.querySelector(".gpx-profile-tooltip, .gpx-profile-crosshair")).toBeNull();
    });

    it("ignores the answer for a note it no longer shows", async () => {
        const answers: ((xml: string) => void)[] = [];
        serverGet.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
        await act(async () => mount({ noteId: "first" }));
        await act(async () => mount({ noteId: "second" }));
        expect(answers).toHaveLength(2);

        await act(async () => answers[1](GPX));
        await act(async () => answers[0](GPX.replace("Ridge loop", "Late answer")));
        expect(container.querySelector(".gpx-preview-name")?.textContent).toBe("Ridge loop");
    });

    it("lists the waypoints under a collapsed section, one row apiece", async () => {
        serverGet.mockResolvedValue(GPX.replace("<trk>", `
            <wpt lat="0" lon="0"><name>GATE16</name><desc>Gate 16</desc><ele>77.7</ele></wpt>
            <wpt lat="0" lon="0.01"><name>5066</name><desc>5066</desc></wpt>
        <trk>`));

        mount();
        await vi.waitFor(() => expect(container.querySelector(".gpx-waypoints")).not.toBeNull());

        expect(container.querySelector(".gpx-waypoints .collapsible-title")?.textContent)
            .toContain("gpx_preview.waypoints_with_count|2");

        const rows = [ ...container.querySelectorAll(".gpx-waypoint-list > li") ];
        expect(rows.map((row) => row.querySelector(".gpx-waypoint-name")?.textContent)).toEqual([ "GATE16", "5066" ]);
        // The desc shows only where it says more than the name; the elevation only where there is one.
        expect(rows[0].querySelector(".gpx-waypoint-description")?.textContent).toBe("Gate 16");
        expect(rows[0].querySelector(".gpx-waypoint-elevation")?.textContent).toBe("gpx_preview.unit_m|78");
        expect(rows[1].querySelector(".gpx-waypoint-description")).toBeNull();
        expect(rows[1].querySelector(".gpx-waypoint-elevation")).toBeNull();
    });

    it("decodes a binary response and paints the profile in the note's own colour", async () => {
        serverGet.mockResolvedValue(new TextEncoder().encode(GPX));

        mount({ color: "#ff7700" });
        await vi.waitFor(() => expect(container.querySelector(".gpx-preview")).not.toBeNull());

        const plot = container.querySelector<HTMLElement>(".gpx-profile-plot");
        expect(plot?.style.color).toBe("#ff7700");
    });

    it("hides the file's name when it just repeats the note's title", async () => {
        serverGet.mockResolvedValue(GPX);

        mount({ title: "Ridge loop" });
        await vi.waitFor(() => expect(container.querySelector(".gpx-preview")).not.toBeNull());
        expect(container.querySelector(".gpx-preview-name")).toBeNull();
    });

    it("falls back to the not-available notice for a file that is not readable GPX", async () => {
        serverGet.mockResolvedValue("not gpx <at all");

        mount();
        await vi.waitFor(() => expect(container.querySelector(".file-preview-not-available")).not.toBeNull());
        expect(container.querySelector(".gpx-preview")).toBeNull();
    });

    it("shows nothing until the blob has arrived", () => {
        mount({ blob: null as unknown as { blobId: string } });
        expect(container.innerHTML).toBe("");
        expect(serverGet).not.toHaveBeenCalled();
    });
});

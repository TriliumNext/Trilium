import type { Map as MapLibreGLMap } from "maplibre-gl";

import type { Bounds } from "./coordinates";
import type { GeoSearchResult } from "./geocoding";

/** One of the things a search turned up: a note of the map's own, or a place from the geocoder. */
export type SearchResult =
    /**
     * `center` is where a marker stands, absent for a GPX track, whose route is in the file rather
     * than on a label. `bounds` is the ground a drawn shape covers, which is framed rather than
     * flown to.
     */
    | { kind: "note"; noteId: string; center?: [number, number]; bounds?: Bounds }
    | { kind: "place"; place: GeoSearchResult };

/** The zoom level a place is shown at where the geocoder does not say how much ground it covers. */
const PLACE_ZOOM = 12;

/** The zoom level a note of a world map is shown at, closer in since it marks a spot rather than an area. */
export const NOTE_ZOOM = 15;

/**
 * How close an extent is framed at most. A house's extent is a few metres across, which on its own
 * would fill the screen with the roof.
 */
const FIT_MAX_ZOOM = 17;

/** The room kept around a framed extent, so its pin and name do not sit against the map's edge. */
const FIT_PADDING = 60;

/**
 * Points the map at one of a search's results.
 *
 * A place is framed on the ground it covers, where the geocoder says how much that is: one zoom
 * level suited to a city shows a street as the city around it. A drawn shape is framed the same way,
 * on the box its `#geoShape` label spells out. A marker stands on a spot and has no extent to frame,
 * and neither has a place the geocoder gave no bounding box for.
 *
 * A GPX track is left to the pane, which fits its whole route once the line is on the map (see
 * DetailPane) — a route's extent is in the file rather than on a label, and there is no one point to
 * fly to.
 *
 * A place asking for a zoom of its own is shown at it, which is how a point named by its
 * coordinates is shown as closely as it was meant rather than at the level a town is.
 *
 * @param noteZoom the zoom level a marker is shown at (see `MapSpace.noteZoom`).
 */
export function frameResult(map: MapLibreGLMap, result: SearchResult, noteZoom: number) {
    if (result.kind === "place" && result.place.bounds) {
        map.fitBounds(result.place.bounds, { padding: FIT_PADDING, maxZoom: FIT_MAX_ZOOM });
        return;
    }

    if (result.kind === "note") {
        if (result.bounds) {
            map.fitBounds(result.bounds, { padding: FIT_PADDING, maxZoom: FIT_MAX_ZOOM });
        } else if (result.center) {
            map.flyTo({ center: result.center, zoom: noteZoom });
        }
        return;
    }

    map.flyTo({
        center: [ result.place.lng, result.place.lat ],
        zoom: result.place.zoom ?? PLACE_ZOOM
    });
}

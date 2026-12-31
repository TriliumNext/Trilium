import Color, { type ColorInstance } from "color";

import { getHue, parseColor } from "./css_class_manager.js";

const WHITE = Color("#ffffff");
const BLACK = Color("#000000");
/** `--note-icon-custom-background-color` of `theme-next-light.css`, on the hue of the note. */
const NOTE_DISC = { saturation: 44.5, lightness: 43.1 };
/** `--note-icon-custom-color` of `theme-next-light.css`, on the hue of the note. */
const NOTE_GLYPH = { saturation: 91.3, lightness: 91 };
/** `--note-icon-background-color` and `--note-icon-color` of `theme-next-light.css`. */
const PLAIN_NOTE_ICON = { background: "#4F4F4F", color: "#FFFFFF" };

/** An icon as other programs show it: a glyph on a disc. */
export interface IconPicture {
    /** The classes of the glyph, such as `bx bx-alarm`. */
    iconClass: string;
    /** The color of the disc, as a CSS color. */
    color: string;
    /** Whether `color` is the color of a note, whose hue the disc and the glyph then take. */
    isNoteColor?: boolean;
    /** The width and the height, in pixels. */
    size: number;
}

/**
 * Draws an icon as a PNG in a `data:` URL, or returns `null` when no icon pack draws it. It never
 * waits for a frame, as a hidden window has none.
 */
export async function drawIconPicture({ iconClass, color, isNoteColor, size }: IconPicture) {
    const colors = getIconColors(color, isNoteColor === true);
    if (!colors) {
        return null;
    }

    const { renderIconImage } = await import("./icon_glyphs.js");
    return renderIconImage(iconClass, { size, scale: 1, ...colors });
}

/**
 * The colors of the disc and the glyph. A note's color gives the colors of a note's icon in the
 * light TriliumNext theme. Any other color is the disc, under a white or black glyph.
 */
function getIconColors(color: string, isNoteColor: boolean) {
    const disc = parseColor(color);
    if (!disc) {
        return null;
    }
    if (!isNoteColor) {
        return { background: disc.hex(), color: getGlyphColor(disc) };
    }

    const hue = getHue(disc);
    if (hue === undefined) {
        return PLAIN_NOTE_ICON;
    }
    return {
        background: Color.hsl(hue, NOTE_DISC.saturation, NOTE_DISC.lightness).hex(),
        color: Color.hsl(hue, NOTE_GLYPH.saturation, NOTE_GLYPH.lightness).hex()
    };
}

/** White or black, whichever contrasts more with the disc. */
function getGlyphColor(disc: ColorInstance) {
    return disc.contrast(WHITE) >= disc.contrast(BLACK) ? WHITE.hex() : BLACK.hex();
}

/** Whether a computed color, `rgb(r, g, b)` or `color(srgb r g b)`, is nearer to black than to white. */
export function isDarkColor(color: string) {
    const channels = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
    if (channels.length < 3) return false;
    const range = color.startsWith("rgb") ? 255 : 1;
    return (0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]) / range < 0.5;
}

import { measureTextLines } from "../../../services/text_lines";
import { isHtmlEmpty } from "../../../services/utils";
import { type Bounds, getTextBoxBounds, type InkTextBox } from "./ink_document";
import type { TextBoxLayout } from "./ink_surface";

/** A run of the text of a text box, as a canvas draws it: in one font, on one line. */
export interface TextRun {
    text: string;
    /** The left edge and the vertical middle of the text, in world units. */
    x: number;
    y: number;
    /** The CSS `font` of the text, its size in world units. */
    font: string;
    /** The color, or `undefined` for text in the text color of the theme. */
    color?: string;
}

/**
 * The text of a text box where the browser laid it out, upright, the rectangle around the box as
 * it is turned, and the turn: `rotation` radians around `x, y`, its top left corner.
 */
export interface MeasuredTextBox {
    bounds: Bounds;
    runs: TextRun[];
    x: number;
    y: number;
    rotation?: number;
}

/** What `TextBoxMeasurer` keeps of a box: its height and its runs, from its top left corner. */
interface Measurement {
    signature: string;
    height: number;
    runs: TextRun[];
}

/**
 * Reads the text of the text boxes of a note from the elements that `TextBoxLayer` shows them
 * in, for the thumbnail of the note to draw. A box is read again only once its text, its width or
 * its font size has changed, as wrapped text is measured one character at a time.
 */
export default class TextBoxMeasurer {

    private measurements = new Map<string, Measurement>();

    /** @param getLayer returns the element whose children are the boxes, each with its `data-box-id`. */
    constructor(private getLayer: () => HTMLElement | null) {}

    /**
     * Returns the text of each of `boxes` that has some. A box whose element is missing or not
     * laid out, as in a hidden tab, is left out.
     */
    measure(boxes: InkTextBox[]): MeasuredTextBox[] {
        const elements = this.getElements();

        const measured: MeasuredTextBox[] = [];
        for (const box of boxes) {
            if (isHtmlEmpty(box.html)) continue;
            const signature = `${box.width}|${box.fontSize}|${box.html}`;
            let measurement = this.measurements.get(box.id);
            if (measurement?.signature !== signature) {
                const element = elements.get(box.id);
                measurement = element && readTextBox(element, signature);
                if (!measurement) continue;
                this.measurements.set(box.id, measurement);
            }
            measured.push({
                bounds: getTextBoxBounds(box, measurement.height),
                runs: measurement.runs.map((run) => ({ ...run, x: box.x + run.x, y: box.y + run.y })),
                x: box.x,
                y: box.y,
                ...(box.rotation && { rotation: box.rotation })
            });
        }

        for (const id of [ ...this.measurements.keys() ]) {
            if (!boxes.some((box) => box.id === id)) this.measurements.delete(id);
        }
        return measured;
    }

    /**
     * Returns the height of `box` and the font size of its text, in world units, or `undefined`
     * for a box without an element.
     */
    getLayout(box: InkTextBox): TextBoxLayout | undefined {
        const element = this.getElements().get(box.id);
        if (!element) return undefined;
        const text = element.querySelector(".ck-content") ?? element;
        const fontSize = parseFloat(getComputedStyle(text).fontSize);
        return { height: element.offsetHeight, fontSize: Number.isFinite(fontSize) ? fontSize : undefined };
    }

    /** The element of each box of the layer, by the ID of the box. */
    private getElements() {
        const elements = new Map<string, HTMLElement>();
        for (const element of this.getLayer()?.children ?? []) {
            const id = element instanceof HTMLElement ? element.dataset.boxId : undefined;
            if (id !== undefined) elements.set(id, element as HTMLElement);
        }
        return elements;
    }
}

/** Draws the text of `box` on `ctx`, which is in world units, with `autoColor` as the text color of the theme. */
export function drawTextBox(ctx: CanvasRenderingContext2D, box: MeasuredTextBox, autoColor: string) {
    if (box.rotation) {
        ctx.save();
        ctx.translate(box.x, box.y);
        ctx.rotate(box.rotation);
        ctx.translate(-box.x, -box.y);
    }
    ctx.textBaseline = "middle";
    for (const run of box.runs) {
        ctx.font = run.font;
        ctx.fillStyle = run.color ?? autoColor;
        ctx.fillText(run.text, run.x, run.y);
    }
    if (box.rotation) ctx.restore();
}

function readTextBox(element: HTMLElement, signature: string): Measurement | undefined {
    // The lines are measured on the screen, so a turned box is measured upright.
    const { transform } = element.style;
    element.style.transform = "";
    const lines = measureTextLines(element, true);
    element.style.transform = transform;
    if (!lines) return undefined;

    const autoColor = getComputedStyle(element).color;
    const styles = new Map<Element, Pick<TextRun, "font" | "color">>();
    const runs = lines.map(({ text, x, centerY, source }) => {
        let style = styles.get(source);
        if (!style) {
            const { fontStyle, fontWeight, fontSize, fontFamily, color } = getComputedStyle(source);
            style = {
                font: `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`,
                ...(color !== autoColor && { color })
            };
            styles.set(source, style);
        }
        return { text, x, y: centerY, ...style };
    });
    return { signature, height: element.offsetHeight, runs };
}

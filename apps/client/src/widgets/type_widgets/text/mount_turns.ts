/** An embed whose placeholder shows until its content mounts. */
interface WaitingEmbed {
    placeholder: HTMLElement;
    container: HTMLElement;
    mount: () => Promise<void>;
    resolve: () => void;
    reject: (error: unknown) => void;
}

/** How long a turn goes on with further embeds, in milliseconds. The frame needs the rest. */
const TURN_DURATION = 2;
/** The height up to which CodeMirror draws a whole text as it is created, in pixels. */
const FIRST_DRAWN_HEIGHT = 500;

const waiting = new Set<WaitingEmbed>();
let isRunning = false;

/**
 * Replaces `placeholder` with `container` once `mount` has filled it, in one of the turns that
 * follow each frame. Embeds that load together, such as the code blocks of a note, then leave the
 * page responsive. Those nearest to the window go first. The promise resolves once the content
 * shows, or without a mount if the embed has left the page.
 */
export function mountInTurn(
    placeholder: HTMLElement, container: HTMLElement, mount: () => Promise<void>
) {
    return new Promise<void>((resolve, reject) => {
        waiting.add({ placeholder, container, mount, resolve, reject });
        if (!isRunning) void runTurns();
    });
}

/**
 * Mounts the content that waits for its turn in `embeds` now, for a caller that needs all of it,
 * such as a search. The promise resolves once the effects of the content have run. `null` when
 * none waits.
 */
export function mountWaitingEmbeds(embeds: readonly HTMLElement[]) {
    const due = [ ...waiting ].filter(
        ({ placeholder }) => embeds.some((embed) => embed.contains(placeholder)));
    return due.length ? mountEmbeds(due, () => true).then(waitForFrame) : null;
}

async function runTurns() {
    isRunning = true;
    while (waiting.size) {
        await waitForFrame();
        const end = performance.now() + TURN_DURATION;
        await mountEmbeds(sortByDistance([ ...waiting ]), () => performance.now() < end);
    }
    isRunning = false;
}

/** Mounts those of `embeds` that still wait, in order: one, and further ones while `hasTime()`. */
async function mountEmbeds(embeds: WaitingEmbed[], hasTime: () => boolean) {
    const mounted: WaitingEmbed[] = [];
    for (const embed of embeds) {
        if (mounted.length && !hasTime()) break;
        if (!waiting.delete(embed)) continue;

        const { placeholder, container, mount, resolve, reject } = embed;
        if (!placeholder.isConnected) {
            resolve();
            continue;
        }
        try {
            // An editor is faster to create outside the page. A tall one has to be in it, as
            // CodeMirror looks for the elements that scroll it when it is created. Its height is
            // wrong until CodeMirror measures the text at the start of the next frame.
            const { height } = getComputedStyle(placeholder);
            if (parseFloat(height) > FIRST_DRAWN_HEIGHT) {
                container.style.minHeight = height;
                placeholder.replaceWith(container);
            }
            await mount();
            mounted.push(embed);
        } catch (error) {
            reject(error);
        }
    }

    for (const { placeholder, container, resolve } of mounted) {
        placeholder.replaceWith(container);
        resolve();
    }
    requestAnimationFrame(() => {
        for (const { container } of mounted) {
            container.style.minHeight = "";
        }
    });
}

/**
 * Resolves in a task after the next frame. CodeMirror measures its text at the start of the frame
 * after its creation, so an editor created in a frame would paint once without measures.
 */
function waitForFrame() {
    return new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
}

/** Sorts `embeds` by the distance of their placeholders from the window, hidden ones last. */
function sortByDistance(embeds: WaitingEmbed[]) {
    const distances = new Map(embeds.map((embed) => [ embed, getDistance(embed.placeholder) ]));
    return embeds.sort((a, b) => (distances.get(a) ?? 0) - (distances.get(b) ?? 0));
}

function getDistance(element: HTMLElement) {
    if (!element.checkVisibility()) return Infinity;

    const { top, bottom } = element.getBoundingClientRect();
    return Math.max(0, top - window.innerHeight, -bottom);
}

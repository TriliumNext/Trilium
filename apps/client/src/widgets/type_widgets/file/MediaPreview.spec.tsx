import { Tooltip } from "bootstrap";
import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The audio player's extras reach for the network and the Web Audio API, neither of which exists here —
// and neither is what these tests are about (they're covered by audio_waveform.spec / audio_visualizer.spec).
// Hoisted: Audio.tsx imports the visualizer statically, so the factory runs before this module's body.
const { audioVisualizer } = vi.hoisted(() => ({ audioVisualizer: vi.fn((_props: { compact?: boolean }) => null) }));
vi.mock("./audio_waveform", () => ({ loadWaveform: vi.fn(async () => null) }));
vi.mock("./AudioVisualizer", () => ({ AudioVisualizer: audioVisualizer }));
vi.mock("../../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    t: (key: string) => key
}));
// The real i18n is not initialized under test, so the stub renders the values and components.
vi.mock("react-i18next", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    Trans: ({ i18nKey, values, components }: {
        i18nKey: string; values: object; components: Record<string, VNode>;
    }) => <span data-i18n-key={i18nKey}>{JSON.stringify(values)}{Object.values(components)}</span>
}));

import type NoteContext from "../../../components/note_context";
import type FAttachment from "../../../entities/fattachment";
import type FNote from "../../../entities/fnote";
import server from "../../../services/server";
import { getExternalMediaSource } from "./media_source";
import MediaPreview from "./MediaPreview";

const videoNote = { noteId: "vid1", title: "Holiday", mime: "video/mp4", blobId: "blobV" } as FNote;
const audioNote = { noteId: "snd1", title: "Podcast", mime: "audio/mpeg", blobId: "blobA" } as FNote;
const audioAttachment = { attachmentId: "att1", title: "Recording", mime: "audio/mpeg", utcDateModified: "att1mod" } as FAttachment;

describe("MediaPreview", () => {
    let container: HTMLElement;
    let play: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        // happy-dom doesn't implement playback; the player calls play() when a preview is activated.
        play = vi.fn(async () => {});
        HTMLMediaElement.prototype.play = play as unknown as HTMLMediaElement["play"];
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        vi.restoreAllMocks();
    });

    const mediaElement = () => container.querySelector("video, audio") as HTMLMediaElement | null;
    const proxyPlayButton = () => container.querySelector(".media-proxy .media-proxy-play") as HTMLElement | null;

    describe("preview (lazy)", () => {
        it("shows the placeholder and creates no media element, so nothing is streamed", async () => {
            await act(async () => render(<MediaPreview entity={videoNote} environment="preview" />, container));

            expect(container.querySelector(".media-proxy")).not.toBeNull();
            expect(proxyPlayButton()).not.toBeNull();
            // The whole point: no <video>/<audio> exists, so the server is never asked for the media.
            expect(mediaElement()).toBeNull();
            expect(play).not.toHaveBeenCalled();
        });

        it("mounts the player on the media itself, and starts playing, once the user presses play", async () => {
            await act(async () => render(<MediaPreview entity={videoNote} environment="preview" />, container));
            await act(async () => proxyPlayButton()?.click());

            expect(container.querySelector(".media-proxy")).toBeNull();
            const media = mediaElement();
            expect(media?.tagName).toBe("VIDEO");
            expect(media?.getAttribute("src")).toBe("api/notes/vid1/open-partial?v=blobV");

            // The media is only just being fetched, so playback waits for it to become playable.
            expect(play).not.toHaveBeenCalled();
            await act(async () => { media?.dispatchEvent(new Event("canplay")); });
            expect(play).toHaveBeenCalled();
        });

        it("plays an attachment through the same placeholder", async () => {
            await act(async () => render(<MediaPreview entity={audioAttachment} environment="preview" />, container));
            expect(mediaElement()).toBeNull();

            await act(async () => proxyPlayButton()?.click());

            const media = mediaElement();
            expect(media?.tagName).toBe("AUDIO");
            expect(media?.getAttribute("src")).toBe("api/attachments/att1/open-partial?v=att1mod");
        });
    });

    describe("eager environments", () => {
        it("mounts an embedded player straight away, without auto-playing it", async () => {
            await act(async () => render(<MediaPreview entity={videoNote} environment="embedded" />, container));

            expect(container.querySelector(".media-proxy")).toBeNull();
            const media = mediaElement();
            expect(media?.getAttribute("src")).toBe("api/notes/vid1/open-partial?v=blobV");
            // Embedded is "ready to play", not "playing".
            expect(media?.getAttribute("preload")).toBe("metadata");
            expect(play).not.toHaveBeenCalled();
        });

        it("mounts the standalone player, which may buffer ahead in full", async () => {
            await act(async () => render(<MediaPreview entity={audioNote} environment="standalone" />, container));

            const media = mediaElement();
            expect(media?.tagName).toBe("AUDIO");
            expect(media?.getAttribute("preload")).toBe("auto");
            expect(play).not.toHaveBeenCalled();
        });
    });

    it("picks the player from the mime type and tags the wrapper with its environment", async () => {
        await act(async () => render(<MediaPreview entity={videoNote} environment="embedded" />, container));
        expect(container.querySelector(".video-preview-wrapper.media-env-embedded")).not.toBeNull();

        await act(async () => render(<MediaPreview entity={audioNote} environment="standalone" />, container));
        expect(container.querySelector(".audio-preview-wrapper.media-env-standalone")).not.toBeNull();
    });

    it("hides the folder play mode outside the note detail, where there is no folder to set it on", async () => {
        await act(async () => render(<MediaPreview entity={videoNote} environment="embedded" />, container));
        expect(container.querySelector(".play-mode-dropdown")).toBeNull();
    });

    describe("attachment siblings", () => {
        // Audio, video, PDFs and archives all carry the "file" role, so only the mime tells them apart.
        const attachments = [
            { attachmentId: "att1", role: "file", title: "Recording", mime: "audio/mpeg" },
            { attachmentId: "att2", role: "file", title: "Manual", mime: "application/pdf" },
            { attachmentId: "att3", role: "file", title: "Interview", mime: "audio/ogg" }
        ];
        const viewScope = { viewMode: "attachments" as const, attachmentId: "att1" };
        const ownerNote = { noteId: "own1", attachments, getAttachments: async () => attachments } as unknown as FNote;

        const renderAttachmentPlayer = async (setNote: ReturnType<typeof vi.fn>) => {
            const noteContext = { noteId: "own1", notePath: "root/own1", viewScope, isActive: () => true, setNote } as unknown as NoteContext;
            await act(async () => render(
                <MediaPreview entity={audioAttachment} environment="standalone" noteContext={noteContext} ownerNote={ownerNote} viewScope={viewScope} />,
                container));
            // Siblings are loaded asynchronously, so the buttons only appear on the following render.
            await act(async () => {});
        };

        it("moves to the owner note's other playable attachments, skipping what it can't play", async () => {
            const setNote = vi.fn();
            await renderAttachmentPlayer(setNote);

            const next = container.querySelector(".bx-skip-next");
            expect(next).not.toBeNull();
            expect(container.querySelector(".bx-skip-previous")).not.toBeNull();

            await act(async () => (next as HTMLElement).click());
            // att2 is the PDF sitting between them, and is passed over.
            expect(setNote).toHaveBeenCalledWith("root/own1", { viewScope: { ...viewScope, attachmentId: "att3" } });
        });

        it("has nothing to move between when the owner has a single playable attachment", async () => {
            const setNote = vi.fn();
            const lonelyOwner = { noteId: "own1", attachments: attachments.slice(0, 2), getAttachments: async () => attachments.slice(0, 2) } as unknown as FNote;
            const noteContext = { noteId: "own1", notePath: "root/own1", viewScope, isActive: () => true, setNote } as unknown as NoteContext;
            await act(async () => render(
                <MediaPreview entity={audioAttachment} environment="standalone" noteContext={noteContext} ownerNote={lonelyOwner} viewScope={viewScope} />,
                container));
            await act(async () => {});

            expect(container.querySelector(".bx-skip-next")).toBeNull();
            expect(container.querySelector(".bx-skip-previous")).toBeNull();
        });
    });

    describe("compact audio chrome", () => {
        /** The compact chrome is worn everywhere but a standalone player — an activated preview and an embed alike. */
        const renderCompactAudio = async (environment: "preview" | "embedded") => {
            await act(async () => render(<MediaPreview entity={audioNote} environment={environment} />, container));
            if (environment === "preview") {
                await act(async () => proxyPlayButton()?.click());
            }
        };

        it.each([ "preview", "embedded" ] as const)("lays %s out as a single play / seek / volume row", async (environment) => {
            await renderCompactAudio(environment);

            expect(container.querySelector(".audio-preview-wrapper.media-compact")).not.toBeNull();
            const row = container.querySelector(".media-compact-row");
            expect(row).not.toBeNull();
            expect(row?.querySelector(".play-button")).not.toBeNull();
            expect(row?.querySelector(".waveform-seekbar")).not.toBeNull();
            expect(row?.querySelector(".media-volume-row")).not.toBeNull();

            // Everything a small host has no room for is gone, along with the full player's stacked rows.
            expect(container.querySelector(".speed-dropdown")).toBeNull();
            expect(container.querySelector(".media-buttons-row")).toBeNull();
        });

        it.each([ "preview", "embedded" ] as const)("gives %s's whole band to a half-scale visualizer, dropping the music icon", async (environment) => {
            await renderCompactAudio(environment);

            expect(container.querySelector(".audio-preview-icon")).toBeNull();
            expect(audioVisualizer).toHaveBeenCalledWith(
                expect.objectContaining({ compact: true }), expect.anything());
        });

        it("leaves a standalone player with the full controls and the icon", async () => {
            await act(async () => render(<MediaPreview entity={audioNote} environment="standalone" />, container));

            expect(container.querySelector(".media-compact")).toBeNull();
            expect(container.querySelector(".media-compact-row")).toBeNull();
            expect(container.querySelector(".media-buttons-row")).not.toBeNull();
            expect(container.querySelector(".speed-dropdown")).not.toBeNull();
            expect(container.querySelector(".audio-preview-icon")).not.toBeNull();
            expect(audioVisualizer).toHaveBeenCalledWith(
                expect.objectContaining({ compact: false }), expect.anything());
        });
    });

    describe("compact video chrome", () => {
        const renderCompactVideo = async (environment: "preview" | "embedded") => {
            await act(async () => render(<MediaPreview entity={videoNote} environment={environment} />, container));
            if (environment === "preview") {
                await act(async () => proxyPlayButton()?.click());
            }
        };

        it.each([ "preview", "embedded" ] as const)("collapses %s's overlay to a single play / seek / volume row", async (environment) => {
            await renderCompactVideo(environment);

            const row = container.querySelector(".video-preview-wrapper.media-compact .media-compact-row");
            expect(row).not.toBeNull();
            expect(row?.querySelector(".play-button")).not.toBeNull();
            expect(row?.querySelector(".media-seekbar-row")).not.toBeNull();
            expect(row?.querySelector(".media-volume-row")).not.toBeNull();

            // Speed, rotate and the ±10s skips are gone, along with the full player's stacked rows.
            expect(container.querySelector(".speed-dropdown")).toBeNull();
            expect(container.querySelector(".bx-rotate-right")).toBeNull();
            expect(container.querySelector(".bx-rewind")).toBeNull();
            expect(container.querySelector(".bx-fast-forward")).toBeNull();
            expect(container.querySelector(".media-buttons-row")).toBeNull();
        });

        it("offers fullscreen from an embed, but not from a preview tile", async () => {
            await renderCompactVideo("embedded");
            expect(container.querySelector(".bx-fullscreen")).not.toBeNull();

            await renderCompactVideo("preview");
            expect(container.querySelector(".bx-fullscreen")).toBeNull();
        });

        it("leaves a standalone player with the full overlay", async () => {
            await act(async () => render(<MediaPreview entity={videoNote} environment="standalone" />, container));

            expect(container.querySelector(".media-compact-row")).toBeNull();
            expect(container.querySelector(".media-buttons-row")).not.toBeNull();
            expect(container.querySelector(".speed-dropdown")).not.toBeNull();
            expect(container.querySelector(".bx-rotate-right")).not.toBeNull();
            expect(container.querySelector(".bx-fullscreen")).not.toBeNull();
        });
    });

    describe("file actions", () => {
        const fileActions = () => ({
            download: container.querySelector(".media-compact-row .bx-download"),
            open: container.querySelector(".media-compact-row .bx-link-external")
        });

        it.each([ "audio", "video" ] as const)("puts Download / Open at the end of an embedded %s player's controls", async (kind) => {
            const entity = kind === "audio" ? audioNote : videoNote;
            await act(async () => render(<MediaPreview entity={entity} environment="embedded" />, container));

            const { download, open } = fileActions();
            expect(download).not.toBeNull();
            expect(open).not.toBeNull();
            // They come last, after the playback controls.
            expect(download?.previousElementSibling).not.toBeNull();
        });

        it("leaves them out of a preview, which keeps the renderer's footer below the player instead", async () => {
            await act(async () => render(<MediaPreview entity={audioNote} environment="preview" />, container));
            await act(async () => proxyPlayButton()?.click());

            const { download, open } = fileActions();
            expect(download).toBeNull();
            expect(open).toBeNull();
        });
    });

    describe("media on another site", () => {
        const fileUrl = "https://example.com/clip.mp4";
        const poster = "api/attachments/a1/image/clip.jpg";

        it("shows a video behind its thumbnail, loading nothing, then plays it on a click", async () => {
            const source = getExternalMediaSource({ url: fileUrl, image: poster }, "video");
            await act(async () => render(<MediaPreview source={source} environment="embedded" />, container));

            expect(mediaElement()).toBeNull();
            expect(container.querySelector(".media-proxy.has-poster > img.media-proxy-poster")
                ?.getAttribute("src")).toBe(poster);
            const button = proxyPlayButton();
            expect(button).not.toBeNull();
            act(() => {
                if (button) Tooltip.getInstance(button)?.show();
            });
            // The title of a file on another site is the name in its URL.
            expect(document.querySelector(".tooltip-inner")?.textContent).toBe("link_embed.play_video");
            await act(async () => proxyPlayButton()?.click());

            const media = mediaElement();
            expect([ media?.tagName, media?.getAttribute("src"), media?.getAttribute("poster") ])
                .toEqual([ "VIDEO", fileUrl, poster ]);
            // The removed placeholder left the focus to the page, which would blur an editor.
            expect(document.activeElement).toBe(container.querySelector(".video-preview-wrapper"));
            await act(async () => { media?.dispatchEvent(new Event("canplay")); });
            expect(play).toHaveBeenCalled();
            expect(container.querySelector(".bx-download, .bx-link-external")).toBeNull();
        });

        it("names the audio on the button of a preview, as it has no title of its own", async () => {
            const source = getExternalMediaSource({ url: "https://example.com/a.mp3" }, "audio");
            await act(async () => render(
                <MediaPreview source={source} environment="preview" />, container));
            const button = proxyPlayButton();
            expect(button).not.toBeNull();
            act(() => {
                if (button) Tooltip.getInstance(button)?.show();
            });
            expect(document.querySelector(".tooltip-inner")?.textContent)
                .toBe("link_embed.play_audio");
            act(() => {
                if (button) Tooltip.getInstance(button)?.hide();
            });
        });

        it("mounts an audio player with no address until play is pressed", async () => {
            const { loadWaveform } = await import("./audio_waveform");
            const url = "https://example.com/a.mp3";
            const source = getExternalMediaSource({ url }, "audio");
            await act(async () => render(<MediaPreview source={source} environment="embedded" />, container));

            const media = mediaElement();
            expect([ media?.tagName, media?.hasAttribute("src") ]).toEqual([ "AUDIO", false ]);
            expect(container.querySelector(".audio-preview-visualization-wrapper")).toBeNull();
            expect(audioVisualizer).not.toHaveBeenCalled();
            expect(loadWaveform).not.toHaveBeenCalled();
            expect(container.querySelector(".bx-download, .bx-link-external")).toBeNull();
            expect(play).not.toHaveBeenCalled();

            let srcAtPlay: string | null = null;
            play.mockImplementationOnce(async function (this: HTMLMediaElement) {
                srcAtPlay = this.getAttribute("src");
            });
            const playButton =
                container.querySelector<HTMLElement>(".media-compact-row .play-button");
            expect(playButton).not.toBeNull();
            await act(async () => playButton?.click());

            // The address is set in the click itself, which the browser requires for `play()`.
            expect(srcAtPlay).toBe(url);
            expect(play).toHaveBeenCalledOnce();
        });

        it("says that the media cannot be played, with the HTTP error of its host", async () => {
            const post = vi.spyOn(server, "postWithSilentErrors")
                .mockImplementationOnce(async () => ({ status: 404 }))
                .mockImplementationOnce(async () => ({ status: 200 }));
            const status = () => container.querySelector(".media-playback-status");
            const video = getExternalMediaSource({ url: fileUrl }, "video");
            await act(async () => render(
                <MediaPreview source={video} environment="embedded" />, container));
            await act(async () => proxyPlayButton()?.click());
            await act(async () => { mediaElement()?.dispatchEvent(new Event("error")); });

            expect(container.textContent).toContain("media.external-unavailable");
            expect(post).toHaveBeenCalledExactlyOnceWith("link-embed/status", { url: fileUrl });
            await vi.waitFor(() => expect(status()).not.toBeNull());
            expect(status()?.querySelector("[data-i18n-key='media.http-error']")?.textContent)
                .toBe(`{"status":404,"name":"media.http-status-names.404"}`);
            expect(status()?.querySelector("strong")).not.toBeNull();

            render(null, container);
            const audio = getExternalMediaSource({ url: "https://example.com/a.mp3" }, "audio");
            await act(async () => render(
                <MediaPreview source={audio} environment="embedded" />, container));
            await act(async () => { mediaElement()?.dispatchEvent(new Event("error")); });
            // Lets the answer arrive and render, as the 404 above did.
            await act(() => new Promise((resolve) => setTimeout(resolve)));
            expect(container.textContent).toContain("media.external-unavailable");
            expect(post).toHaveBeenCalledTimes(2);
            expect(status()).toBeNull();

            render(null, container);
            await act(async () => render(
                <MediaPreview entity={videoNote} environment="embedded" />, container));
            await act(async () => { mediaElement()?.dispatchEvent(new Event("error")); });
            expect(container.textContent).toContain("media.unsupported-format");
            expect(post).toHaveBeenCalledTimes(2);
        });
    });

    it("keeps a preview's clicks to itself, so pressing play in a collection card doesn't open the note", async () => {
        // Both the placeholder and the player it becomes opt out of link navigation (see services/link.ts).
        await act(async () => render(<MediaPreview entity={videoNote} environment="preview" />, container));
        expect(container.querySelector(".media-proxy.no-link-navigation")).not.toBeNull();

        await act(async () => proxyPlayButton()?.click());
        expect(container.querySelector(".video-preview-wrapper.no-link-navigation")).not.toBeNull();

        // An embedded player isn't inside a link, and must not suppress navigation.
        await act(async () => render(<MediaPreview entity={videoNote} environment="embedded" />, container));
        expect(container.querySelector(".no-link-navigation")).toBeNull();
    });
});

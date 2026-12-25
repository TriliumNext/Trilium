import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import type { Browser, Page } from "playwright";
import { createServer } from "vite";

import { findOnPath, waitForAssets } from "../shared/browser.ts";
import { type Builder, outDir, repoRoot } from "../shared/build.ts";

/** Wide enough for the hero's desktop snapshot to reach its full 680px height. */
const VIEWPORT = { width: 2200, height: 1100 };

/** Makes the picture about 2000px wide, twice the width the README shows it at. */
const SCALE = 1.5;

/** Room around the hero for the shadows of the desktop window and the phone. */
const SHADOW_MARGIN = 72;

/** Hides the hero's gradient and the page's background, leaving only the two devices. */
const TRANSPARENT_CSS = `
    html, body, section.hero-section { background: transparent !important; }
    section.hero-section::before, section.hero-section::after { display: none !important; }
`;

const OUTPUTS = {
    light: path.join(repoRoot, "docs", "app.png"),
    dark: path.join(repoRoot, "docs", "app-dark.png")
};

export const README_TARGETS: Record<string, Builder> = {
    "readme": buildReadme
};

/**
 * Captures the hero of the website's home page, the desktop window and the phone around the
 * snapshots of `apps/website/public`, on a transparent background, in light and dark, as the
 * README's `docs/app.png` and `docs/app-dark.png`. The website runs on a Vite dev server of its
 * own, so the picture follows the hero's layout without a copy of its CSS. `pngquant`, when on the
 * PATH, compresses the PNGs.
 */
async function buildReadme(browser: Browser) {
    const readmeDir = path.join(outDir, "readme");
    fs.mkdirSync(readmeDir, { recursive: true });
    const websiteDir = path.join(repoRoot, "apps", "website");
    const server = await createServer({
        root: websiteDir,
        configFile: path.join(websiteDir, "vite.config.ts"),
        server: { host: "127.0.0.1", port: 0 },
        logLevel: "warn"
    });
    await server.listen();
    try {
        const baseUrl = server.resolvedUrls?.local[0];
        if (!baseUrl) throw new Error("The website's dev server reports no URL.");
        const pngquant = process.env.PNGQUANT ?? findOnPath("pngquant");
        for (const [ colorScheme, output ] of Object.entries(OUTPUTS)) {
            const page = await browser.newPage({
                viewport: VIEWPORT,
                deviceScaleFactor: SCALE,
                colorScheme: colorScheme as "light" | "dark",
                reducedMotion: "reduce"
            });
            const capture = path.join(readmeDir, `app-${colorScheme}.png`);
            await captureHero(page, baseUrl, capture);
            await page.close();
            if (pngquant) {
                execFileSync(pngquant, [ "--quality", "80-95", "--speed", "1", "--force",
                    "--output", output, capture ]);
            } else {
                fs.copyFileSync(capture, output);
            }
            const size = Math.round(fs.statSync(output).size / 1024);
            console.log(`  ${path.relative(repoRoot, output)}: ${size} KB`);
        }
        if (!pngquant) console.log("  pngquant is not on the PATH; the PNGs are uncompressed.");
    } finally {
        await server.close();
    }
}

async function captureHero(page: Page, baseUrl: string, output: string) {
    await page.goto(baseUrl);
    await page.waitForSelector(".hero-section .screenshot.desktop.scaled iframe");
    await page.waitForSelector(".hero-section .hero-phone .screenshot.scaled iframe");
    await page.waitForLoadState("networkidle");
    // Only the snapshots: the home page's own lazy images never decode while off screen.
    for (const frame of page.frames().filter((frame) => frame !== page.mainFrame())) {
        await waitForAssets(frame);
    }
    await page.addStyleTag({ content: TRANSPARENT_CSS });
    // The iframes fade in over 0.3s once scaled.
    await page.waitForTimeout(1000);

    const box = await page.locator(".hero-section .screenshot-container").boundingBox();
    if (!box) throw new Error("The website's hero is not shown.");
    await page.screenshot({
        path: output,
        omitBackground: true,
        clip: {
            x: box.x - SHADOW_MARGIN,
            y: box.y - SHADOW_MARGIN,
            width: box.width + 2 * SHADOW_MARGIN,
            height: box.height + 2 * SHADOW_MARGIN
        }
    });
}

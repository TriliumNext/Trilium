import { ColorKit } from "@univerjs/core";
import { defaultTheme, type FUniver, type Theme } from "@univerjs/presets";
import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";

import { useColorScheme } from "../../react/hooks/options";

/**
 * Gives Univer Trilium's colors in dark mode, and Univer's own theme in light mode, whose white and
 * grays already match.
 */
export default function useTriliumTheme(apiRef: RefObject<FUniver | undefined>, containerRef: RefObject<HTMLElement | null>) {
    const colorScheme = useColorScheme();

    useEffect(() => {
        const univerAPI = apiRef.current;
        const container = containerRef.current;
        if (!univerAPI || !container) return;

        univerAPI.setTheme(colorScheme === "dark" ? buildDarkTheme(readTriliumColors(container)) : defaultTheme);
    }, [ colorScheme, apiRef, containerRef ]);
}

export interface TriliumColors {
    background: string;
    text: string;
    border: string;
    accent: string;
}

/**
 * Builds the Univer theme for dark mode from Trilium's own colors.
 *
 * Univer's dark chrome draws surfaces with the dark end of the gray scale (`gray.700` to
 * `gray.900`) and text with the light end (`gray.0` to `gray.300`), while its canvas draws the
 * light end and inverts it, which maps a neutral gray `g` to `1 - g`. A neutral scale whose dark
 * end is Trilium's background therefore matches the note around it in both places.
 */
export function buildDarkTheme({ background, text, border, accent }: TriliumColors): Theme {
    const toward = (from: string, to: string, amount: number) => ColorKit.mix(from, to, amount).toHexString();
    const black = "#000000";
    const white = "#ffffff";
    const { h: hue } = new ColorKit(accent).toHsl();
    const vivid = (lightness: number) => new ColorKit(`hsl(${hue}, 60%, ${lightness}%)`).toHexString();

    return {
        ...defaultTheme,
        primary: {
            50: toward(accent, white, 0.7),
            100: toward(accent, white, 0.5),
            200: toward(accent, white, 0.3),
            300: toward(accent, white, 0.15),
            400: accent,
            500: vivid(56),
            600: vivid(48),
            700: vivid(40),
            800: toward(background, accent, 0.35),
            900: toward(background, accent, 0.2)
        },
        gray: {
            0: toward(text, white, 0.5),
            50: toward(text, white, 0.25),
            100: toward(text, white, 0.1),
            200: text,
            300: toward(background, text, 0.75),
            400: toward(background, text, 0.5),
            500: toward(background, text, 0.32),
            600: border,
            700: toward(background, text, 0.08),
            800: background,
            900: toward(background, black, 0.15),
            1000: toward(background, black, 0.5)
        }
    };
}

/** Reads Trilium's current colors, resolving whatever CSS color syntax the theme uses. */
export function readTriliumColors(container: HTMLElement): TriliumColors {
    const probe = document.createElement("span");
    container.appendChild(probe);
    const resolve = (variable: string) => {
        probe.style.color = `var(${variable})`;
        return new ColorKit(getComputedStyle(probe).color).setAlpha(1).toHexString();
    };
    try {
        return {
            background: resolve("--main-background-color"),
            text: resolve("--main-text-color"),
            border: resolve("--main-border-color"),
            accent: resolve("--link-color")
        };
    } finally {
        probe.remove();
    }
}

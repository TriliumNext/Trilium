import "./CodeAppearanceCard.css";

import CodeMirror, { ColorThemes, getThemeById, type ThemeVariant } from "@triliumnext/codemirror";
import clsx from "clsx";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef } from "preact/hooks";

import { t } from "../../../../services/i18n";
import { Card, CardSection, OptionCardSection } from "../../../react/Card";
import FormSelect from "../../../react/FormSelect";
import {
    useColorScheme, useTriliumOption, useTriliumOptionBool
} from "../../../react/hooks/options";
import {
    CODE_BLOCK_OPTIONS, CODE_THEME_DEFAULT_PREFIX as DEFAULT_PREFIX, type CodeOptions,
    getCodeEditorPhrases
} from "../../constants";
import codeBlockSample from "../samples/code_block.txt?raw";
import codeNoteSample from "../samples/code_note.txt?raw";
import ThemeModeSelector from "./ThemeModeSelector";

interface CodeAppearanceCardProps extends CodeSampleSettings {
    heading: string;
    /** The options of code notes or of code blocks, whose themes the card sets. */
    codeOptions: CodeOptions;
    /** More settings, between the themes and the sample. */
    children?: ComponentChildren;
}

/** The color themes of code notes or of code blocks, with a live editor that shows a sample. */
export default function CodeAppearanceCard({
    heading, codeOptions, children, ...sampleSettings
}: CodeAppearanceCardProps) {
    const [ theme, setTheme ] = useTriliumOption(codeOptions.theme);
    const [ matchesApp, setMatchesApp ] = useTriliumOptionBool(codeOptions.themeMatchesApp);
    const [ lightTheme, setLightTheme ] = useTriliumOption(codeOptions.lightTheme);
    const [ darkTheme, setDarkTheme ] = useTriliumOption(codeOptions.darkTheme);

    const colorScheme = useColorScheme();
    const allThemes = useFilteredThemes();
    const lightThemes = useFilteredThemes("light");
    const darkThemes = useFilteredThemes("dark");

    const isCodeBlock = codeOptions === CODE_BLOCK_OPTIONS;
    const effectiveTheme = matchesApp
        ? (colorScheme === "dark" ? darkTheme : lightTheme)
        : theme;

    return (
        <Card heading={heading}>
            <ThemeModeSelector matchesApp={matchesApp} onMatchesAppChange={setMatchesApp} />

            {matchesApp ? (
                <>
                    <OptionCardSection name="light-theme" label={t("code_theme.light_theme")}>
                        <FormSelect
                            values={lightThemes}
                            keyProperty="id" titleProperty="name"
                            currentValue={lightTheme} onChange={setLightTheme}
                        />
                    </OptionCardSection>
                    <OptionCardSection name="dark-theme" label={t("code_theme.dark_theme")}>
                        <FormSelect
                            values={darkThemes}
                            keyProperty="id" titleProperty="name"
                            currentValue={darkTheme} onChange={setDarkTheme}
                        />
                    </OptionCardSection>
                </>
            ) : (
                <OptionCardSection name="color-scheme" label={t("code_theme.color-scheme")}>
                    <FormSelect
                        values={allThemes}
                        keyProperty="id" titleProperty="name"
                        currentValue={theme} onChange={setTheme}
                    />
                </OptionCardSection>
            )}

            {children}

            {/* A sample of the editor rather than a control standing beside a label. */}
            <CardSection className="code-theme-sample" filterRole="companion">
                <CodeSample
                    className={clsx(isCodeBlock && "code-block-sample")}
                    code={isCodeBlock ? codeBlockSample : codeNoteSample}
                    themeName={effectiveTheme}
                    {...sampleSettings}
                />
            </CardSection>
        </Card>
    );
}

function useFilteredThemes(variant?: ThemeVariant) {
    return useMemo(() => {
        return ColorThemes
            .filter((theme) => !variant || theme.variant === variant)
            .map(({ id, name }) => ({
                id: `${DEFAULT_PREFIX}${id}`,
                name
            }));
    }, [variant]);
}

interface CodeSampleSettings {
    wordWrapping: boolean;
    lineNumbers: boolean;
    indentSize: number;
}

interface CodeSampleProps extends CodeSampleSettings {
    className?: string;
    code: string;
    themeName: string;
}

const SAMPLE_MIME = "application/typescript";

function CodeSample({
    className, code, themeName, wordWrapping, lineNumbers, indentSize
}: CodeSampleProps) {
    const editorRef = useRef<CodeMirror>(null);
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!containerRef.current) {
            return;
        }

        const editor = new CodeMirror({
            parent: containerRef.current,
            phrases: getCodeEditorPhrases()
        });
        editor.setMimeType(SAMPLE_MIME);
        editorRef.current = editor;

        return () => editor.destroy();
    }, []);

    useEffect(() => {
        editorRef.current?.setLineWrapping(wordWrapping);
    }, [ wordWrapping ]);

    useEffect(() => {
        editorRef.current?.setLineNumbers(lineNumbers);
    }, [ lineNumbers ]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        editor.setIndentSize(indentSize);
        editor.setText(reindentSample(code, indentSize));
    }, [ code, indentSize ]);

    useEffect(() => {
        if (themeName?.startsWith(DEFAULT_PREFIX)) {
            const theme = getThemeById(themeName.substring(DEFAULT_PREFIX.length));
            if (theme) {
                editorRef.current?.setTheme(theme);
            }
        }
    }, [ themeName ]);

    return (
        <div ref={containerRef} className={clsx("note-detail-readonly-code-content", className)} />
    );
}

const SAMPLE_BASE_INDENT = 4;

function reindentSample(sample: string, indentSize: number): string {
    return sample.replace(/^( +)/gm, (match) => {
        const level = Math.floor(match.length / SAMPLE_BASE_INDENT);
        // Such as the space before each `*` of a comment.
        const alignment = match.length % SAMPLE_BASE_INDENT;
        return " ".repeat(level * indentSize + alignment);
    });
}

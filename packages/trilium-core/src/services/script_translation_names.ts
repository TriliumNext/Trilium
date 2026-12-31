import {
    DEFAULT_FALLBACK_LANGUAGE, parseLanguage
} from "@triliumnext/commons/src/lib/script_translations.js";
import { parse } from "sucrase/dist/parser/index.js";
import {
    IdentifierRole, isBlockScopedDeclaration, isDeclaration, isObjectShorthandDeclaration
} from "sucrase/dist/parser/tokenizer/index.js";
import { TokenType } from "sucrase/dist/parser/tokenizer/types.js";

/** The tokens of a script with the text of each one, and the scopes of its variables. */
type Code = ReturnType<typeof parse> & { words: string[] };

/**
 * Finds the files that a script names in the list of languages of `useCustomTranslations()`. The
 * list is the object in the call, or the first value of the variable in the call.
 *
 * @returns for each name, whether it is the file of the fallback language. If the code computes the
 *          fallback language, this is unknown and `false`.
 */
export function findTranslationFileNames(script: string, isJsx: boolean) {
    const names = new Map<string, boolean>();
    if (!script.includes(FUNCTION_NAME)) {
        return names;
    }

    try {
        const code = readCode(script, isJsx);
        const functions = findFunctions(code);
        for (const index of code.words.keys()) {
            if (!isCall(code, functions, index)) {
                continue;
            }

            const [ list = [], fallback ] =
                split(code.words.slice(index + 2, findEnd(code.words, index + 1)));
            const fallbackLanguage = readFallbackLanguage(code, fallback, index);
            for (const object of findObjects(code, list, index)) {
                for (const [ language, name ] of readObject(object)) {
                    if (name !== undefined) {
                        names.set(name, names.get(name) || language === fallbackLanguage);
                    }
                }
            }
        }
    } catch {
        // The script has a syntax error, which the page reports when it runs the script.
    }
    return names;
}

function readCode(script: string, isJsx: boolean): Code {
    const { tokens, scopes } = parse(script, isJsx, false, false);
    const words = tokens.map(({ type, start, end }) => {
        const word = script.slice(start, end);
        // The text in a template or in JSX can look like code, so it gets a mark.
        return type === TokenType.template || type === TokenType.jsxText ? `\`${word}` : word;
    });
    return { tokens, scopes, words };
}

/** Finds the words that declare a variable with Trilium's function, under any name. */
function findFunctions(code: Code) {
    return [ ...code.words.keys() ]
        .filter((index) => isVariable(code, index) && isFromScriptApi(code, index));
}

/**
 * Whether a call of Trilium's function starts at `index`: as a member of `api`, or by the name of
 * one of the variables in `functions`.
 */
function isCall(code: Code, functions: number[], index: number) {
    const { words } = code;
    if (words[index + 1] !== "(") {
        return false;
    }

    const isMember = (at: number) => [ ".", "?." ].includes(words[at - 1]);
    if (isMember(index)) {
        return words[index] === FUNCTION_NAME && words[index - 2] === "api"
            && !isMember(index - 2) && isScriptApi(code, index);
    }
    return functions.some((declaration) => words[declaration] === words[index])
        && findDeclarations(code, words[index], index)
            .some((declaration) => functions.includes(declaration));
}

/** Whether `api` at `index` is the one that Trilium gives to scripts, and not another variable. */
function isScriptApi(code: Code, index: number) {
    return findDeclarations(code, "api", index).every((declaration) => isImport(code, declaration));
}

/** Whether a variable is `api.useCustomTranslations`: imported, unpacked from `api` or assigned. */
function isFromScriptApi(code: Code, declaration: number) {
    const { tokens, words } = code;
    // The member comes first in `useCustomTranslations as t` and `useCustomTranslations: t`.
    const isRenamed = [ "as", ":" ].includes(words[declaration - 1]);
    const isFunction = words[isRenamed ? declaration - 2 : declaration] === FUNCTION_NAME;
    if (isImport(code, declaration)) {
        // A name outside the brackets is the whole `api`.
        return isFunction && (isRenamed || [ "{", "," ].includes(words[declaration - 1]));
    }

    const isUnpacked = isRenamed || isObjectShorthandDeclaration(tokens[declaration]);
    if (isUnpacked && !isFunction) {
        return false;
    }

    // The value of `const { log, useCustomTranslations } = api` follows the closing bracket.
    let end = declaration;
    while (isUnpacked && end < words.length && words[end] !== "}") {
        end = findEnd(words, end) + 1;
    }
    const source = isUnpacked ? "api" : "api.useCustomTranslations";
    return readValue(code, end).join("") === source && isScriptApi(code, declaration);
}

/** Whether the word at `index` declares a variable. */
function isVariable({ tokens }: Code, index: number) {
    return isDeclaration(tokens[index])
        || tokens[index].identifierRole === IdentifierRole.ImportDeclaration;
}

/** Whether a variable is an import from `trilium:api`. */
function isImport({ tokens, words }: Code, declaration: number) {
    return tokens[declaration].identifierRole === IdentifierRole.ImportDeclaration
        && readString([ words[words.indexOf("from", declaration) + 1] ]) === "trilium:api";
}

/**
 * Finds the words that declare the variable `name` at `index`: those in the innermost scope that
 * has the name. A `var` can be declared there twice.
 */
function findDeclarations(code: Code, name: string, index: number) {
    const { tokens, scopes, words } = code;
    let declarations: number[] = [];
    let innermost = Infinity;
    for (const [ declaration, token ] of tokens.entries()) {
        if (words[declaration] !== name || !isVariable(code, declaration)) {
            continue;
        }

        // The scopes are in the order in which they end, so an inner one comes first.
        const isInBlock = isBlockScopedDeclaration(token);
        const scope = scopes.findIndex(({ startTokenIndex, endTokenIndex, isFunctionScope }) =>
            startTokenIndex <= declaration && declaration < endTokenIndex
                && (isInBlock || isFunctionScope));
        const { startTokenIndex, endTokenIndex } = scopes[scope];
        const isVisible = startTokenIndex <= index && index < endTokenIndex;
        if (!isVisible || scope > innermost) {
            continue;
        }

        if (scope < innermost) {
            declarations = [];
            innermost = scope;
        }
        declarations.push(declaration);
    }
    return declarations;
}

/** The first value of a variable, or no words if it has none. */
function readValue({ tokens, words }: Code, declaration: number) {
    const start = declaration + 2;
    return unwrap(words.slice(start, tokens[declaration + 1].rhsEndIndex ?? start));
}

/** The fallback language of a call at `index`, or `undefined` if the code computes it. */
function readFallbackLanguage(code: Code, argument: string[] | undefined, index: number) {
    const isOmitted = !argument || (argument.length === 1 && argument[0] === "undefined"
        && !findDeclarations(code, "undefined", index).length);
    return isOmitted ? DEFAULT_FALLBACK_LANGUAGE : normalize(readString(argument));
}

/** The lists that the argument of a call at `index` means: an object, or that of a variable. */
function findObjects(code: Code, argument: string[], index: number) {
    const values = argument.length === 1
        ? findDeclarations(code, argument[0], index).map((name) => readValue(code, name))
        : [ argument ];
    return values.filter((value) => isEnclosed(value, "{"));
}

/** The languages of a list with their files. A value that is not a plain text is `undefined`. */
function readObject(object: string[]) {
    // The last one of two equal keys counts, and then the last one of two spellings of a language.
    const properties = new Map(split(object.slice(1, -1)).map(([ key, , ...value ]) =>
        [ readString([ key ]) ?? key, readString(unwrap(value)) ]));
    return new Map([ ...properties ].map(([ key, name ]) => [ normalize(key) ?? key, name ]));
}

/** The expressions between the commas. */
function split(words: string[]) {
    const parts: string[][] = [];
    let start = 0;
    for (let index = 0; index <= words.length; index++) {
        if (index === words.length || words[index] === ",") {
            parts.push(words.slice(start, index));
            start = index + 1;
        } else {
            // The commas in brackets belong to the expression.
            index = findEnd(words, index);
        }
    }
    return parts.filter((part) => part.length).map(unwrap);
}

/** Removes the parentheses around an expression. */
function unwrap(words: string[]): string[] {
    return isEnclosed(words, "(") ? unwrap(words.slice(1, -1)) : words;
}

/** Whether an expression goes from an opening bracket to the one that closes it, and no further. */
function isEnclosed(words: string[], bracket: string) {
    return words[0] === bracket && findEnd(words, 0) === words.length - 1;
}

/** The index of the bracket that closes the one at `start`, or `start` for any other word. */
function findEnd(words: string[], start: number) {
    let depth = 0;
    let index = start;
    do {
        if (OPENING.includes(words[index])) {
            depth++;
        } else if (CLOSING.includes(words[index])) {
            depth--;
        }
        index++;
    } while (depth > 0 && index < words.length);
    return index - 1;
}

function normalize(language: string | undefined) {
    try {
        return language && parseLanguage(language);
    } catch {
        return undefined;
    }
}

/** The value of a string in the code, or `undefined` for any other expression. */
function readString(words: string[]) {
    let text: string;
    if (words.length === 1 && /^["']/.test(words[0])) {
        text = words[0].slice(1, -1);
    } else if (words.length === 3 && words[0] === "`") {
        // A template without a value in it. Its text starts with the mark.
        text = words[1].slice(1);
    } else {
        return undefined;
    }

    return text.replace(ESCAPE, (_, braces, unicode, hex, character) => {
        const digits = braces ?? unicode ?? hex;
        return digits
            ? String.fromCodePoint(parseInt(digits, 16)) : CONTROLS[character] ?? character;
    });
}

const FUNCTION_NAME = "useCustomTranslations";
const OPENING = [ "{", "[", "(", "${" ];
const CLOSING = [ "}", "]", ")" ];
const ESCAPE = /\\(?:u\{([\da-fA-F]+)\}|u([\da-fA-F]{4})|x([\da-fA-F]{2})|(\r\n|[^]))/g;
const CONTROLS: Record<string, string> = {
    "b": "\b", "f": "\f", "n": "\n", "r": "\r", "t": "\t", "v": "\v", "0": "\0",
    // A backslash at the end of a line continues the string in the next line.
    "\n": "", "\r": "", "\r\n": "", "\u{2028}": "", "\u{2029}": ""
};

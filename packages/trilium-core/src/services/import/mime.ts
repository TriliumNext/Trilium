"use strict";

import { types as extToMime } from "mime-types";
import {
    CANVAS_LIBRARY_MIME, CHAT_FILE_MIME, HANDWRITING_MIME, MIND_MAP_FILE_MIME, type NoteType,
    RELATION_MAP_FILE_MIME, type TaskData
} from "@triliumnext/commons";
import { extname } from "../utils/path";

const CODE_MIME_TYPES = new Set([
    "application/json",
    "message/http",
    "text/css",
    "text/html",
    "text/javascript",
    "text/plain",
    "text/x-clojure",
    "text/x-csharp",
    "text/x-c++src",
    "text/x-csrc",
    "text/x-dockerfile",
    "text/x-elixir",
    "text/x-erlang",
    "text/x-feature",
    "text/x-go",
    "text/x-groovy",
    "text/x-haskell",
    "text/x-ini",
    "text/x-java",
    "text/x-kotlin",
    "text/x-lua",
    "text/x-markdown",
    "text/x-nim",
    "text/xml",
    "text/x-objectivec",
    "text/x-pascal",
    "text/x-perl",
    "text/x-php",
    "text/x-python",
    "text/x-ruby",
    "text/x-rustsrc",
    "text/x-scala",
    "text/x-sh",
    "text/x-sql",
    "text/x-stex",
    "text/x-swift",
    "text/x-typescript",
    "text/x-yaml"
]);

const CODE_MIME_TYPES_OVERRIDE = new Map<string, string>([
    // Imported JavaScript is treated as plain (non-Trilium) JavaScript rather than a
    // frontend/backend script, since an imported `.js` file is rarely a Trilium script.
    ["application/javascript", "text/javascript"],
    ["application/x-javascript", "text/javascript"],
    // possibly later migrate to text/markdown as primary MIME
    ["text/markdown", "text/x-markdown"]
]);

// extensions missing in mime-db
const EXTENSION_TO_MIME = new Map<string, string>([
    [".c", "text/x-csrc"],
    [".cs", "text/x-csharp"],
    [".clj", "text/x-clojure"],
    [".erl", "text/x-erlang"],
    [".ex", "text/x-elixir"],
    [".exs", "text/x-elixir"],
    [".hrl", "text/x-erlang"],
    [".feature", "text/x-feature"],
    [".go", "text/x-go"],
    [".groovy", "text/x-groovy"],
    [".hs", "text/x-haskell"],
    [".lhs", "text/x-haskell"],
    [".http", "message/http"],
    [".ini", "text/x-ini"],
    [".kt", "text/x-kotlin"],
    [".m", "text/x-objectivec"],
    [".nim", "text/x-nim"],
    [".py", "text/x-python"],
    [".rb", "text/x-ruby"],
    [".scala", "text/x-scala"],
    [".swift", "text/x-swift"],
    [".ts", "text/x-typescript"],
    [".excalidraw", "application/json"],
    [".excalidrawlib", CANVAS_LIBRARY_MIME],
    [".mermaid", "text/vnd.mermaid"],
    [".mmd", "text/vnd.mermaid"],
    [".triliumsheet", "text/x-spreadsheet"],
    [".triliummind", MIND_MAP_FILE_MIME],
    [".triliumrelmap", RELATION_MAP_FILE_MIME],
    [".triliumink", HANDWRITING_MIME],
    [".triliumchat", CHAT_FILE_MIME]
]);

/** @returns false if MIME is not detected */
function getMime(fileName: string) {
    const fileNameLc = fileName?.toLowerCase();

    if (fileNameLc === "dockerfile") {
        return "text/x-dockerfile";
    }

    const ext = extname(fileNameLc);
    const mimeFromExt = EXTENSION_TO_MIME.get(ext);

    return mimeFromExt || extToMime[ext.slice(1)] || false;
}

function getType(options: TaskData<"importNotes">, mime: string): NoteType {
    const mimeLc = mime?.toLowerCase();

    switch (true) {
        case options?.textImportedAsText && ["text/html", "text/markdown", "text/x-markdown", "text/mdx"].includes(mimeLc):
            return "text";

        case options?.codeImportedAsCode && (CODE_MIME_TYPES.has(mimeLc) || CODE_MIME_TYPES_OVERRIDE.has(mimeLc)):
            return "code";

        case mime.startsWith("image/"):
            return "image";

        case mime === "text/vnd.mermaid":
            return "mermaid";

        default:
            return "file";
    }
}

function normalizeMimeType(mime: string) {
    const mimeLc = mime.toLowerCase();

    //prettier-ignore
    return CODE_MIME_TYPES.has(mimeLc)
        ? mimeLc
        : CODE_MIME_TYPES_OVERRIDE.get(mimeLc);
}

export default {
    getMime,
    getType,
    normalizeMimeType
};

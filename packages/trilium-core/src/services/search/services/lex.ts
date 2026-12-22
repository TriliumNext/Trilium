import type { TokenData } from "./types.js";

/** Separates tokens outside quotes, so a query can be laid out over several lines. */
const WHITESPACE = /\s/;
/** Opening brackets followed by an attribute or `note.`, which make the brackets grouping. */
const GROUP_START = /^\(+\s*(#|~|note\.)/;

function lex(str: string) {
    str = str.toLowerCase();

    let fulltextQuery = "";
    let fulltextQueryBeforeLastToken = "";
    const fulltextTokens: TokenData[] = [];
    const expressionTokens: TokenData[] = [];

    let quotes: boolean | string = false; // otherwise contains used quote - ', " or `
    let fulltextEnded = false;
    let currentWord = "";
    let leadingOperator = "";

    function isSymbolAnOperator(chr: string) {
        return ["=", "*", ">", "<", "!", "-", "+", "%", ","].includes(chr);
    }
    
    // Check if the string starts with an exact match operator
    // This allows users to use "=searchterm" for exact matching
    if (str.startsWith("=") && str.length > 1 && str[1] !== "=" && !WHITESPACE.test(str[1])) {
        leadingOperator = "=";
        str = str.substring(1); // Remove the leading operator from the string
    }

    function isPreviousSymbolAnOperator() {
        if (currentWord.length === 0) {
            return false;
        } else {
            return isSymbolAnOperator(currentWord[currentWord.length - 1]);
        }
    }

    function finishWord(endIndex: number, createAlsoForEmptyWords = false) {
        if (currentWord === "" && !createAlsoForEmptyWords) {
            return;
        }

        const rec: TokenData = {
            token: currentWord,
            inQuotes: !!quotes,
            startIndex: endIndex - currentWord.length + 1,
            endIndex
        };

        if (fulltextEnded) {
            expressionTokens.push(rec);
        } else {
            fulltextTokens.push(rec);

            fulltextQueryBeforeLastToken = fulltextQuery;
            fulltextQuery = str.substr(0, endIndex + 1);
        }

        currentWord = "";
    }

    for (let i = 0; i < str.length; i++) {
        const chr = str[i];

        if (chr === "\\") {
            if (i + 1 < str.length) {
                i++;

                currentWord += str[i];
            } else {
                currentWord += chr;
            }

            continue;
        } else if (['"', "'", "`"].includes(chr)) {
            if (!quotes) {
                if (currentWord.length === 0 || isPreviousSymbolAnOperator()) {
                    finishWord(i - 1);

                    quotes = chr;
                } else {
                    // quote inside a word does not have special meening and does not break word
                    // e.g. d'Artagnan is kept as a single token
                    currentWord += chr;
                }
            } else if (quotes === chr) {
                finishWord(i - 1, true);

                quotes = false;
            } else {
                // it's a quote, but within other kind of quotes, so it's valid as a literal character
                currentWord += chr;
            }

            continue;
        } else if (!quotes) {
            if (!fulltextEnded && currentWord === "note" && chr === "." && i + 1 < str.length) {
                fulltextEnded = true;
            }

            // A "(" that opens a word starting with an attribute or `note.` opens the expression
            // part, so "(#a OR #b)" groups without a leading "#".
            if (!fulltextEnded && currentWord === "" && chr === "(" && GROUP_START.test(str.substring(i))) {
                fulltextEnded = true;
            }

            if (chr === "#" || chr === "~") {
                // In the full-text part, # and ~ start an attribute only at the start of a word,
                // so "c#" and "towers#book" are searched as written.
                if (!fulltextEnded && currentWord !== "") {
                    currentWord += chr;
                    continue;
                }

                if (!fulltextEnded) {
                    fulltextEnded = true;
                } else {
                    finishWord(i - 1);
                }

                currentWord = chr;

                continue;
            } else if (["#", "~"].includes(currentWord) && chr === "!") {
                currentWord += chr;
                continue;
            } else if (currentWord === "~" && (chr === "=" || chr === "*")) {
                // ~= and ~* are fuzzy-match operators, not a relation prefix followed by an operator
                currentWord += chr;
                continue;
            } else if (WHITESPACE.test(chr)) {
                finishWord(i - 1);
                continue;
            } else if (fulltextEnded && [ "(", ")", ".", "," ].includes(chr)) {
                finishWord(i - 1);
                currentWord += chr;
                finishWord(i);
                continue;
            } else if (fulltextEnded && !["#!", "~!"].includes(currentWord) && isPreviousSymbolAnOperator() !== isSymbolAnOperator(chr)) {
                finishWord(i - 1);

                currentWord += chr;
                continue;
            }
        }

        // Commas are stripped as fulltext noise, but not inside quotes — a quoted operand
        // (e.g. #geolocation="48.8583,2.2945") must keep the exact value the user stored.
        if (chr === "," && !quotes) {
            continue;
        }

        currentWord += chr;
    }

    finishWord(str.length - 1);

    // `parse()` always joins the fulltext to the expression with AND, so an unquoted "and" between
    // the two is that join, not a word to search for.
    const lastFulltextToken = fulltextTokens.at(-1);
    if (expressionTokens.length > 0 && lastFulltextToken?.token === "and" && !lastFulltextToken.inQuotes) {
        fulltextTokens.pop();
        fulltextQuery = fulltextQueryBeforeLastToken;
    }

    // Scoring compares the whole fulltext query against note titles, so the layout the query
    // was typed in must not reach it.
    fulltextQuery = fulltextQuery.replace(/\s+/g, " ").trim();

    return {
        fulltextQuery,
        fulltextTokens,
        expressionTokens,
        leadingOperator
    };
}

export default lex;

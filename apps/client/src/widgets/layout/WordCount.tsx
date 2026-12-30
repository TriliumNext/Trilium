import { t } from "../../services/i18n";
import { useTriliumOption } from "../react/hooks/options";
import { useTextStatistics } from "../react/hooks/text_statistics";
import { StatusBarButton, type StatusBarContext } from "./StatusBar";

/**
 * The number of words in the note, or in the text that is selected in it. A click switches between
 * words and characters. `StatusBar.tsx` imports this module while the word count is on.
 */
export default function WordCount({ noteContext }: Pick<StatusBarContext, "noteContext">) {
    const statistics = useTextStatistics(noteContext);
    const [ unit, setUnit ] = useTriliumOption("textNoteWordCountUnit");
    if (!statistics) return null;

    const { text, selection } = statistics;
    // A selection without text, such as that of an image, leaves the count of the note.
    const { words, characters } = selection?.characters ? selection : text;
    const isSelection = !!selection?.characters;
    const isInCharacters = unit === "characters";

    return (
        <StatusBarButton
            className="word-count"
            text={isInCharacters
                ? getCharactersLabel(characters, isSelection)
                : getWordsLabel(words, isSelection)}
            title={isInCharacters ? t("word_count.show_words") : t("word_count.show_characters")}
            onClick={() => void setUnit(isInCharacters ? "words" : "characters")}
            keepsFocus
        />
    );
}

function getWordsLabel(count: number, isSelection: boolean) {
    const values = { count, number: count.toLocaleString() };
    return isSelection ? t("word_count.selected_words", values) : t("word_count.words", values);
}

function getCharactersLabel(count: number, isSelection: boolean) {
    const values = { count, number: count.toLocaleString() };
    return isSelection
        ? t("word_count.selected_characters", values)
        : t("word_count.characters", values);
}

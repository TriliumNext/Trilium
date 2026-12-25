import "./CodeLanguageBadge.css";

import { useMemo, useRef, useState } from "preact/hooks";

import type { CommandNames } from "../../../components/app_context";
import contextMenu from "../../../menus/context_menu";
import { isMobile } from "../../../services/utils";
import type { CodeMenu } from "../../layout/code_menus";
import Button from "../../react/Button";
import { useStaticTooltip } from "../../react/hooks/tooltip";
import Icon from "../../react/Icon";
import { showMenuFromEmbed } from "../text/content_embed_menus";

interface CodeLanguageBadgeProps {
    /** The menu that changes the language. Its text is the name of the current language. */
    menu: CodeMenu<CommandNames>;
    /** Moves the focus to the code. */
    focusCode: () => void;
}

/**
 * The name of the language in the corner of a code block, as a button that opens `menu` below or
 * above it. A dropdown icon follows the name while the code block has the focus.
 */
export default function CodeLanguageBadge({ menu, focusCode }: CodeLanguageBadgeProps) {
    const badgeRef = useRef<HTMLButtonElement>(null);
    const [ isMenuOpen, setIsMenuOpen ] = useState(false);
    useStaticTooltip(badgeRef, useMemo(() => ({
        title: isMenuOpen ? undefined : menu.title,
        placement: "bottom" as const,
        fallbackPlacements: [ "bottom" as const ],
        animation: false
    }), [ menu.title, isMenuOpen ]));

    const openMenu = (badge: HTMLButtonElement) => {
        // A press that closes a menu opens no other one.
        if (contextMenu.dismissedByLastPress) return;

        // On mobile, the focus opens the keyboard.
        const canTakeFocus = !isMobile();
        if (canTakeFocus) focusCode();
        showMenuFromEmbed(
            badge,
            { ...menu, focusFilter: canTakeFocus },
            { anchor: badge, centered: true, hasArrow: true },
            { onShow: () => setIsMenuOpen(true), onHide: () => setIsMenuOpen(false) }
        );
    };

    return (
        <Button
            buttonRef={badgeRef}
            kind="lowProfile"
            className="code-language-badge"
            text={<>{menu.text}<Icon icon="bx bx-chevron-down" /></>}
            tabIndex={-1}
            aria-haspopup="menu"
            aria-expanded={isMenuOpen}
            // Keeps the focus where it is.
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => openMenu(e.currentTarget)}
        />
    );
}

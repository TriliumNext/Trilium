import { ComponentChild, render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import contextMenu, { type ContextMenuOptions, type MenuItem } from "../../menus/context_menu";
import { renderInto } from "../../test/render";
import {
    Card, CardFrame, CardSection, ChoiceCardSection, ExpandableCardSection, ItemCreationRow,
    OptionCardSection
} from "./Card";
import { FilterProvider } from "./filter";

const menuState = vi.hoisted(() => ({ dismissedByLastPress: false }));
vi.mock("../../menus/context_menu", () => ({
    default: {
        show: vi.fn(),
        get dismissedByLastPress() {
            return menuState.dismissedByLastPress;
        }
    }
}));

describe("Card", () => {
    it("carries a heading, a sentence and controls of its own, and drops the heading line with nothing on it", () => {
        const withHeading = renderInto(
            <Card heading="Backups" description="How often a copy is taken." actions={<button>Add</button>}>
                <CardSection>body</CardSection>
            </Card>
        );

        expect(withHeading.querySelector(".tn-card-heading")?.textContent).toContain("Backups");
        expect(withHeading.querySelector(".tn-card-heading-actions button")).not.toBeNull();
        expect(withHeading.querySelector(".tn-card-description")?.textContent).toBe("How often a copy is taken.");

        const bare = renderInto(<Card><CardSection>body</CardSection></Card>);
        expect(bare.querySelector(".tn-card-heading")).toBeNull();
        expect(bare.querySelector(".tn-card-body")).not.toBeNull();
    });

    it("folds its body under a heading that asks its host to toggle it", () => {
        const onCollapsedChange = vi.fn();
        const container = document.createElement("div");
        const renderCard = (isCollapsed: boolean) => act(() => render(
            <Card heading="Completed" description="Done tasks." isCollapsed={isCollapsed} onCollapsedChange={onCollapsedChange}>
                <CardSection className="child">body</CardSection>
            </Card>, container));

        renderCard(false);
        const toggle = container.querySelector<HTMLButtonElement>(".tn-card-heading button.tn-card-heading-toggle");
        const body = container.querySelector(".tn-card-body");
        expect([ toggle?.type, toggle?.textContent, toggle?.getAttribute("aria-expanded") ])
            .toStrictEqual([ "button", "Completed", "true" ]);
        expect(toggle?.getAttribute("aria-controls")).toBe(body?.id);
        expect(container.querySelector(".child")).not.toBeNull();

        act(() => toggle?.click());
        expect(onCollapsedChange).toHaveBeenLastCalledWith(true);

        renderCard(true);
        expect(toggle?.getAttribute("aria-expanded")).toBe("false");
        expect(toggle?.hasAttribute("aria-controls")).toBe(false);
        expect(container.querySelector(".tn-card")?.classList.contains("collapsed")).toBe(true);
        expect([ container.querySelector(".tn-card-body"), container.querySelector(".tn-card-description") ])
            .toStrictEqual([ null, null ]);

        act(() => toggle?.click());
        expect(onCollapsedChange).toHaveBeenLastCalledWith(false);

        const plain = renderInto(<Card heading="Backups"><CardSection>body</CardSection></Card>);
        expect(plain.querySelector(".tn-card-heading button")).toBeNull();
    });

    it("counts what it holds after its heading, inside the toggle when it folds", () => {
        const plain = renderInto(<Card heading="Backups" count={3}><CardSection>body</CardSection></Card>);
        expect(plain.querySelector(".tn-card-heading .tn-card-heading-count")?.textContent).toBe("3");

        const folding = renderInto(
            <Card heading="Completed" count={0} isCollapsed onCollapsedChange={() => {}}>
                <CardSection>body</CardSection>
            </Card>
        );
        expect(folding.querySelector(".tn-card-heading-toggle .tn-card-heading-count")?.textContent).toBe("0");

        const uncounted = renderInto(<Card heading="Backups"><CardSection>body</CardSection></Card>);
        expect(uncounted.querySelector(".tn-card-heading-count")).toBeNull();
    });
});

describe("CardFrame", () => {
    it("is a lone framed block, highlighting only when asked", () => {
        const plain = renderInto(<CardFrame>held</CardFrame>).querySelector(".tn-card-frame");
        expect(plain?.className).not.toContain("tn-card-highlight-on-hover");

        const hoverable = renderInto(<CardFrame highlightOnHover>held</CardFrame>).querySelector(".tn-card-frame");
        expect(hoverable?.className).toContain("tn-card-highlight-on-hover");
    });
});

describe("CardSection", () => {
    it("is a plain section, pressable when given something to do", () => {
        const onAction = vi.fn();
        const container = renderInto(<CardSection onAction={onAction}>held</CardSection>);
        const section = container.querySelector("section");

        expect(section?.className).toContain("tn-card-highlight-on-hover");
        section?.click();
        expect(onAction).toHaveBeenCalledTimes(1);
    });

    it("drops its padding on request, for a segment filled edge to edge", () => {
        const section = renderInto(<CardSection noPadding>held</CardSection>).querySelector("section");
        expect(section?.className).toContain("tn-no-padding");
    });

    it("shows what is nested beneath it only while that is asked for, marked a level deeper", () => {
        const nested = <CardSection className="child">nested</CardSection>;

        const hidden = renderInto(<CardSection subSections={[ nested ]}>parent</CardSection>);
        expect(hidden.querySelector(".child")).toBeNull();

        const shown = renderInto(<CardSection subSections={[ nested ]} subSectionsVisible>parent</CardSection>);
        const child = shown.querySelector(".child");
        expect(child?.className).toContain("tn-card-section-nested");
        // The level drives the indent and the ground tint, so it has to say which one it is.
        expect(child?.getAttribute("style")).toContain("--tn-card-section-nesting-level: 1");
    });
});

describe("OptionCardSection", () => {
    it("ties the label to its control when named, and leaves it loose when not", () => {
        const bound = renderInto(
            <OptionCardSection name="word-wrap" label="Word wrapping"><input type="checkbox" /></OptionCardSection>
        );
        const input = bound.querySelector("input");
        expect(bound.querySelector("label")?.getAttribute("for")).toBe(input?.id);
        expect(input?.id).toBeTruthy();

        // Buttons acting on the option go before its control, which stays tied to the label.
        const withActions = renderInto(
            <OptionCardSection name="sound" label="Sound" actions={<button>Test</button>}>
                <input type="checkbox" />
            </OptionCardSection>
        );
        const toggle = withActions.querySelector("input");
        expect(withActions.querySelector("label")?.getAttribute("for")).toBe(toggle?.id);
        expect(toggle?.id).toBeTruthy();
        expect([ ...withActions.querySelectorAll(".tn-card-option-actions > *") ]
            .map(({ tagName }) => tagName)).toEqual([ "BUTTON", "INPUT" ]);

        // Nothing to point at: a set of buttons, not one control.
        const loose = renderInto(
            <OptionCardSection label="Shortcut"><button>a</button><button>b</button></OptionCardSection>
        );
        expect(loose.querySelector("label")?.getAttribute("for")).toBeNull();
    });

    it("keeps the sentence with the label, so the two read as one name", () => {
        const container = renderInto(<OptionCardSection label="Word wrapping" description="Wraps long lines." />);
        const label = container.querySelector(".tn-card-option-label");

        expect(label?.firstChild?.textContent).toBe("Word wrapping");
        expect(label?.querySelector(".tn-card-option-description")?.textContent).toBe("Wraps long lines.");
    });

    it("shows an error after the control, outside the label, keeping the control mounted", () => {
        const row = (error?: string) => (
            <OptionCardSection
                name="address" label="Address" description="Where it lives." error={error}
            >
                <input />
            </OptionCardSection>
        );
        const container = renderInto(row());
        const input = container.querySelector("input");
        expect(container.querySelector(".form-field-error")).toBeNull();

        act(() => render(row("Not an address."), container));
        const error = container.querySelector(".tn-card-option > .form-field-error");
        expect(error?.textContent).toBe("Not an address.");
        expect(error?.getAttribute("role")).toBe("alert");
        expect(error?.previousElementSibling).toBe(input);
        expect(container.querySelector("input")).toBe(input);
        expect(container.querySelector("label")?.getAttribute("for")).toBe(input?.id);
        expect(container.querySelector(".tn-card-option-description")?.textContent)
            .toBe("Where it lives.");
    });

    it("holds a name made of several things together, rather than stacking its parts", () => {
        const container = renderInto(
            <OptionCardSection
                label={<>Background effects <span className="platforms" /></>}
                description="Blurs the window behind."
            />
        );

        // The label lays the sentence out under the name, so a name in pieces would be laid out
        // the same way — a badge marking which platforms a setting applies to would end up on a
        // line of its own.
        const title = container.querySelector(".tn-card-option-title");
        expect(title?.textContent).toContain("Background effects");
        expect(title?.querySelector(".platforms")).not.toBeNull();
    });

    it("puts the control on the line below when stacked", () => {
        const inline = renderInto(<OptionCardSection label="Address"><input /></OptionCardSection>);
        expect(inline.querySelector(".tn-card-option")?.className).not.toContain("tn-card-option-stacked");

        const stacked = renderInto(<OptionCardSection label="Address" stacked><input /></OptionCardSection>);
        expect(stacked.querySelector(".tn-card-option")?.className).toContain("tn-card-option-stacked");
    });

    /**
     * Which control a row holds is read off the row rather than matched by a `:has()` rule, a rule
     * of that shape costing a restyle of the whole document on every change made anywhere in it.
     */
    it("marks a row whose control has no room to stand beside its label", () => {
        // The row is read once it stands in the page, so the draw has to have settled.
        const draw = (node: ComponentChild) => {
            let container: HTMLElement | undefined;
            act(() => { container = renderInto(node); });
            return container?.querySelector(".tn-card-option")?.className ?? "";
        };

        expect(draw(<OptionCardSection label="Address"><input type="text" /></OptionCardSection>))
            .toContain("tn-card-option-wide");
        expect(draw(<OptionCardSection label="Enabled"><span className="switch-widget" /></OptionCardSection>))
            .not.toContain("tn-card-option-wide");
        expect(draw(<OptionCardSection label="Copies"><input type="number" /></OptionCardSection>))
            .not.toContain("tn-card-option-wide");
        // A row that leads somewhere carries a chevron rather than a control, and keeps its place
        // at every width.
        expect(draw(<OptionCardSection label="Backup" href="#root/_hidden/_options" />))
            .not.toContain("tn-card-option-wide");
        // The caller knows the control fits.
        const inline = (
            <OptionCardSection label="Density" inline><input type="text" /></OptionCardSection>
        );
        expect(draw(inline)).not.toContain("tn-card-option-wide");
    });
});

describe("ExpandableCardSection", () => {
    it("is a collapsed button that a click, Enter or Space toggles, showing its sections nested",
        () => {
            const container = renderInto(
                <Card>
                    <ExpandableCardSection label="More options">
                        <CardSection className="child">nested</CardSection>
                    </ExpandableCardSection>
                </Card>
            );
            const row = container.querySelector<HTMLElement>(".tn-card-expandable");
            const isChevronDown = () => !!row?.querySelector(".bx-chevron-down");
            expect([ row?.getAttribute("role"), row?.tabIndex, row?.textContent ])
                .toStrictEqual([ "button", 0, "More options" ]);
            expect([ row?.getAttribute("aria-expanded"), isChevronDown() ])
                .toStrictEqual([ "false", false ]);
            expect(container.querySelector(".child")).toBeNull();

            act(() => row?.click());
            expect([ row?.getAttribute("aria-expanded"), isChevronDown() ])
                .toStrictEqual([ "true", true ]);
            const child = container.querySelector(".child");
            expect(child?.className).toContain("tn-card-section-nested");
            expect(child?.getAttribute("style")).toContain("--tn-card-section-nesting-level: 1");

            const press = (key: string) => {
                let isPrevented = false;
                act(() => {
                    isPrevented = !row?.dispatchEvent(
                        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
                });
                return isPrevented;
            };
            expect(press("Enter")).toBe(true);
            expect(container.querySelector(".child")).toBeNull();
            expect(press(" ")).toBe(true);
            expect(container.querySelector(".child")).not.toBeNull();
            expect(press("a")).toBe(false);
            expect(container.querySelector(".child")).not.toBeNull();
        });

    it("is marked a level deeper inside another one, along with what it holds", () => {
        const container = renderInto(
            <Card>
                <ExpandableCardSection label="Outer">
                    <ExpandableCardSection label="Inner" className="inner">
                        <CardSection className="child">nested</CardSection>
                    </ExpandableCardSection>
                </ExpandableCardSection>
            </Card>
        );
        const levelOf = (selector: string) => container.querySelector(selector)
            ?.getAttribute("style")?.match(/nesting-level: (\d)/)?.[1];
        act(() => container.querySelector<HTMLElement>(".tn-card-expandable")?.click());
        act(() => container.querySelector<HTMLElement>(".inner")?.click());
        expect([ levelOf(".inner"), levelOf(".child") ]).toEqual([ "1", "2" ]);
    });
});

describe("ChoiceCardSection", () => {
    it("is a radio that a click, Enter or Space checks, with a check mark once checked", () => {
        const onCheck = vi.fn();
        const container = renderInto(
            <Card>
                <ChoiceCardSection isChecked={false} onCheck={onCheck} icon="bx bx-bookmark">
                    intro
                </ChoiceCardSection>
                <ChoiceCardSection isChecked onCheck={vi.fn()}>outro</ChoiceCardSection>
            </Card>
        );
        const [ unchecked, checked ] =
            [ ...container.querySelectorAll<HTMLElement>(".tn-card-choice") ];
        expect([ unchecked, checked ].map((section) => [
            section?.getAttribute("role"),
            section?.getAttribute("aria-checked"),
            section?.tabIndex,
            section?.textContent?.trim(),
            !!section?.querySelector(".tn-card-choice-icon.bx-bookmark"),
            !!section?.querySelector(".tn-card-choice-check.bx-check")
        ])).toStrictEqual([
            [ "radio", "false", 0, "intro", true, false ],
            [ "radio", "true", 0, "outro", false, true ]
        ]);

        unchecked?.click();
        const prevented = [ "Enter", " ", "a" ].map((key) => !unchecked?.dispatchEvent(
            new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
        ));
        expect(prevented).toStrictEqual([ true, true, false ]);
        expect(onCheck).toHaveBeenCalledTimes(3);
        expect(container.querySelector(".tn-card-choice-expander")).toBeNull();
        expect([ unchecked?.id, unchecked?.hasAttribute("tabindex") ]).toStrictEqual([ "", true ]);

        // A choice of a list whose host keeps the focus has an id for the host, and takes no focus.
        const hosted = renderInto(
            <Card>
                <ChoiceCardSection id="pick" isFocusable={false} isChecked onCheck={vi.fn()}>
                    hosted
                </ChoiceCardSection>
            </Card>
        ).querySelector(".tn-card-choice");
        expect([ hosted?.id, hosted?.hasAttribute("tabindex") ]).toStrictEqual([ "pick", false ]);
    });

    it("nests choices under an expander, which toggles them without checking the choice", () => {
        const onCheck = vi.fn();
        const onExpandedChange = vi.fn();
        const tree = (isExpanded: boolean) => renderInto(
            <Card>
                <ChoiceCardSection
                    isChecked={false} onCheck={onCheck}
                    isExpanded={isExpanded} onExpandedChange={onExpandedChange}
                    subSections={[
                        <ChoiceCardSection
                            key="leaf" isChecked={false} onCheck={onCheck}
                            onExpandedChange={onExpandedChange} subSections={[]}
                        >
                            leaf
                        </ChoiceCardSection>
                    ]}
                >
                    parent
                </ChoiceCardSection>
            </Card>
        );

        const expanded = tree(true);
        const [ parent, leaf ] = [ ...expanded.querySelectorAll<HTMLElement>(".tn-card-choice") ];
        expect([ parent, leaf ].map((section) => [
            section?.className.includes("tn-card-section-nested"),
            section?.getAttribute("style") ?? "",
            section?.querySelector(".tn-card-choice-expander")?.className
        ])).toStrictEqual([
            [ false, "", "bx bx-chevron-down tn-card-choice-expander tn-icon" ],
            [
                true, "--tn-card-section-nesting-level: 1;",
                "bx bx-chevron-down tn-card-choice-expander tn-card-choice-expander-empty tn-icon"
            ]
        ]);

        parent?.querySelector<HTMLElement>(".tn-card-choice-expander")?.click();
        expect(onExpandedChange).toHaveBeenCalledExactlyOnceWith(false);
        expect(onCheck).not.toHaveBeenCalled();
        // The hidden expander of a leaf is part of its choice.
        leaf?.querySelector<HTMLElement>(".tn-card-choice-expander")?.click();
        expect(onExpandedChange).toHaveBeenCalledOnce();
        expect(onCheck).toHaveBeenCalledOnce();

        const collapsed = tree(false);
        expect([ ...collapsed.querySelectorAll(".tn-card-choice") ].map((row) => row.textContent))
            .toStrictEqual([ "parent" ]);
        expect(collapsed.querySelector(".tn-card-choice-expander.bx-chevron-right")).not.toBeNull();
        collapsed.querySelector<HTMLElement>(".tn-card-choice-expander")?.click();
        expect(onExpandedChange).toHaveBeenLastCalledWith(true);

        // The arrow that the expander points to expands the choice, and the other collapses it.
        onExpandedChange.mockClear();
        const press = (section: Element | null | undefined, key: string) => !section?.dispatchEvent(
            new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
        const collapsedParent = collapsed.querySelector(".tn-card-choice");
        expect([ collapsedParent, parent, leaf ].map((section) =>
            section?.getAttribute("aria-expanded"))).toStrictEqual([ "false", "true", null ]);
        expect([
            press(collapsedParent, "ArrowLeft"), press(collapsedParent, "ArrowRight"),
            press(parent, "ArrowRight"), press(parent, "ArrowLeft"), press(leaf, "ArrowLeft")
        ]).toStrictEqual([ false, true, false, true, false ]);
        expect(onExpandedChange.mock.calls).toStrictEqual([ [ true ], [ false ] ]);
        expect(onCheck).toHaveBeenCalledOnce();
    });
});

describe("a segment that leads somewhere", () => {
    it("becomes a link carrying a chevron, rather than a section", () => {
        const container = renderInto(<OptionCardSection label="Backup" href="#root/_hidden/_options/_optionsBackup" />);
        const link = container.querySelector("a");

        expect(container.querySelector("section")).toBeNull();
        expect(link?.getAttribute("href")).toBe("#root/_hidden/_options/_optionsBackup");
        expect(link?.className).toContain("tn-card-section-link");
        // It leads somewhere, so it highlights under the pointer like any other pressable segment.
        expect(link?.className).toContain("tn-card-highlight-on-hover");
        // The note tooltip would otherwise open over a row that is only a way onwards.
        expect(link?.className).toContain("no-tooltip-preview");
        expect(link?.querySelector(".tn-card-section-chevron")).not.toBeNull();
    });

    it("hands its handler the event, which is what lets an entry navigate for itself", () => {
        const onAction = vi.fn((e: MouseEvent) => e.preventDefault());
        const container = renderInto(<OptionCardSection label="Task states" href="#root/_hidden/_taskStates" onAction={onAction} />);

        container.querySelector("a")?.click();
        expect(onAction).toHaveBeenCalledTimes(1);
        expect(onAction.mock.calls[0][0]).toBeInstanceOf(Event);
    });

    it("opts out of the dialog's contained navigation only when told to", () => {
        const contained = renderInto(<OptionCardSection label="Backup" href="#a" />);
        expect(contained.querySelector("a")?.hasAttribute("data-no-contained-navigation")).toBe(false);

        const own = renderInto(<OptionCardSection label="Backup" href="#a" noContainedNavigation />);
        expect(own.querySelector("a")?.hasAttribute("data-no-contained-navigation")).toBe(true);
    });
});

describe("under a filter", () => {
    const settings = (
        <>
            <OptionCardSection
                className="wrapping"
                label="Word wrapping"
                description="Wraps long lines."
            />
            <OptionCardSection className="theme" label="Theme" />
        </>
    );

    it("shows a setting only while it matches, by its label or by its sentence", () => {
        const unfiltered = renderInto(settings);
        expect(unfiltered.querySelectorAll(".tn-card-option")).toHaveLength(2);

        const byLabel = renderInto(<FilterProvider query="theme">{settings}</FilterProvider>);
        expect(byLabel.querySelector(".wrapping")).toBeNull();
        expect(byLabel.querySelector(".theme")).not.toBeNull();

        const bySentence = renderInto(
            <FilterProvider query="long lines">{settings}</FilterProvider>
        );
        expect(bySentence.querySelector(".wrapping")).not.toBeNull();
        expect(bySentence.querySelector(".theme")).toBeNull();
    });

    it("hands a card that matched by name everything it holds", () => {
        const container = renderInto(
            <FilterProvider query="appearance">
                <Card heading="Appearance" description="How the app is drawn.">
                    {settings}
                    <CardSection className="picture">an illustrated choice</CardSection>
                </Card>
            </FilterProvider>
        );

        expect(classesOf(container, ".tn-card")).toContain("tn-filter-match");
        expect(container.querySelectorAll(".tn-card-option")).toHaveLength(2);
        expect(container.querySelector(".picture")).not.toBeNull();
    });

    it("finds a card and a setting by words that are not written on either", () => {
        const card = renderInto(
            <FilterProvider query="rest api">
                <Card filterExtraKeywords="ETAPI is a REST API">
                    <OptionCardSection className="token" label="my token" />
                </Card>
            </FilterProvider>
        );

        // The card matched, so what it holds comes with it, and the words are never written out.
        expect(classesOf(card, ".tn-card")).toContain("tn-filter-match");
        expect(card.querySelector(".token")).not.toBeNull();
        expect(card.textContent).not.toContain("REST");

        const setting = renderInto(
            <FilterProvider query="passphrase">
                <OptionCardSection
                    className="secret" label="Password" filterExtraKeywords="passphrase"
                />
            </FilterProvider>
        );

        expect(setting.querySelector(".secret")).not.toBeNull();
        expect(setting.textContent).toBe("Password");
    });

    it("holds back a card that is there to be found rather than read", () => {
        const actions = <Card filterOnly heading="Related actions">{settings}</Card>;

        expect(renderInto(actions).querySelector(".tn-card")).toBeNull();
        expect(renderInto(
            <FilterProvider query="theme">{actions}</FilterProvider>
        ).querySelector(".tn-card")).not.toBeNull();
    });

    it("keeps a section that accompanies the settings instead of being one", () => {
        const card = (query: string) => renderInto(
            <FilterProvider query={query}>
                <Card heading="Appearance">
                    {settings}
                    <CardSection className="preview" filterRole="companion">a preview</CardSection>
                </Card>
            </FilterProvider>
        );

        // Stands beside the setting that matched, where a plain section would have been taken down.
        expect(classesOf(card("theme"), ".preview")).toContain("tn-filter-companion");
        // And is never a result of its own, so it cannot keep an emptied card alive.
        expect(card("nothing at all").querySelector(".tn-filter-match")).toBeNull();
    });

    it("marks a card that did not match, so CSS can take it down to the settings that did", () => {
        const container = renderInto(
            <FilterProvider query="theme">
                <Card heading="Appearance">
                    {settings}
                    <CardSection className="picture">an illustrated choice</CardSection>
                </Card>
            </FilterProvider>
        );

        expect(classesOf(container, ".tn-card")).toContain("tn-filter-scope");
        expect(container.querySelector(".wrapping")).toBeNull();
        expect(container.querySelector(".theme")).not.toBeNull();
        // Still rendered: hiding it is the CSS rule's job, which happy-dom does not apply.
        expect(container.querySelector(".picture")).not.toBeNull();
    });

    it("leaves a card unmarked while nothing is being filtered", () => {
        const container = renderInto(<Card heading="Appearance">{settings}</Card>);

        expect(classesOf(container, ".tn-card")).not.toContain("tn-filter-scope");
    });

    it("brings a setting's sub-sections along when the setting itself matched", () => {
        const container = fontsCard("custom fonts");

        expect(container.querySelector(".size")).not.toBeNull();
        // The filter sits between the section and what it nests, so the indent must survive it.
        expect(container.querySelector(".size")?.className).toContain("tn-card-section-nested");
        expect(container.querySelector(".tn-filter-companion")).toBeNull();
    });

    it("keeps a setting whose sub-section matched, so the detail is read under it", () => {
        const container = fontsCard("font size");

        expect(container.querySelector(".size")).not.toBeNull();
        // Kept for the sub-section's sake rather than its own, which is what the mark says: CSS
        // takes it down again once nothing is left beside it, and happy-dom applies no CSS.
        expect(classesOf(container, ".fonts")).toContain("tn-filter-companion");
    });

    it("leaves a setting nothing to stand on once none of its sub-sections matched", () => {
        const container = fontsCard("nothing at all");

        expect(container.querySelector(".size")).toBeNull();
        expect(classesOf(container, ".fonts")).toContain("tn-filter-companion");
    });

    /** A setting with a single detail under it, the pairing the filter has to tell apart. */
    function fontsCard(query: string) {
        const fontSize = <OptionCardSection key="size" className="size" label="Font size" />;

        return renderInto(
            <FilterProvider query={query}>
                <Card heading="Appearance">
                    <OptionCardSection
                        className="fonts"
                        label="Custom fonts"
                        subSections={[ fontSize ]}
                        subSectionsVisible
                    />
                </Card>
            </FilterProvider>
        );
    }
});

describe("ItemCreationRow", () => {
    const show = vi.mocked(contextMenu.show);
    const items: MenuItem<string>[] = [ { title: "Alpha", handler: vi.fn() } ];

    it("opens a button's menu against it on any press, marked open meanwhile", async () => {
        show.mockClear();
        const onClick = vi.fn();
        const container = renderInto(<ItemCreationRow buttons={[
            { label: "Add", onClick },
            { label: "Add from", menu: items }
        ]} />);
        const [ plain, withMenu ] = container.querySelectorAll<HTMLButtonElement>(".tn-card-adder");
        expect(plain.hasAttribute("aria-haspopup")).toBe(false);
        expect(withMenu.getAttribute("aria-haspopup")).toBe("menu");
        expect(withMenu.getAttribute("aria-expanded")).toBe("false");

        await press(withMenu, 1);
        const options = show.mock.lastCall?.[0] as ContextMenuOptions<string>;
        expect(options).toMatchObject({ anchor: withMenu, centered: true, items });
        expect(options.x).toBeUndefined();
        act(() => options.onShow?.(document.createElement("div")));
        expect(withMenu.getAttribute("aria-expanded")).toBe("true");
        act(() => options.onHide?.());
        expect(withMenu.getAttribute("aria-expanded")).toBe("false");

        await press(withMenu, 0);
        expect(show.mock.lastCall?.[0]).toMatchObject({ anchor: withMenu });

        await press(plain, 1);
        expect(onClick).toHaveBeenCalledTimes(1);
        expect(show).toHaveBeenCalledTimes(2);
    });

    it("leaves its menu closed after the press that put it away", async () => {
        show.mockClear();
        const container = renderInto(
            <ItemCreationRow buttons={[ { label: "Add from", menu: items } ]} />);
        const button = container.querySelector<HTMLButtonElement>(".tn-card-adder");
        if (!button) throw new Error("No button.");

        menuState.dismissedByLastPress = true;
        try {
            await press(button, 1);
            expect(show).not.toHaveBeenCalled();
        } finally {
            menuState.dismissedByLastPress = false;
        }

        await press(button, 1);
        expect(show).toHaveBeenCalledTimes(1);
    });

    /** Clicks `button`, letting the menu module load. A `detail` of 0 is a click from a key. */
    async function press(button: HTMLButtonElement, detail: number) {
        await act(async () => {
            button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail }));
            await import("../../menus/context_menu");
        });
    }
});

function classesOf(container: HTMLElement, selector: string) {
    return container.querySelector(selector)?.className;
}

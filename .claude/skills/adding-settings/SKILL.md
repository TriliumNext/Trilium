---
name: adding-settings
description: Use when adding or changing a user preference or a page of the Settings dialog in Trilium — a new option (`OptionDefinitions`, `defaultOptions`, `ALLOWED_OPTIONS`), deciding whether it is synced or per device, a JSON-valued option and its parser, reading and writing it with `useTriliumOption*`, a new settings page (`_options*` note in `hidden_subtree.ts`, `CONTENT_WIDGETS`/`OptionPages` in `ContentWidget.tsx`), the page's layout (`OptionsPageHeader`, `Card`, `OptionCardSection`), hiding a page per platform (`#electronOnly`, `#serverOnly`, `#notInStandalone`, `#beta`), linking to a page from elsewhere (`showOptions`, `RelatedSettings`), the settings search, or deciding whether a control belongs on a settings page or in the context it acts on. Covers the file chain, the traps already hit, and how to test each layer.
---

# Adding settings

A setting has two layers that are added separately: the **option** (a stored value, in core) and the **control** that edits it (on a settings page, in a menu, or both). An option needs no page; a page needs no new option.

## Where a control belongs

Decide this before writing anything. A control sits where it is used:

- **In the context it acts on** (a note's toolbar menu, a collection's properties) when it is tuned while working there and its effect shows at once: a note's paper, a pen's pressure sensitivity.
- **On a settings page** when it is set once and rarely touched: the writing hand, a color palette, a default.
- **Both** when it is set once but also adjusted on the spot: the pressure sensitivity and finger drawing of handwriting notes live in its ⋮ menu and in Settings → Handwriting, both bound to the same option.

A menu that gathers set-once preferences grows tall and slow to scan. Move them to a page and leave one menu item that opens it (see *Linking to a page*).

## Adding an option

Five steps, all required. Background: `docs/Developer Guide/Developer Guide/Concepts/Options/Creating a new option.md`.

1. **Type** — `OptionDefinitions` in `packages/commons/src/lib/options_interface.ts`, with a doc comment that says what the value holds and what an empty value means.
2. **Default** — `defaultOptions` in `packages/trilium-core/src/services/options_init.ts`. The value is always a **string** (`"true"`, `"60"`, `"{}"`, `""`).
3. **Allow writes** — `ALLOWED_OPTIONS` in `packages/trilium-core/src/routes/api/options.ts`. Without it, saving fails with *"Option 'X' is not allowed to be changed"*.
4. **Read and write** in the client with the hooks in `apps/client/src/widgets/react/hooks/options.ts`: `useTriliumOption` (string), `useTriliumOptionBool`, `useTriliumOptionInt`, `useTriliumOptionJson`, `useTriliumOptions` (several). Outside a component: `options.get(name)` from `services/options`.
5. **Document it for other programs**: a row in _Option reference_ of the database format guide in the Developer Guide, with the default value, the kind (synchronized or device), the meaning and the version since which the option exists, and the form of a JSON value under _Lists and objects_. A new default value or another meaning changes the row. Updating the guide in the same PR is a mandatory acceptance criterion: see the [index of the guide](../evolving-the-data-model/references/database-format-guide.md).

### Synced or per device

`isSynced` in the default entry decides it, and the choice is permanent for existing installs:

- **Per device** (`isSynced: false`) for what depends on the hardware or the screen: a pen's pressure sensitivity, finger drawing on a touch screen, a sidebar width.
- **Synced** (`isSynced: true`) for the user's preferences, which should follow them: a color palette, the writing hand, a default view.

Say which one in the option's doc comment.

### Values that are not plain strings

- **`useTriliumOptionInt` returns `NaN`** for an unset or unreadable value. Fall back explicitly: `Number.isFinite(saved) ? saved : DEFAULT`.
- **A JSON option gets a parser**: a pure exported function next to its hook (`parseInkSettings()` in `handwriting/InkRails.tsx`, `parseInkPalette()` in `handwriting/ink_palette.ts`), with its own spec. It keeps only the valid parts and falls back on damage.
- **Tell "unset" apart from "empty"**. Use `""` as the default for "never edited, use the built-in value", and keep `[]` or `{}` as a choice the user made. A parser that turns an emptied list back into the defaults makes items reappear as the last one is removed, and hides a real choice. Damage (unreadable JSON, a list without a single usable value) still falls back.
- **Write on commit, not on every change**. Each write is a request and a sync entry. A slider saves on release (`PreviewSlider` does), a text box on blur or Enter, a run of edits through a spaced update (`useInkSettings()`).

## Adding a settings page

1. **The page note** — an entry under `_options` in `buildHiddenSubtreeDefinition()`, `packages/trilium-core/src/services/hidden_subtree.ts`:
   ```ts
   { id: "_optionsHandwriting", title: t("hidden-subtree.handwriting-title"), type: "contentWidget", icon: "bx-pen" },
   ```
   Its position in the list is its position in the navigation; the entries are grouped under comments (Personalization, Content & editing, Integrations, …). The title key goes in `apps/server/src/assets/translations/en/server.json` under `hidden-subtree`. Labels restrict where the page is listed (`isOptionPageVisibleOnPlatform()` in `dialogs/OptionsDialog.tsx`): `#electronOnly`, `#serverOnly`, `#notInStandalone`; `#beta` adds a badge. The page stays reachable directly, so a restricted page renders a placeholder where it does not apply (see `desktop.tsx`).
2. **The page map** — in `apps/client/src/widgets/type_widgets/ContentWidget.tsx`, add the id to the `OptionPages` union and the component to `CONTENT_WIDGETS`.
3. **The component** — `apps/client/src/widgets/type_widgets/options/<name>.tsx`, with its spec and, if needed, its CSS file:
   ```tsx
   export default function HandwritingSettings() {
       const [ fingerDrawing, setFingerDrawing ] = useTriliumOptionBool("handwritingFingerDrawing");
       return (
           <>
               <OptionsPageHeader helpUrl="BJCquOdYNvni" />
               <Card heading={t("handwriting_settings.writing")}>
                   <OptionCardSection
                       name="handwriting-finger-drawing"
                       label={t("handwriting.finger_drawing")}
                       description={t("handwriting_settings.finger_drawing_description")}
                   >
                       <FormToggle currentValue={fingerDrawing} onChange={setFingerDrawing} />
                   </OptionCardSection>
               </Card>
           </>
       );
   }
   ```

### Building blocks

- **`OptionsPageHeader`** shows the page's title and icon from its note. `helpUrl` is the `noteId` of its User Guide page (from that page's `!!!meta.json`) and adds a help button.
- **`Card`** (`widgets/react/Card.tsx`) groups related settings under a `heading` and an optional `description`. `actions` puts buttons in the heading, such as a reset.
- **`OptionCardSection`** is one setting: `label`, `description`, and the control as its child. `name` binds the label to a single control, so a click on the text operates it. The control sits beside the label; `stacked` puts it below for a control that needs the whole width, `inline` keeps it beside on a narrow card too. Without either, a wide control drops below the label on a narrow card by itself.
- Controls are the shared components of `widgets/react/` (`FormToggle`, `FormSelect`, `FormTextBox`, `Slider`, `PreviewSlider`, `ColorPicker`, …) and `ValuesInput` (`widgets/attribute_widgets/values_input.tsx`) for a list of values, colors included. See the catalogue in the **`building-client-ui`** skill.
- A description of two lines is one string with `\n`, shown with `white-space: pre-line` on a class passed to the `OptionCardSection`.
- `OptionsSection`/`OptionsRow` in `options/components/` are the older layout. New pages use `Card` and `OptionCardSection`, which the settings search understands.

### Keep the page light

Settings pages load lazily (`note_types.tsx` imports `ContentWidget` on demand), but the settings search renders **every** page in `CONTENT_WIDGETS` to filter them. Whatever a page imports loads with the whole dialog. A page that reuses a control of a feature imports it from a module of its own, not from the feature's toolbar or widget: `PressureSlider` was moved out of `HandwritingToolbar.tsx` for that.

## The settings search

`search_page.tsx` renders all pages under a `FilterProvider`. `Card` and `OptionCardSection` hide themselves unless their heading, label or description matches (`useFilterMatch()` reads strings and the text of JSX). Pass `filterExtraKeywords` for words a setting is found by but does not show. A control drawn outside them (a raw `<div>` of controls) never hides and never matches.

## Linking to a page

- From a menu or a button: `appContext.triggerCommand("showOptions", { section: "_optionsHandwriting" })`. In a menu the item is a noun with a cog icon, *Handwriting settings*, as an item that opens a place; some older ones still read *Configure code notes...*.
- From another settings page: `RelatedSettings` with `targetPage`.
- In the User Guide: `<a class="reference-link" href="…/Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Handwriting_`.

## Strings

- Labels and descriptions go in `apps/client/src/translations/en/translation.json`, in a group of the feature (`handwriting_settings.*`); the page title in `server.json` (above). See the **`working-with-translations`** skill.
- A string with *color*, *center* and the like gets its British form in `en-GB` through `node .claude/skills/translating-locales/locale.mjs merge en-GB client <file>`. **The merge replaces a whole group**: build the file from the group as committed (`git show HEAD:apps/client/src/translations/en-GB/translation.json`) plus the new strings, or it silently drops the strings already there and reverts any rewording made since. Check `git diff` of `en-GB` after every merge.

## Testing

- **The page**: render it with `../../react/hooks/options` mocked to a store, as `options/desktop.spec.tsx` and `options/handwriting.spec.tsx` do, and `./components/OptionsPageHeader` stubbed. A toggle is `input.switch-toggle[id^='<name>-']` (its id is `<name>-<random>`) and fires on `input`; a slider commits on `change`.
- **A parser**: plain cases, including the unset value, damage, and an emptied value.
- **The hidden subtree** is core: run its spec on both runners, `pnpm --filter server test hidden_subtree.spec` and `pnpm --filter standalone test hidden_subtree.spec`.
- **A new option**: `pnpm --filter server test options` and the same for `standalone`.

## Checklist

- [ ] Option: type, default with `isSynced`, `ALLOWED_OPTIONS`; parser and spec for a non-trivial value.
- [ ] _Option reference_ of the database format guide has the option, with its version (mandatory).
- [ ] Control placed where it is used; a menu item opens the page if the setting moved there.
- [ ] Page: hidden-subtree entry and title, `OptionPages` and `CONTENT_WIDGETS`, header with `helpUrl`, `Card`/`OptionCardSection`, light imports.
- [ ] English strings, `en-GB` where the spelling differs, merged from the committed group.
- [ ] User Guide says where the setting is (`docs.mjs impact`, then `sync`), and a changelog entry.
- [ ] Specs for the page and the parser; core specs on both runners; `pnpm typecheck` once at the end.

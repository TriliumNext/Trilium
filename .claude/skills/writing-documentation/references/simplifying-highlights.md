# Simplifying the key highlights

How to shorten the highlights of a release and make them read as if a person wrote them. Load it
when writing a highlight, or when asked to trim, simplify or "declaudify" the release note. The
second pass (plain wording) also applies to every other changelog entry and to the overview.

Do the passes in order and separately. Wording that is polished first gets cut later, and a sentence
is hard to judge for content and for style at the same time.

1. [Look at the whole set](#1-look-at-the-whole-set)
2. [First pass: cut](#2-first-pass-cut)
3. [Second pass: plain wording](#3-second-pass-plain-wording)
4. [Check the result](#4-check-the-result)

## 1. Look at the whole set

Render the note as users will see it, into the scratchpad, and read all the highlights in a row:

```sh
pnpm --silent chore:release-notes unreleased > <scratchpad>/unreleased.md
```

Decide which entries are highlights at all before editing any of them. A highlight is a feature that
somebody would upgrade for, or tell a friend about. These are improvements instead
(`type: improvement`, with an `area` and without `title`):

- A better version of something that exists, such as a new toolbar or a faster map. After v0.108.1 the
  canvas toolbar (280 words) and the faster note maps (270 words) became improvements of one sentence
  and three or four points.
- A feature for a few users that a single sentence explains.

Propose a downgrade to the maintainer rather than deciding it. Aim for five to eight highlights.
Related ones go next to each other, such as Reminders after Notifications (see _Order and pictures_
in `changelog-entries.md`).

## 2. First pass: cut

A highlight answers three questions, and nothing else:

1. **What can I do now?** One or two sentences.
2. **Where do I find it?** The name of the menu item or settings page, once.
3. **What else would make me try it, or stop me?** One to three facts, such as "it works offline" or
   "it was experimental before".

Go through the old text sentence by sentence and ask: _would somebody who has never used this feature
miss it?_ If only a person who already uses the feature would, it belongs in the User Guide.

| Found in the text | What to do |
|---|---|
| Label syntax, search functions, script or ETAPI calls | Cut |
| Menu contents, button positions, the settings of a page | Cut; keep the one place to start from |
| A second and third way to do the same thing | Keep the most common one |
| Exceptions and special cases ("on a phone-sized screen it also…") | Cut |
| A long list (48 languages) | Give the number |
| A small fix or a side effect | Move to an entry of its own, or cut |
| Something that belongs to another highlight | Move it there: the due notifications of tasks went from Reminders to Task List |
| Something lost, renamed or needing action | Move to a `compatibility` entry, never just cut |
| How it was built, how it compares with the old code | Cut |

**Before a detail goes, check that the User Guide has it.** Search for the literal label, option or
command, not for the topic: `node .claude/skills/writing-documentation/docs.mjs find --content "<term>"`. If
no page has it, add it to the page, or to a `compatibility` entry when users lose something.

The result is 50 to 85 words in one to three short paragraphs. The linter's limit of 100 is a
ceiling, not a target. Don't reach it by joining sentences with commas: remove facts.

## 3. Second pass: plain wording

Now read each sentence aloud. If you would not say it to a user who asks "what's new?", rewrite it.
Don't swap single words inside a sentence that has one of these problems. State its fact again from
the start: who does what, and where.

| Pattern | Example | Write instead |
|---|---|---|
| **A thing acts like a person** | Any note can now remind you | You can now set reminders on any note |
| | A task manager or an email can now link to a note | You can link to a note from other applications, such as a task manager or an email |
| | A block can sit in a resizable box | A block can be shown in a resizable box |
| **A figurative verb** | The map copes with large knowledge bases | Large maps open in a few seconds |
| | Notifications can reach you outside Trilium | Notifications can be forwarded by email |
| | The ink follows the pen as closely as… | Writing has as little delay as… |
| **A closing clause that sells the benefit** ("so your…", "making it…", "letting you…") | It is set for each device, so your other screens keep their look | The setting applies only to the current device |
| **A vague noun for an action** | An answer on one device syncs to the others | Dismissing or snoozing one on a device does the same on the others after a sync |
| **Several features in one sentence** | Each block can have its own word wrap, line numbers and tab width, be read-only, or sit in a box | Two sentences: the settings of a block, then what else can be done with it |
| **Three examples by reflex** | a task manager, a document or an email | One or two examples |
| **A contrast nobody asked about** ("not just X but Y", "X, not Y") | It is not just a list, but a full collection | It is a collection |
| **Praise and filler** ("seamlessly", "powerful", "simply", "whole new", "of their own") | | Delete the word |
| **A dash or a colon that sets up a reveal** | One thing stands out: speed | State the fact |
| **Different names for one thing** (alert, notice, notification) | | The name in the interface, every time |

What is _not_ a problem: Trilium or a menu item as the subject of something it literally does
("Trilium shows a notification when a task is due"), a repeated word, a short flat sentence, or two
sentences where one clever one would fit. Plain text is a little repetitive. Don't polish that away.

Then read the first sentences of all the highlights together, and the last ones. Seven texts that
all open with "The new X…" or all close on a benefit sound generated even when each one is fine.

## 4. Check the result

- **No fact changed.** Compare every sentence with the User Guide page. Rewording drifts: "forwards
  the important ones" is not "forwards all of them".
- **Nothing important was lost.** List what was cut and tell the maintainer, with the word counts
  before and after, so that they can bring something back.
- **Not too short.** If a reader can't tell what the feature is without the link, a sentence is
  missing.
- `pnpm changelog:lint` passes. Render the note again and read it once from start to end.

## A complete example

**Before**, 200 words, from the E-ink highlight of the release after v0.108.1:

> Trilium now has dedicated support for e-paper screens, from e-ink monitors to Onyx Boox tablets,
> where writing by hand in a handwriting note feels like the tablet's own notes app.
>
> The new _E-ink mode_ of the Appearance settings shows a plain white theme with black edges and turns
> off transitions, animations, shadows and background effects. It is set for each device, so your other
> screens keep their look. On a phone-sized screen it also turns off the swipe from the left edge that
> opens the note tree, so a hand resting on the screen while you write no longer opens it; the _Note
> tree_ button still does.
>
> On an Onyx Boox tablet, the mobile app goes further:
>
> *   It starts with E-ink mode on.
> *   The tablet draws the ink of a handwriting note while you write, so the ink follows the pen as
>     closely as in Boox's own notes app.
> *   The page-turn buttons go to the previous and next page of a handwriting note instead of changing
>     the volume.
>
> Highlights in handwriting notes are also stronger and leave the writing under them in its own color,
> as in Boox's notes app, so they stay visible on e-ink screens.

**After the first pass**, 74 words. The introduction repeated the rest, the swipe is a special case,
who draws the ink is how it was built, and the highlighter is a small change of its own:

> The new _E-ink mode_ of the Appearance settings shows a plain white theme with black edges, without
> animations or shadows. It is set for each device, so your other screens keep their look.
>
> On an Onyx Boox tablet, the mobile app starts in this mode, and the ink of a handwriting note follows
> the pen as closely as in the tablet's own notes app. The page-turn buttons switch between the pages
> of the note.

**After the second pass.** It is about as long, but "keep their look" and "follows the pen" are gone,
and each sentence states one thing that the user can check:

> The Appearance settings have a new _E-ink mode_, with a plain white theme, black edges, and no
> animations or shadows. The setting applies only to the current device.
>
> On Onyx Boox tablets, the mobile app turns this mode on by default. Writing in a handwriting note has
> as little delay as in the tablet's own notes app, and the page-turn buttons change the page of the
> note.

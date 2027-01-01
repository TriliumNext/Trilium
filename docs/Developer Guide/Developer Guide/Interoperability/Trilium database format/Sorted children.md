# Sorted children
When a note has the label `sorted`, Trilium sorts its children, and writes the result into the [`notePosition`](Notes%20and%20branches.md?bookmark=the-order-of-children) of their branches. A reader only needs these positions.

A writer computes the order itself when it adds a child, renames one, changes the prefix of its branch or changes a label that counts for the order. With `sortFoldersFirst` or the criterion `folders`, it also does this when a child gets its first child or loses its last one. Trilium sorts only after such a change in Trilium itself. It doesn't sort when it starts, nor after a change of the content of a child. Until the next change, the user sees the positions that the program wrote.

| Label | Belongs to | Value |
| --- | --- | --- |
| `sorted` | The parent | The [criteria](#sort-criteria). An empty value means by title, and `off`, only in lower case, means that the children aren't sorted. |
| `sortDirection` | The parent | `desc` in upper or lower case: descending. Any other value, such as `asc`: ascending, as without the label. |
| `sortFoldersFirst` | The parent | A [flag](Attributes.md?bookmark=values). Children that have children themselves come first, or last when the direction is descending. |
| `sortNatural` | The parent | A flag. Trilium compares numbers by their value, and text by the rules of a language. |
| `sortLocale` | The parent | The language for `sortNatural`, as a BCP 47 tag such as `de`. With an invalid tag, Trilium doesn't sort the children. |
| `top` | A child | Any text. The child comes before all others. Several such children are sorted by this value, ascending. |
| `bottom` | A child | Any text. The child comes after all others. Several such children are sorted by this value, descending. |

An inheritable `sorted` applies to every note below, and `#sorted=off` on one of these notes leaves its children unsorted. The value `false` doesn't switch `sorted` off. The other four labels of the parent can be inherited too: an inheritable `#sortDirection` of a note above counts for every note below.

## Sort criteria

| Value of `sorted` | Order of the children |
| --- | --- |
| Empty, or `title` | By title |
| `dateCreated`, `dateModified` | By a date of the note |
| `priority`, or `#priority` | By the label `priority` |
| `title desc` | By title, descending |
| `#priority desc, #dueDate` | By the label `priority`, descending. Children with the same priority are sorted by the label `dueDate`. |
| `#archived last, title` | The children with the label `archived` after all others, and each of the two groups by title |

*   Criteria are separated by commas. Spaces around a criterion have no meaning.
*   The name of a label starts with `#`. A name without `#` is a property: `title`, `dateCreated`, `dateModified` or `folders`. A property with another name has no effect.
*   There is one exception. When the whole value is a single name without `#`, it is the name of a label, unless it is `title`, `dateCreated` or `dateModified`. So `priority` means `#priority`, and `folders` means `#folders`. In `priority desc`, which isn't a single name, the criterion has no effect. For this reason, a writer always writes the `#` of a label.
*   After a name, `asc` or `desc` gives the direction of this criterion. A criterion without them has the direction of `sortDirection`.
*   With `first` or `last` instead, only the presence of the label counts, and not its value. The children that have it come before or after the others.
*   A criterion with another word after the name, or with more than one word, has no effect.
*   `folders` groups the children. The ones that have children themselves come first, except with `folders last`.
*   Names of labels and properties are case-sensitive. The words `asc`, `desc`, `first` and `last` can be in upper or lower case.

## Comparing two children

Trilium goes through these criteria until one of them gives a difference:

1.  `#top asc`, unless `sorted` names `#top` itself.
2.  `#bottom last`, and then `#bottom desc`, unless `sorted` names `#bottom` itself.
3.  If `sortFoldersFirst` is on, and `sorted` doesn't name `folders`: `folders first`, or `folders last` when the direction is descending. If `sorted` names `#top` or `#bottom`, this criterion comes later: directly after the last criterion of `sorted` that names one of them.
4.  The criteria of `sorted`.
5.  `title`, in the direction of `sortDirection`.

Children that are still equal keep the order that they had. For each criterion, a child has a value, or it has none:

| Criterion | Value |
| --- | --- |
| `#name` | The value of its label `name`, own or inherited. An empty value is a value. |
| `title` | Its title. If the branch has a prefix, the prefix, a space, a `-`, a space and the title. |
| `dateCreated`, `dateModified` | The text in this column of `notes` |
| `folders` | An empty string for a child that has children, otherwise none |

*   A child without a value comes after the children that have one, in both directions. Two children without a value are equal here.
*   Trilium converts both values to lower case, and compares their UTF-16 code units. So `10` comes before `9`, and `z` before `é`.
*   With `sortNatural`, it compares them with the Unicode collation of the language in `sortLocale`: it ignores accents and case, and reads digits as numbers. So `9` comes before `10`, and `é` between `d` and `f`. Without `sortLocale`, it uses the language of the system on which it runs.
*   For a [protected](Protected%20notes.md) child, the decrypted title counts. While the user doesn't have the protected notes unlocked, Trilium compares the encrypted titles, so the order of these children is then arbitrary.

The first child gets the position 10, and each following one 10 more. `_hidden` always comes last, with its position `999999999`.

The note in this example has `#sorted="#rating desc, title"` and `#sortFoldersFirst`:

| Position | Title | Labels | Reason |
| --- | --- | --- | --- |
| 10 | Index | `#top` | The empty value is less than `2`. |
| 20 | Zebra | `#top=2` |  |
| 30 | Series | `#rating=1` | It has children itself. |
| 40 | Novels | `#rating=3` |  |
| 50 | atlas | `#rating=2` | The rating is the same as in the next row, so the titles are compared. |
| 60 | Biography | `#rating=2` |  |
| 70 | Cookbook | `#rating=10` | As text, `10` is less than `2`. |
| 80 | Drafts | None | No rating |
| 90 | Archive | `#bottom` |  |

## Adding a child to a sorted note

When you add one child, you don't have to change the other positions. Any integer that gives the right order can be used. If no integer is free between the two neighbors, give all the children new positions, and write [one entity change for the parent](Entity%20changes.md?bookmark=the-order-of-children).
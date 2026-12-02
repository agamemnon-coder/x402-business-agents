# Tests of the documentation: check the fact, not the wording

A doc test is there so a reader is never told something untrue: a figure that is not its record's, a link that leads
nowhere, a sandbox run presented as live, a planned feature presented as done. It is not there to freeze a sentence. A
test that pins a whole sentence, a line number or "the Nth heading" fails when someone rewords a doc correctly. The
author then edits the test to follow the doc, and that edit checks nothing.

## The rule

Write a doc test so it fails when the doc says something false, and passes when the doc says the same true thing in
other words or in another place on the page.

| Pin this | Not this |
|---|---|
| The figure equals its record: read the JSON and compare the number | The sentence the figure sits in |
| The link resolves: the file exists, and its `#anchor` is a heading in it | The link's text |
| The honesty label (test money, sandbox, simulated, planned, not done) is in the right section or on the right line | The words around the label |
| A block comes before or right after another: find each by what it is, then compare positions | `lines[12]`, `slice(13, 17)`, `indexOf(...) === 4` |
| A heading exists, found by its anchor | "the third `##` is …" |
| A set of items, each with its record, in any order where order carries no meaning | A hand-kept, ordered list that every new item edits |

Words can still be pinned when the words are the fact: an honesty label, a legal statement, a figure, a name, or a line
whose single source is in the code (for example `README_WHAT` and `HERO` in `src/config/brand.ts`, which Home and the
README both show). Pin the constant, not a copy of its text.

Word and line caps (`toBeLessThanOrEqual(...)` on a page's length) are the owner's choices. Leave them as they are; do
not raise one to make a test pass without the owner.

## Helpers

`test/support/docFacts.ts` finds blocks by what they are, not where they are: `lineOf` (the one line that is exactly
this), `lineStarting`, `nextNonBlank` (the block right under another, blank lines ignored), `inOrder`, `centredTop`,
`tableFrom`, `sectionOf`, `badgesOn` and `shieldsText` (a badge's name, link, label, message and colour), `anchorsOf`
and `linkResolves`. Each fails with the text it looked for when the block is missing or not unique.

## Example 1: a badge's figure, not its URL

Before, each figure badge was pinned as its whole URL, colour included. When the owner changed the badge colours, four
assertions had to change although every figure was still right.

```ts
// Before
expect(qualityLine).toContain(`(https://img.shields.io/badge/${enc("tests, last full run")}-${enc(`${summary.passed} passing`)}-15803d?style=flat-square&labelColor=0b1730)](docs/assets/test-summary.json)`);

// After: what the badge says is its record's, and it links its record. The colour is checked once, per group.
expect(figure("Tests: from docs/assets/test-summary.json")).toEqual({ label: "tests, last full run", message: `${summary.passed} passing`, href: "docs/assets/test-summary.json" });
```

It still fails when the count on the badge is not the last full run's, when the badge links another file, or when the
badge is gone. A wrong colour fails the colour test (`test/readme-badges.test.ts`, one colour per group).

## Example 2: an order of blocks, not line numbers

Before, the README's first screen was pinned line by line (`lines.slice(0, 18 + k)`, `lines[18 + k]`). Each time the
contents block moved, every line below it shifted, and three tests had to be edited.

```ts
// After: each block found by what it is, the story in this order inside the centred top, and nothing unknown in it.
const top = centredTop(lines);
const story = [mark, lineOf(lines, `# Purser · ${HERO}`), ciRow, pitch, qualityRow, lineOf(lines, readmeDemoLine()), lineOf(lines, pictures), lineOf(lines, links)];
expect(inOrder([top.start, ...story, top.end])).toBe(true);
expect(lines.slice(top.start + 1, top.end).filter((l) => l.trim() && !known.has(l))).toEqual([]);
```

It still fails when a block is missing, when the demo or the steps leave the first screen, when the pitch and the badges
swap, or when a paragraph nobody checked is added to the first screen. It passes when the contents block moves within
the first screen, or a blank line is added.

## Before you change a doc test

1. Name the regression the assertion catches: what false or missing thing would a reader see?
2. Write the check of that, from the record, the link or the label, not from the sentence.
3. Break the doc on purpose (a wrong figure, a dropped label, a moved block) and see the test fail; put the doc back.
4. Leave tests of code behaviour, security, money, signatures and integrity hashes as they are: they pin exact values
   on purpose.

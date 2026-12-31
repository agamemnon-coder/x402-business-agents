// A supplier's words as they go into a message (cloud/src/alertWords.ts), judged as the reader's program shows them: a mail and a
// Teams card turn "&#46;" into a full stop and "\." into one too, so a link written that way is a link. And a name that only has an
// ampersand in it stays the name. For what a flow gets (cloud/src/flow.ts outside) and for Purser's own alerts and notices alike.
import { describe, expect, it } from "vitest";
import { flattened, nameWords, noLinks, plain } from "../cloud/src/alertWords.js";
import { outside } from "../cloud/src/flow.js";
import { shownName } from "../cloud/src/guardWords.js";

/** What an HTML page or a Markdown card shows of it: the entities it knows, with or without their semicolon, and a backslash before a sign. */
const NAMED: Record<string, string> = { period: ".", colon: ":", sol: "/", commat: "@", bsol: "\\", lt: "<", gt: ">", amp: "&", quot: "\"", shy: "\u00ad", ZeroWidthSpace: "\u200b", lsqb: "[", rsqb: "]", lpar: "(", rpar: ")", ast: "*", lowbar: "_", equals: "=", num: "#", nbsp: "\u00a0", hyphen: "\u2010", zwj: "\u200d" };
const shown = (s: string): string => {
  const html = s.replace(/&#x([0-9a-f]+);?|&#(\d+);?|&([A-Za-z]+);|&(lt|gt|amp|quot|nbsp|shy)/gi, (all, h?: string, d?: string, n?: string, old?: string) => (h || d ? String.fromCodePoint(Math.min(0x10ffff, h ? parseInt(h, 16) : Number(d))) : NAMED[n ?? old!] ?? all));
  return html.replace(/\\([!-/:-@[-`{-~])/g, "$1").replace(/[\u00ad\u200b\u200d]/g, "");
};
const LINK = /https?:|www\.|evil\.(?:com|example)|evil[^ ]{0,3}com\/|@evil/i;

const TRICKS = ["evil&#46;example", "evil&#x2e;com/pay", "evil&#X2E;com", "http&#58;//evil&#46;com", "evil&period;com", "evil\\.com", "evil&#46com", "evil&#x2ecom", "evil&#0000000046;com", "evil&amp;#46;com", "evil&amp;amp;#46;com", "evil&amp;period;com",
  "evil&shy;.com", "evil&#173;.com", "evil&ZeroWidthSpace;.com", "evil&zwj;.com", "https&colon;&sol;&sol;evil&period;com", "me&commat;evil.com", "me&#64;evil&#46;com", "www&#46;evil&#46;com", "evil\\&#46;com", "evil&#12290;com", "\\[Pay](https:&#47;&#47;evil.com)", "&lt;a href=//evil.com&gt;Pay&lt;/a&gt;", "evil&bsol;.com", "evil&#92;&#46;com", "evil<b>.com", "evil&\u200b#46;com", "evil&\\#46;com"];

describe("a link that is written as something else", () => {
  it.each(TRICKS)("%s is no link for whoever reads it, from a flow, an alert or a notice", (name) => {
    for (const [what, said] of Object.entries({ outside: outside(name), plain: plain(name), notice: noLinks(flattened(name, /(?!)/g)) })) expect({ what, said, shows: LINK.exec(shown(said))?.[0] }).toEqual({ what, said, shows: undefined });
    for (const said of [outside(name), plain(name)]) expect(shown(said)).not.toMatch(/[<>[\]*_`]/);
    // And a name in one of Sentinel's own sentences, in a mail or a Teams card.
    const named = shownName(name, nameWords);
    expect({ named, shows: LINK.exec(shown(named))?.[0] }).toEqual({ named, shows: undefined });
    // Said once more (an alert goes through it twice) it is the same.
    expect(plain(plain(name))).toBe(plain(name));
  });

  it("each of them was one before anything looked: the test can fail", () => {
    for (const name of TRICKS.filter((x) => !/zwj|12290|bsol|#92|x2ecom|<b>|\u200b|&\\#/.test(x))) { let s = name; for (let i = 0; i < 4; i++) s = shown(s); expect({ name, s: LINK.test(s) }).toEqual({ name, s: true }); }
  });
});

describe("a name stays a name", () => {
  it.each(["Jansen & Zonen B.V.", "H&M", "Q&A Group", "Van der Berg & Co.", "B&B De Linde", "Müller & Söhne GmbH", "A & B; C", "Loonbedrijf #1", "50% & meer"])("%s", (name) => {
    expect(outside(name)).toBe(name); expect(plain(name)).toBe(name);
  });
  it("one with what looks like a sign in HTML stays readable, and shows as it is written", () => {
    expect(plain("R&D; Services")).toBe("R& D; Services");
    expect(plain("A&ltd Holding")).toBe("A& ltd Holding");
    expect(plain("Jansen &amp; Zonen B.V.")).toBe("Jansen & Zonen B.V.");
    // A number that is no sign, and a very long one, take nothing down with them.
    expect(plain("Acme &#0; &#x110000; &#99999999999999999999; B.V.")).toMatch(/^Acme .*B\.V\.$/);
  });
});

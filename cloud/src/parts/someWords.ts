// A part of a table of words (docs/portal-parts.md): the few the portal's first script needs stand in a table of their own,
// so that the rest of them loads with the screen that shows them.
type Table = { readonly en: Readonly<Record<string, string>>; readonly nl: Readonly<Record<string, string>> };
/** The words of `t` whose key `keep` takes, in both languages. */
export const someWords = (t: Table, keep: (key: string) => boolean): Table => {
  const of = (w: Readonly<Record<string, string>>) => Object.fromEntries(Object.entries(w).filter(([k]) => keep(k)));
  return { en: of(t.en), nl: of(t.nl) };
};

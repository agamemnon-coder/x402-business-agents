/** A page of ours without its one style sheet, so that a test reads the words and not the rules. */
export function withoutStyle(html: string): string {
  const from = html.indexOf("<style"), to = html.indexOf("</style>", from);
  return from < 0 || to < 0 ? html : html.slice(0, from) + html.slice(to + "</style>".length);
}

/** A page of Purser's own as it is outside its scripts: for a test that reads its words or looks for markup that should not be there. It cleans nothing for a browser. */
export function outsideScripts(html: string): string {
  const low = html.toLowerCase(), out: string[] = [];
  for (let at = 0; ;) {
    const from = low.indexOf("<script", at), end = from < 0 ? -1 : low.indexOf("</script", from);
    if (from < 0) { out.push(html.slice(at)); return out.join(""); }
    out.push(html.slice(at, from));
    if (end < 0) return out.join("");
    at = html.indexOf(">", end) + 1 || html.length;
  }
}

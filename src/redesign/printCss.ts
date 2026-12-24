// A page on paper (24 Dec 2026): what a printed page or a PDF of it needs, for the pages a buyer prints (/one-pager,
// /trust, /books, /pilot-scope). Always light, dark ink, no menu, no buttons and no way on: a paper has nothing to press.
// A heading stays with what follows it, and a row, a card or a figure is not cut in two.
export const PRINT_CSS = `@media print {
  @page { size: A4; margin: 14mm; }
  :root, :root:not([data-theme="light"]), :root[data-theme="dark"] { --bg: #ffffff; --surface: #ffffff; --sunken: #f1f4f5; --border: #b9c3c9; --line: #b9c3c9; --text: #0b1c2c; --muted: #2f4150; --faint: #2f4150; --accent: #00645e; --ok: #0b6b3c; --bad: #a32606; color-scheme: light; }
  html, body { background: #fff !important; color: var(--text) !important; }
  header.top, section.end, footer.foot, a.skip, .noprint, main .btn, main button { display: none !important; }
  main, main .wrap { max-width: none !important; margin: 0 !important; padding: 0 !important; }
  main a { color: var(--text) !important; }
  main :is(h1, h2, h3, h4, legend, summary, .sk-head) { break-after: avoid; }
  main :is(li, tr, figure, blockquote) { break-inside: avoid; }
  main p { orphans: 3; widows: 3; }
  main :is(section, .card) { min-height: 0 !important; }
  *, *::before, *::after { animation: none !important; transition: none !important; }
}`;

// A PDF whose page says far more than it draws: one font writes each "a" as 128 combining marks (its ToUnicode table),
// so a file of a few kB has a text layer of very many. Another font writes the lines after them as they are.
export const MARKS = "\u0301\u0316";

export function marksPdf(marks: number, lines: string, unit = MARKS): Buffer {
  const each = unit.repeat(128 / unit.length), hex = [...each].map((c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join("");
  const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /M def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <61> <${hex}> endbfchar endcmap end end`;
  const plain = (s: string) => s.replace(/[\\()]/g, "\\$&");
  const page = `BT /F2 11 Tf 50 780 Td (${"a".repeat(Math.ceil(marks / 128))}) Tj ET BT /F1 11 Tf 50 740 Td 16 TL ${lines.split("\n").map((l) => `(${plain(l)}) Tj T*`).join(" ")} ET`;
  const stream = (s: string) => `<< /Length ${s.length} >>\nstream\n${s}\nendstream`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 7 0 R >>", stream(page), stream(cmap)];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => { const from = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return from; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((x) => `${String(x).padStart(10, "0")} 00000 n \n`).join("")}trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}

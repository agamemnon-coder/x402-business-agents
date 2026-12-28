/**
 * Text as text inside a page: in an element and in a quoted attribute alike. The one place this is written for the pages
 * the Workers serve (28 Dec 2026): it stood in some twenty files, and a copy that forgets a character is a way in.
 */
const AS: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (s: unknown): string => String(s).replace(/[&<>"']/g, (c) => AS[c]!);

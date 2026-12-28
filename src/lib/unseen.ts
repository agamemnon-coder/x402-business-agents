// Characters a person does not see: the one list for every place that shows a name before someone signs or agrees (an
// agent's payee, the approval screen, a client asking for access) and for the screen on incoming documents. It is
// Unicode's own property for "draws nothing" (Default_Ignorable_Code_Point), so a character added to Unicode is on it
// without anyone here knowing it, and the few that draw nothing without having it: the interlinear marks, the empty
// Braille pattern, an empty note head, and the joiners of Egyptian and Khitan signs. No import: the pages carry the two classes in their own script.

/** Characters that change the direction text is drawn in: "\u202Emoc.elpmaxe" reads as "example.com". Inside [ ], flag u or v. */
export const DIRECTION_CLASS = "\\u061C\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069";
/** Characters that draw nothing, directions among them. Inside [ ], flag u or v. */
export const UNSEEN_CLASS = "\\p{Default_Ignorable_Code_Point}\\u{16FE4}\\uFFF9-\\uFFFB\\u2800\\u{1D159}\\u{13430}-\\u{1343F}";
/** Characters without a meaning of their own (private use, not assigned, half of a pair): a font may draw nothing. Never in a name; a PDF's own bullets are among them, so the screen on documents leaves them. */
export const UNKNOWN_CLASS = "\\p{Co}\\p{Cn}\\p{Cs}";

const UNSEEN = new RegExp(`[${UNSEEN_CLASS}${UNKNOWN_CLASS}\\p{Cc}\\u2028\\u2029]`, "u");
const UNSEEN_ALL = new RegExp(UNSEEN.source, "gu");

/** Whether a name reads as it is: nothing unseen in it, only single plain spaces between words, and at least one letter or digit. */
export const readsAsWritten = (name: string): boolean => !UNSEEN.test(name) && !/^ | $| {2}|(?! )\p{Zs}/u.test(name) && /[\p{L}\p{N}]/u.test(name);

/** Text for a line on a page: what no one would see is taken out. */
export const withoutUnseen = (text: string): string => text.replace(UNSEEN_ALL, "");

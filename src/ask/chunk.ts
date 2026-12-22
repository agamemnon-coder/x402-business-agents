// One piece of the answer pack (./pack.ts), on its own: the Workers that read the pack need its shape, not the page code it
// is made from.
/** One passage: where it is from (the file and its heading), its link, and its text, cleaned. */
export interface AskChunk { id: number; doc: string; title: string; url: string; text: string }

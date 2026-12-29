// pdfkit as ../src/engine/hostWorker.ts imports it. It asks the browser build, which the Worker bundles, to register its
// standard fonts; Node's build carries them and has no such function, so here there is nothing to do.
// ./register.ts puts this file in pdfkit's place for that one importer.
export { default } from "pdfkit";
export const registerStdFonts = (): void => undefined;

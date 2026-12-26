// The words for a key whose model the FIDO Alliance reports unsafe (src/passkey/modelStatus.ts says when), in English and Dutch.
// A file of its own so the console's Dutch (cloud/src/consoleNl.ts) reaches nothing of the engine.
export const MODEL_STOPPED = {
  en: "The FIDO Alliance reports this kind of key as unsafe, so it approves nothing any more. Use another key, or add a new one. In Purser Cloud, Settings says how (If a passkey or a person is lost).",
  nl: "De FIDO Alliance meldt dat deze soort sleutel onveilig is, dus hij keurt niets meer goed. Gebruik een andere sleutel of voeg een nieuwe toe. In Purser Cloud staat bij Instellingen hoe (Als een passkey of een persoon wegvalt).",
} as const;

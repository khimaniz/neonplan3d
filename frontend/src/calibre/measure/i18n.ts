// Calibre fork: the measure module's own texts (upstream's i18n files stay untouched).

const TEXTS = {
  en: {
    inside: "Measured inside",
    estimated: "estimated",
    measured: "measured",
    clear: "Make estimated again (the plan stays as it is)",
    hint: "Type the wall's real length, face to face inside the room. It is locked and the plan adjusts to fit.",
    conflict: "Measurements disagree: {got} instead of {wanted}",
    lock: "Measured wall",
  },
  de: {
    inside: "Innen gemessen",
    estimated: "geschätzt",
    measured: "gemessen",
    clear: "Wieder schätzen (der Plan bleibt, wie er ist)",
    hint: "Die echte Länge der Wand eingeben, innen von Fläche zu Fläche. Sie wird festgehalten und der Plan passt sich an.",
    conflict: "Maße widersprechen sich: {got} statt {wanted}",
    lock: "Gemessene Wand",
  },
} as const;

export type MeasureText = keyof (typeof TEXTS)["en"];

export function mt(lang: string | undefined, key: MeasureText, vars: Record<string, string> = {}): string {
  const table = (lang ?? "en").startsWith("de") ? TEXTS.de : TEXTS.en;
  return table[key].replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");
}

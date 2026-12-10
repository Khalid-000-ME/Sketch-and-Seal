/** Tiny per-language profanity list (toggle in settings). Replace matches with asterisks. */
const LISTS: Record<string, string[]> = {
  en: ["fuck", "shit", "bitch", "asshole", "bastard", "dick", "cunt", "slut", "whore", "fag", "nigger", "retard"],
};
export function filterProfanity(text: string, lang = "en"): string {
  let out = text;
  for (const w of LISTS[lang] ?? LISTS.en) out = out.replace(new RegExp(w, "gi"), (m) => "*".repeat(m.length));
  return out;
}

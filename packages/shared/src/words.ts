import { normalize, MAX_CHARS } from "./normalize";

/**
 * Curated on-chain list (strictVerify mode, PRD §8.6). Exactly 64 entries so the contract can use
 * FHE.randEuint16(64) (bounded randomness requires a power of two). Order == on-chain word id.
 * Every entry is already normalized and ≤ MAX_CHARS long.
 */
export const WORDS_EN: readonly string[] = [
  "apple", "banana", "castle", "dragon", "guitar", "pizza", "rocket", "turtle",
  "umbrella", "volcano", "window", "zebra", "anchor", "balloon", "candle", "dolphin",
  "feather", "giraffe", "hammer", "igloo", "jellyfish", "kite", "lighthouse", "mushroom",
  "octopus", "penguin", "rainbow", "snowman", "tornado", "unicorn", "waterfall", "cactus",
  "ice cream", "hot dog", "t-shirt", "fire truck", "pirate ship", "light bulb", "spider web", "tree house",
  "bicycle", "camera", "diamond", "envelope", "flamingo", "ghost", "helicopter", "island",
  "ladder", "magnet", "necklace", "owl", "parachute", "robot", "scissors", "telescope",
  "toothbrush", "violin", "whale", "yo-yo", "sandwich", "pumpkin", "crown", "bridge",
];

export const WORD_LISTS: Record<string, readonly string[]> = { en: WORDS_EN };
export const LANGUAGES: { code: string; label: string }[] = [{ code: "en", label: "English" }];

for (const w of WORDS_EN) {
  if (normalize(w) !== w || w.length > MAX_CHARS) throw new Error(`bad list word ${w}`);
}
if (WORDS_EN.length !== 64) throw new Error("list must have 64 words");

/** Map a guess to its list id, or -1. */
export function wordIdOf(lang: string, text: string): number {
  return (WORD_LISTS[lang] ?? WORDS_EN).indexOf(normalize(text));
}

/** Simple version hash (FNV-1a) — published on-chain as WordBank.listHash so client & chain agree. */
export function listHash(words: readonly string[]): string {
  let h = 0x811c9dc5;
  for (const ch of words.join(",")) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

const ADJ = ["Happy", "Sneaky", "Brave", "Fuzzy", "Quick", "Lazy", "Shiny", "Witty", "Bouncy", "Sleepy", "Jolly", "Cosmic"];
const NOUN = ["Otter", "Panda", "Pickle", "Comet", "Noodle", "Pebble", "Badger", "Muffin", "Walrus", "Taco", "Koala", "Pixel"];
export function randomName(): string {
  return ADJ[Math.floor(Math.random() * ADJ.length)] + NOUN[Math.floor(Math.random() * NOUN.length)];
}

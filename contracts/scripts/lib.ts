import { ethers } from "ethers";
import { WORDS_EN, encodeChars, lengthPattern, patternToBytes32, listHash, MAX_CHARS } from "../shared";

export const LANG_EN = ethers.encodeBytes32String("en").slice(0, 18); // bytes8

export function wordBankPayload(words: readonly string[] = WORDS_EN) {
  const patterns: string[] = [];
  const packed: string[] = [];
  const lens: number[] = [];
  const patIdx: number[] = [];
  for (const w of words) {
    const p = lengthPattern(w);
    if (!patterns.includes(p)) patterns.push(p);
    const codes = encodeChars(w, MAX_CHARS);
    packed.push("0x" + codes.map((c) => c.toString(16).padStart(2, "0")).join("").padEnd(64, "0"));
    lens.push(w.length);
    patIdx.push(patterns.indexOf(p));
  }
  return {
    patterns: patterns.map(patternToBytes32),
    packed,
    lens,
    patIdx,
    hash: ethers.zeroPadValue("0x" + listHash(words), 32),
  };
}

/** Load + seal a language into a deployed WordBank. */
export async function seedWordBank(bank: any, words: readonly string[] = WORDS_EN, lang = LANG_EN) {
  const p = wordBankPayload(words);
  await (await bank.addPatterns(lang, p.patterns)).wait();
  for (let i = 0; i < p.packed.length; i += 32) {
    await (await bank.addWords(lang, p.packed.slice(i, i + 32), p.lens.slice(i, i + 32), p.patIdx.slice(i, i + 32))).wait();
  }
  await (await bank.seal(lang, p.hash)).wait();
}

export function defaultSettings(over: Partial<Record<string, unknown>> = {}) {
  return {
    maxPlayers: 8,
    language: LANG_EN,
    drawTime: 80,
    rounds: 2,
    wordChoices: 3,
    hints: 2,
    hiddenMode: false,
    isPrivate: true,
    onchainVotekick: true,
    ...over,
  };
}

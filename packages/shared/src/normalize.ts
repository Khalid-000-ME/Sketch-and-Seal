/**
 * Word normalization + char codec. MUST stay byte-identical with the contract docs
 * (contracts/contracts/WordCodec.sol comments) and the on-chain WordBank.
 *
 * Rules: lowercase, strip accents (é→e), drop chars outside a–z / space / hyphen,
 * collapse runs of spaces, trim.
 * Codes: a–z = 1–26, space = 27, hyphen = 28, padding = 0.
 */
export const MAX_CHARS = 16; // on-chain char array length (PRD says ≤32; we cap at 16 to bound FHE cost)
export const CODE_SPACE = 27;
export const CODE_HYPHEN = 28;
export const GUESS_SENTINEL_ID = 0xffff;

export function normalize(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z \-]/g, "")
    .replace(/ +/g, " ")
    .trim();
}

export function charCode(ch: string): number {
  if (ch === " ") return CODE_SPACE;
  if (ch === "-") return CODE_HYPHEN;
  const c = ch.charCodeAt(0) - 96;
  if (c < 1 || c > 26) throw new Error(`invalid char ${ch}`);
  return c;
}

export function codeChar(code: number): string {
  if (code === CODE_SPACE) return " ";
  if (code === CODE_HYPHEN) return "-";
  if (code >= 1 && code <= 26) return String.fromCharCode(96 + code);
  return "";
}

/** Encode a normalized word into exactly MAX_CHARS codes (0-padded). */
export function encodeChars(word: string, len = MAX_CHARS): number[] {
  const out = new Array(len).fill(0);
  const w = normalize(word);
  for (let i = 0; i < Math.min(w.length, len); i++) out[i] = charCode(w[i]);
  return out;
}

export function decodeChars(codes: number[]): string {
  return codes.map(codeChar).join("");
}

/**
 * Public length pattern, e.g. "ice cream" → "3 5", "t-shirt" → "1-5".
 * It's what the blanks show and what the contract stores publicly.
 */
export function lengthPattern(word: string): string {
  const w = normalize(word);
  return w.replace(/[a-z]+/g, (m) => String(m.length));
}

/** Blanks from a pattern + revealed letters: "_ _ _   _ _" style array (one entry per char). */
export function blanksFromPattern(pattern: string, revealed: Record<number, string> = {}): string[] {
  const out: string[] = [];
  for (const tok of pattern.split(/([ \-])/)) {
    if (tok === " " || tok === "-") out.push(tok);
    else if (tok) for (let i = 0; i < Number(tok); i++) out.push("_");
  }
  return out.map((c, i) => (c === "_" && revealed[i] ? revealed[i] : c));
}

/** Does the guess fit the public pattern? (local pre-filter, §12 step 2) */
export function fitsPattern(guess: string, pattern: string): boolean {
  return lengthPattern(guess) === pattern;
}

/** Hamming distance over equal-length strings; Infinity if lengths differ. */
export function hamming(a: string, b: string): number {
  if (a.length !== b.length) return Infinity;
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d;
}

/** Pack the pattern into bytes32 hex (ascii, right-padded) — what the contract stores. */
export function patternToBytes32(pattern: string): `0x${string}` {
  const bytes = Array.from(pattern).map((c) => c.charCodeAt(0));
  if (bytes.length > 32) throw new Error("pattern too long");
  return ("0x" + bytes.map((b) => b.toString(16).padStart(2, "0")).join("").padEnd(64, "0")) as `0x${string}`;
}

export function bytes32ToPattern(hex: string): string {
  const h = hex.replace(/^0x/, "");
  let s = "";
  for (let i = 0; i < h.length; i += 2) {
    const b = parseInt(h.slice(i, i + 2), 16);
    if (b === 0) break;
    s += String.fromCharCode(b);
  }
  return s;
}

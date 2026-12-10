/**
 * Scoring (PRD §5). The Solidity version in SketchRoom.sol uses the same integer math:
 * timeFactor and orderFactor in per-mille, rounded half-up.
 */
export function guesserPoints(remainingMs: number, drawTimeMs: number, guessOrder: number): number {
  const tf = clampInt(Math.floor((remainingMs * 1000) / drawTimeMs), 0, 1000); // 0..1000
  const of = Math.max(400, 1000 - 100 * guessOrder); // 400..1000
  // 50 + 450 * tf/1000 * of/1000, rounded
  return 50 + Math.floor((450 * tf * of + 500_000) / 1_000_000);
}

/** timeFactorsPermille: each correct guesser's timeFactor at guess time (0..1000). */
export function drawerPoints(correctGuessers: number, otherPlayers: number, timeFactorsPermille: number[]): number {
  if (correctGuessers === 0 || otherPlayers <= 0) return 0;
  const avg = Math.floor(timeFactorsPermille.reduce((a, b) => a + b, 0) / timeFactorsPermille.length);
  // round( (c/others) * 300 * avg/1000 )
  const part = Math.floor((correctGuessers * 300 * avg + (otherPlayers * 1000) / 2) / (otherPlayers * 1000));
  return part + 25 * correctGuessers;
}

export function timeFactorPermille(remainingMs: number, drawTimeMs: number): number {
  return clampInt(Math.floor((remainingMs * 1000) / drawTimeMs), 0, 1000);
}

function clampInt(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

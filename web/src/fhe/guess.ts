"use client";
/**
 * Encrypted guess flow (PRD §12 steps 3–4). The plaintext never leaves this tab until the chain says "wrong".
 */
import type { RoomSnapshot } from "@sns/shared";
import { decodeChars, MAX_CHARS } from "@sns/shared";
import { encryptGuess, fheInstance, roomContract, userDecrypt } from "./client";

export interface Verdict { hit: boolean; close: boolean; word?: string }

export async function submitEncryptedGuess(
  room: RoomSnapshot,
  text: string,
  onPending: (pendingIdx: number, handle: string) => void,
): Promise<Verdict> {
  if (!room.chainAddress) throw new Error("room has no on-chain contract");
  const addr = room.chainAddress;
  const c = roomContract(addr);
  const enc = await encryptGuess(addr, text);
  const tx = await c.guess(enc.handles[0], enc.handles.slice(1), enc.inputProof);
  const rc = await tx.wait();
  const ev = rc.logs.map((l: { topics: string[]; data: string }) => { try { return c.interface.parseLog(l); } catch { return null; } })
    .find((e: { name?: string } | null) => e?.name === "GuessSubmitted");
  const idx = Number(ev.args.pendingIdx);
  onPending(idx, ev.args.hitHandle); // ciphertext reference only

  // wait for the keeper (or anyone) to post the verdict; polling avoids missing an event that fired early
  const t0 = Date.now();
  while (!(await c.pending(idx)).resolved) {
    if (Date.now() - t0 > 120_000) throw new Error("verdict timeout");
    await new Promise((r) => setTimeout(r, 700));
  }
  const fhe = await fheInstance();
  const [hitHandle] = await c.pendingHandles(idx);
  const hit = (await fhe.publicDecrypt([hitHandle])).clearValues[hitHandle] === true; // hit is public (bool only)

  if (hit) {
    // ACL now includes us → decrypt the word to show it in the top bar
    const [, charsRes] = await c.wordHandles();
    const chars: string[] = [...charsRes].slice(0, MAX_CHARS);
    const clear = await userDecrypt(addr, chars);
    return { hit, close: false, word: decodeChars(chars.map((h) => Number(clear[h] ?? 0))) };
  }
  const [, closeHandle] = await c.pendingHandles(idx);
  const close = (await userDecrypt(addr, [closeHandle]))[closeHandle] === true;
  return { hit, close };
}

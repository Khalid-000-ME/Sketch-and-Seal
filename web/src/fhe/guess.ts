"use client";
/**
 * Encrypted guess flow (PRD §12 steps 3–4). The plaintext never leaves this tab until the chain says "wrong".
 */
import type { RoomSnapshot } from "@sns/shared";
import { decodeChars, MAX_CHARS } from "@sns/shared";
import { encryptGuess, fheInstance, roomContract, submitTx, userDecrypt } from "./client";

export interface Verdict { hit: boolean; close: boolean; word?: string; closeP?: Promise<boolean> }

export async function submitEncryptedGuess(
  room: RoomSnapshot,
  text: string,
  onPending: (pendingIdx: number, handle: string) => void,
): Promise<Verdict> {
  if (!room.chainAddress) throw new Error("room has no on-chain contract");
  const addr = room.chainAddress;
  const c = roomContract(addr);
  const enc = await encryptGuess(addr, text);
  const tx = await submitTx(() => c.guess(enc.handles[0], enc.handles.slice(1), enc.inputProof));
  if (!tx) throw new Error("guess not sent");
  const rc = await tx.wait();
  const ev = rc.logs.map((l: { topics: string[]; data: string }) => { try { return c.interface.parseLog(l); } catch { return null; } })
    .find((e: { name?: string } | null) => e?.name === "GuessSubmitted");
  const idx = Number(ev.args.pendingIdx);
  onPending(idx, ev.args.hitHandle); // ciphertext reference only

  // wait for the keeper (or anyone) to post the verdict. The resolve tx emits the public hit bit in
  // GuessResolved, so read it from the log instead of a second KMS public-decrypt round trip.
  const fromBlock = rc.blockNumber;
  const t0 = Date.now();
  let hit: boolean | undefined;
  while (hit === undefined) {
    if (Date.now() - t0 > 120_000) throw new Error("verdict timeout");
    const logs = await c.queryFilter(c.filters.GuessResolved(idx), fromBlock).catch(() => []);
    const ev = logs.find((l) => "args" in l) as { args: { hit: boolean } } | undefined;
    if (ev) hit = ev.args.hit;
    else if ((await c.pending(idx)).resolved) {
      const fhe = await fheInstance(); // fallback: lagging node didn't serve the log yet
      const [hitHandle] = await c.pendingHandles(idx);
      hit = (await fhe.publicDecrypt([hitHandle])).clearValues[hitHandle] === true;
    } else await new Promise((r) => setTimeout(r, 700));
  }

  if (hit) {
    // ACL now includes us → decrypt the word to show it in the top bar
    const [, charsRes] = await c.wordHandles();
    const chars: string[] = [...charsRes].slice(0, MAX_CHARS);
    const clear = await userDecrypt(addr, chars);
    return { hit, close: false, word: decodeChars(chars.map((h) => Number(clear[h] ?? 0))) };
  }
  // the "close" hint is private: decrypt it after the miss is returned, so the miss publishes immediately
  const closeP = c.pendingHandles(idx).then(([, closeHandle]: string[]) => userDecrypt(addr, [closeHandle]).then((r) => r[closeHandle] === true));
  return { hit, close: false, closeP };
}

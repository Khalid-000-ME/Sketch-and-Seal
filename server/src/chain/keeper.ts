/**
 * fhEVM keeper (PRD §6.4, §9). Polls each live SketchRoom and pushes whatever deadline function is due:
 * autoPick → buildWord×k → resolvePattern → revealHint/resolveHint → resolveGuess → endTurn → submitWordReveal → nextTurn.
 * Every one of these is permissionless on-chain, so any client can push them too if the keeper dies.
 *
 * The keeper only ever asks for **public** decryptions (pattern index, hit booleans, hinted letters, the word at
 * turn end). It holds no ACL on the word and never requests a user decryption.
 */
import { Contract } from "ethers";
import { getChainEnv, ROOM_ARTIFACT, type ChainEnv } from "./env";

const BUILD_BATCH = Number(process.env.SNS_BUILD_BATCH ?? 32); // ≈15M HCU/tx measured in mock (limit 20M)
enum TS { None, Choosing, Building, PatternPending, Drawing, TurnEnd }

const watched = new Set<string>();
const nextGuess = new Map<string, number>();
const busy = new Set<string>();
let started = false;

export function watchRoom(address: string) {
  watched.add(address);
}
export function unwatchRoom(address: string) {
  watched.delete(address);
}

async function publicDecrypt(env: ChainEnv, handle: string) {
  const r = await env.fhe.publicDecrypt([handle]);
  return { cleartexts: r.abiEncodedClearValues, proof: r.decryptionProof };
}

async function tick(env: ChainEnv, addr: string) {
  if (busy.has(addr)) return;
  busy.add(addr);
  const c = new Contract(addr, ROOM_ARTIFACT.abi as never, env.operator);
  const tx = (fn: () => Promise<unknown>) => env.send(fn as never);
  try {
    // one round of parallel reads instead of four sequential round-trips
    const [roomState, now, stateB, deadlineB] = await Promise.all([c.roomState(), env.now(), c.turnState(), c.phaseDeadline()]);
    if (Number(roomState) !== 1) return; // InGame only
    const state = Number(stateB);
    const deadline = Number(deadlineB);
    if (state === TS.Choosing && now > deadline) await tx(() => c.autoPick());
    else if (state === TS.Building) await tx(() => c.buildWord(BUILD_BATCH));
    else if (state === TS.PatternPending) {
      const d = await publicDecrypt(env, await c.patternHandle());
      await tx(() => c.resolvePattern(d.cleartexts, d.proof));
    } else if (state === TS.Drawing || state === TS.TurnEnd) {
      // resolve every unresolved guess (late verdicts are recorded but score nothing)
      // decrypt every unresolved verdict in parallel, then pipeline the resolve txs into the same block
      const n = Number(await c.pendingCount());
      const from = nextGuess.get(addr) ?? 0;
      if (n > from) {
        const idx = Array.from({ length: n - from }, (_, k) => from + k);
        const open = (await Promise.all(idx.map(async (i) => ((await c.pending(i)).resolved ? -1 : i)))).filter((i) => i >= 0);
        const proofs = await Promise.all(open.map(async (i) => publicDecrypt(env, (await c.pendingHandles(i))[0])));
        const sent = open.map((i, k) => tx(() => c.resolveGuess(i, proofs[k].cleartexts, proofs[k].proof)));
        const results = await Promise.allSettled(sent);
        const failed = results.findIndex((r) => r.status === "rejected" && !/resolved/.test(String((r.reason as Error)?.message)));
        nextGuess.set(addr, failed < 0 ? n : open[failed]);
      }
      if (state === TS.Drawing) {
        if (await c.hintPending()) {
          const [, chars] = await c.wordHandles();
          const d = await publicDecrypt(env, chars[Number(await c.hintPendingPos())]);
          await tx(() => c.resolveHint(d.cleartexts, d.proof));
        } else if (await c.hintAvailable()) await tx(() => c.revealHint());
        if (now > deadline) await tx(() => c.endTurn());
      } else if (await c.wordRevealPending()) {
        const [id] = await c.wordHandles();
        const d = await publicDecrypt(env, id);
        await tx(() => c.submitWordReveal(d.cleartexts, d.proof));
      } else if (now >= deadline) await tx(() => c.nextTurn());
    }
  } catch (e) {
    const msg = (e as { shortMessage?: string; message?: string }).shortMessage ?? (e as Error).message;
    if (!/not due|no hint due|resolved/.test(msg ?? "")) console.warn(`[keeper] ${addr.slice(0, 10)}: ${msg?.slice(0, 160)}`);
  } finally {
    busy.delete(addr);
  }
}

export async function startKeeper() {
  if (started) return;
  started = true;
  const env = await getChainEnv();
  for (const a of (process.env.SNS_ROOMS ?? "").split(",").filter(Boolean)) watched.add(a);
  console.log(`[keeper] running as ${env.operatorAddress}`);
  setInterval(() => {
    for (const a of watched) void tick(env, a);
  }, Number(process.env.SNS_KEEPER_MS ?? 750));
}

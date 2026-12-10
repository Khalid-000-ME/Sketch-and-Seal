/**
 * Binds one socket Room to one on-chain SketchRoom (CHAIN=fhevm). The contract is the source of truth for
 * turns, guesses, hints, scores and the reveal; this class turns its events into Room hooks. The server
 * never sees the word: it only learns it from the public `WordRevealed` event at turn end.
 */
import { Contract, type EventLog } from "ethers";
import { WORDS_EN, bytes32ToPattern, codeChar, type Settings } from "@sns/shared";
import { deployRoom, fund, getChainEnv, type ChainEnv } from "./env";
import { startKeeper, unwatchRoom, watchRoom } from "./keeper";

export interface ChainHooks {
  onChoosing(chainSeat: number, deadlineMs: number, round: number): void;
  onDrawing(pattern: string | null, deadlineMs: number): void;
  onGuessSubmitted(chainSeat: number): void;
  onGuessResolved(chainSeat: number, hit: boolean, points: number): void;
  onHint(pos: number, char: string): void;
  onTurnEnded(chainSeat: number, drawerPoints: number, willReveal: boolean): void;
  onWordRevealed(word: string): void;
  onGameOver(): void;
  onError(message: string): void;
}

export class ChainRoom {
  contract: Contract | null = null;
  address: string | null = null;
  private env!: ChainEnv;
  private lastTurnId = 0;

  constructor(private hooks: ChainHooks) {}

  /** Deploy with the lobby's settings, seat every current player (guest mode), then start. */
  async start(
    settings: Settings,
    players: { sessionKey: string }[],
    cb: { onDeployed(address: string): void; onSeat(i: number, chainSeat: number): void },
  ): Promise<void> {
    this.env = await getChainEnv();
    await startKeeper();
    const c = await deployRoom(this.env, {
      maxPlayers: settings.maxPlayers,
      language: "0x" + Buffer.from(settings.language.padEnd(8, "\0").slice(0, 8)).toString("hex"),
      drawTime: settings.drawTime,
      rounds: settings.rounds,
      wordChoices: settings.wordChoices,
      hints: settings.hints,
      hiddenMode: settings.wordMode === "hidden",
      isPrivate: true,
      onchainVotekick: false, // off-chain votekick (default per PRD §8.10); the server mirrors kicks via `kick`
    });
    this.contract = c;
    this.address = c.target as string;
    this.subscribe(c);
    cb.onDeployed(this.address);
    for (let i = 0; i < players.length; i++) cb.onSeat(i, await this.join(players[i].sessionKey));
    watchRoom(this.address);
    await this.env.send(() => c.startGame());
  }

  /** Guest mode: the session key is both wallet and session key; the operator seats it and funds it. */
  async join(sessionKey: string): Promise<number> {
    const c = this.contract!;
    await fund(this.env, sessionKey);
    await this.env.send(() => c.joinFor(sessionKey, sessionKey));
    return Number(await c.seatOf(sessionKey)) - 1;
  }

  async kick(chainSeat: number) {
    if (!this.contract) return;
    const c = this.contract;
    await this.env.send(() => c.kick(chainSeat)).catch((e) => console.warn("[chain] kick:", (e as Error).message?.slice(0, 120)));
  }

  stop() {
    if (this.address) unwatchRoom(this.address);
    void this.contract?.removeAllListeners();
  }

  private subscribe(c: Contract) {
    const h = this.hooks;
    // Chain clocks drift from wall time (Hardhat bumps the timestamp per block), so convert a chain deadline
    // into wall-clock ms using the timestamp of the block that emitted the event.
    const ms = async (deadline: bigint, ev: { log: EventLog }) => {
      const blk = await ev.log.getBlock();
      return Date.now() + (Number(deadline) - blk.timestamp) * 1000;
    };
    c.on("ChoosingStarted", async (turnId: bigint, seat: bigint, deadline: bigint, ev: { log: EventLog }) => {
      if (Number(turnId) <= this.lastTurnId) return;
      this.lastTurnId = Number(turnId);
      h.onChoosing(Number(seat), await ms(deadline, ev), Number(await c.round()));
    });
    c.on("DrawingStarted", async (_t: bigint, _seat: bigint, pattern: string, deadline: bigint, ev: { log: EventLog }) => {
      const p = bytes32ToPattern(pattern);
      h.onDrawing(p || null, await ms(deadline, ev));
    });
    c.on("GuessSubmitted", (_i: bigint, seat: bigint) => h.onGuessSubmitted(Number(seat)));
    c.on("GuessResolved", (_i: bigint, seat: bigint, hit: boolean, points: bigint) => h.onGuessResolved(Number(seat), hit, Number(points)));
    c.on("HintRevealed", (_t: bigint, pos: bigint, code: bigint) => h.onHint(Number(pos), codeChar(Number(code))));
    c.on("TurnEnded", (_t: bigint, seat: bigint, pts: bigint, wordHandle: string) =>
      h.onTurnEnded(Number(seat), Number(pts), wordHandle !== "0x" + "0".repeat(64)),
    );
    c.on("WordRevealed", (_t: bigint, id: bigint) => h.onWordRevealed(WORDS_EN[Number(id)] ?? "?"));
    c.on("GameOver", () => h.onGameOver());
  }
}

export type { EventLog };

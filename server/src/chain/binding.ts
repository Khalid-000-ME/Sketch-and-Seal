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
    // fund + seat everyone in parallel: the txs pipeline into the same few blocks
    const seats = await Promise.all(players.map((p) => this.join(p.sessionKey)));
    seats.forEach((seat, i) => cb.onSeat(i, seat));
    watchRoom(this.address);
    await this.env.send(() => c.startGame());
  }

  /** Guest mode: the session key is both wallet and session key; the operator seats it and funds it. */
  async join(sessionKey: string): Promise<number> {
    const c = this.contract!;
    await Promise.all([fund(this.env, sessionKey), this.env.send(() => c.joinFor(sessionKey, sessionKey))]);
    return Number(await c.seatOf(sessionKey)) - 1;
  }

  async kick(chainSeat: number) {
    if (!this.contract) return;
    const c = this.contract;
    await this.env.send(() => c.kick(chainSeat)).catch((e) => console.warn("[chain] kick:", (e as Error).message?.slice(0, 120)));
  }

  stop() {
    if (this.address) unwatchRoom(this.address);
    clearInterval(this.pollTimer);
  }

  private pollTimer?: NodeJS.Timeout;

  /**
   * Own getLogs poller instead of ethers' filter subscriptions: public load-balanced RPCs drop
   * eth_newFilter ids ("filter not found") and lagging nodes return "invalid block range", both of
   * which silently stalled or crashed the ethers subscriber. Errors here are retried next tick.
   */
  private subscribe(c: Contract) {
    const h = this.hooks;
    const provider = c.runner!.provider!;
    const addr = this.address!;
    const local = /127\.0\.0\.1|localhost/.test(process.env.RPC_URL ?? "127.0.0.1");
    let next = -1;
    let running = false;
    const seen = new Set<string>(); // overlap re-scans catch logs a lagging node missed
    const handle = async (name: string, a: any[], blockNumber: number) => {
      const ms = async (deadline: bigint) => {
        const blk = await provider.getBlock(blockNumber);
        return Date.now() + (Number(deadline) - (blk?.timestamp ?? Math.floor(Date.now() / 1000))) * 1000;
      };
      switch (name) {
        case "ChoosingStarted":
          if (Number(a[0]) <= this.lastTurnId) return;
          this.lastTurnId = Number(a[0]);
          return h.onChoosing(Number(a[1]), await ms(a[2]), Number(await c.round()));
        case "DrawingStarted": return h.onDrawing(bytes32ToPattern(a[2]) || null, await ms(a[3]));
        case "GuessSubmitted": return h.onGuessSubmitted(Number(a[1]));
        case "GuessResolved": return h.onGuessResolved(Number(a[1]), a[2], Number(a[3]));
        case "HintRevealed": return h.onHint(Number(a[1]), codeChar(Number(a[2])));
        case "TurnEnded": return h.onTurnEnded(Number(a[1]), Number(a[2]), a[3] !== "0x" + "0".repeat(64));
        case "WordRevealed": return h.onWordRevealed(WORDS_EN[Number(a[1])] ?? "?");
        case "GameOver": return h.onGameOver();
      }
    };
    const tick = async () => {
      if (running) return;
      running = true;
      try {
        const head = await provider.getBlockNumber();
        if (next < 0) next = Math.max(0, head - 5);
        if (head >= next) {
          const to = Math.min(head, next + 499);
          const logs = await provider.getLogs({ address: addr, fromBlock: Math.max(0, next - 4), toBlock: to });
          for (const log of logs) {
            const key = `${log.transactionHash}:${log.index}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const parsed = c.interface.parseLog(log);
            if (parsed) await handle(parsed.name, [...parsed.args], log.blockNumber).catch((e) => console.warn(`[chain] ${parsed.name}:`, (e as Error).message?.slice(0, 120)));
          }
          next = to + 1;
        }
      } catch (e) {
        console.warn("[chain] poll:", (e as Error).message?.slice(0, 100));
      } finally {
        running = false;
      }
    };
    this.pollTimer = setInterval(tick, local ? 500 : 1000);
    void tick();
  }
}

export type { EventLog };

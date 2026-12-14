import type { Server, Socket } from "socket.io";
import { ChainRoom, type ChainHooks } from "./chain/binding";
import { randomBytes } from "node:crypto";
import {
  type Avatar, type ChatMsg, type ClientToServer, type RoomSnapshot, type RoomState, type ServerToClient, type Settings,
  type StrokeOp, type TurnState, type PublicPlayer, type TurnGain, type SoundName,
  DEFAULT_SETTINGS, clampSettings, normalize, lengthPattern, hamming, guesserPoints, drawerPoints, timeFactorPermille,
  WORD_LISTS, filterProfanity, CHAT_MAX_LEN, CHOOSE_TIME_MS, TURN_END_MS, ROUND_END_MS, AUTOSTART_MS,
  RECONNECT_GRACE_MS, DRAWER_IDLE_MS, AFK_TURNS, blanksFromPattern,
} from "@sns/shared";

export type IO = Server<ClientToServer, ServerToClient>;
export type Sock = Socket<ClientToServer, ServerToClient>;

/** Timing knobs; tests shrink them with SNS_TIME_SCALE. */
export interface Timing { scale: number }

export interface Player {
  seat: number;
  token: string;
  name: string;
  avatar: Avatar;
  socketId?: string;
  connected: boolean;
  gone: boolean;
  score: number;
  joinTurn: number;
  joinRound: number;
  lastActiveTurn: number;
  isGuest: boolean;
  chatTimes: number[];
  disconnectTimer?: NodeJS.Timeout;
  sessionKey?: string; // burner address (fhevm mode)
  chainSeat?: number; // seat index inside SketchRoom
  bot?: boolean; // test bots connect with ?bot=1; humans are seated (and so draw) first
}

interface Turn {
  id: number;
  drawerSeat: number;
  state: TurnState;
  deadline: number;
  drawStart: number;
  offers: string[];
  word: string | null;
  pattern: string | null;
  revealed: Record<number, string>;
  hintsGiven: number;
  guessed: number[]; // seats in guess order
  timeFactors: number[];
  gains: Map<number, number>;
  strokes: StrokeOp[];
  likes: Set<number>;
  dislikes: Set<number>;
  lastDrawAt: number;
  drewAnything: boolean;
}

let chatSeq = 1;

/**
 * One game room. This is the **local adapter** engine (PRD §6 "Realtime server"): it is authoritative
 * for timers, turn order, chat routing and moderation. In local/dev mode it also holds the word and
 * checks guesses. With CHAIN=fhevm (see chain/keeper.ts) word handling + verdicts come from SketchRoom
 * events instead and the server never sees the word.
 */
export class Room {
  readonly id: string;
  readonly isPrivate: boolean;
  settings: Settings;
  state: RoomState = "LOBBY";
  players: Player[] = [];
  round = 0;
  turn: Turn = Room.emptyTurn();
  chat: ChatMsg[] = [];
  kickVotes = new Map<number, Set<number>>(); // target seat → voter seats
  banned = new Set<string>(); // tokens
  drewThisRound = new Set<number>();
  autostartAt: number | null = null;
  chainAddress: string | null = null;
  private timer?: NodeJS.Timeout;
  private hintTimer?: NodeJS.Timeout;
  private idleTimer?: NodeJS.Timeout;
  private tickTimer?: NodeJS.Timeout;
  private autostartTimer?: NodeJS.Timeout;
  emptySince: number | null = null;
  /** CHAIN=fhevm: the contract owns the word, guesses, hints and scores; this room only relays. */
  chain: ChainRoom | null = null;

  constructor(
    private io: IO,
    opts: { id?: string; isPrivate: boolean; lang: string; chain?: boolean },
    private timing: Timing,
    private onReport: (r: object) => void,
  ) {
    this.id = opts.id ?? randomBytes(5).toString("hex");
    this.isPrivate = opts.isPrivate;
    this.settings = clampSettings({ ...DEFAULT_SETTINGS, language: opts.lang });
    if (opts.chain) this.chain = new ChainRoom(this.chainHooks());
  }

  static emptyTurn(): Turn {
    return {
      id: 0, drawerSeat: -1, state: "NONE", deadline: 0, drawStart: 0, offers: [], word: null, pattern: null, revealed: {},
      hintsGiven: 0, guessed: [], timeFactors: [], gains: new Map(), strokes: [], likes: new Set(), dislikes: new Set(),
      lastDrawAt: 0, drewAnything: false,
    };
  }

  private ms(base: number) {
    return Math.max(50, Math.round(base * this.timing.scale));
  }

  // ───────────────────────── membership ─────────────────────────
  get active() {
    return this.players.filter((p) => !p.gone);
  }
  get host(): Player | undefined {
    return this.active[0];
  }
  isFull() {
    return this.active.length >= this.settings.maxPlayers;
  }

  addPlayer(sock: Sock, name: string, avatar: Avatar, token?: string, sessionKey?: string): Player | null {
    // reconnect to the same seat (PRD §16)
    if (token) {
      const p = this.players.find((x) => x.token === token && !x.gone);
      if (p) {
        clearTimeout(p.disconnectTimer);
        p.socketId = sock.id;
        p.connected = true;
        sock.join(this.id);
        this.broadcast("playerUpdated", { player: this.pub(p) });
        this.system(`${p.name} reconnected`, "green");
        this.sendSnapshot(p);
        if (this.turn.drawerSeat === p.seat && this.turn.state === "CHOOSING") this.sendTo(p, "wordOffers", { words: this.turn.offers, deadline: this.turn.deadline });
        return p;
      }
      if (this.banned.has(token)) {
        sock.emit("error", { message: "You were kicked from this room." });
        return null;
      }
    }
    if (this.isFull()) {
      sock.emit("error", { message: "Room is full." });
      return null;
    }
    const p: Player = {
      seat: this.players.length,
      token: token && !this.players.some((x) => x.token === token) ? token : randomBytes(12).toString("hex"),
      name: sanitizeName(name),
      avatar: sanitizeAvatar(avatar),
      socketId: sock.id,
      connected: true,
      gone: false,
      score: 0,
      joinTurn: this.turn.id,
      joinRound: this.state === "IN_GAME" ? this.round : 0,
      lastActiveTurn: this.turn.id,
      isGuest: true,
      bot: sock.handshake?.query?.bot === "1",
      chatTimes: [],
      sessionKey: typeof sessionKey === "string" && /^0x[0-9a-fA-F]{40}$/.test(sessionKey) ? sessionKey : undefined,
    };
    if (this.chain && !p.sessionKey) {
      sock.emit("error", { message: "This server runs on-chain: your client must send a session key." });
      return null;
    }
    this.players.push(p);
    this.emptySince = null;
    sock.join(this.id);
    sock.emit("session", { token: p.token, roomId: this.id });
    this.sendSnapshot(p);
    sock.to(this.id).emit("playerJoined", { player: this.pub(p) });
    this.system(`${p.name} joined the room!`, "green");
    this.sound("join");
    if (this.turn.drawerSeat >= 0 && this.turn.state === "DRAWING")
      this.system(`${p.name} is spectating this turn and will play from the next one.`, "grey", p);
    this.kickVotes.clear();
    this.maybeAutostart();
    // join mid-game on-chain: spectate this turn, play from the next one (contract enforces joinTurn)
    if (this.chain?.contract && this.state === "IN_GAME") {
      this.chain.join(p.sessionKey!).then((cs) => { p.chainSeat = cs; }).catch((e) => this.system(`Couldn't seat ${p.name} on-chain: ${(e as Error).message.slice(0, 80)}`, "red"));
    }
    return p;
  }

  onDisconnect(p: Player) {
    p.connected = false;
    p.socketId = undefined;
    this.broadcast("playerUpdated", { player: this.pub(p) });
    p.disconnectTimer = setTimeout(() => this.removePlayer(p, "left"), this.ms(RECONNECT_GRACE_MS));
  }

  removePlayer(p: Player, reason: "left" | "kicked" | "vote" | "afk") {
    if (p.gone) return;
    const wasHost = this.host === p;
    p.gone = true;
    p.connected = false;
    clearTimeout(p.disconnectTimer);
    if (reason !== "left") this.banned.add(p.token);
    if (this.chain && p.chainSeat !== undefined && this.state === "IN_GAME") void this.chain.kick(p.chainSeat);
    const sock = p.socketId ? this.io.sockets.sockets.get(p.socketId) : undefined;
    if (reason !== "left") {
      this.broadcast("kicked", { seat: p.seat, reason });
      sock?.leave(this.id);
    } else this.broadcast("playerLeft", { seat: p.seat });
    const msg = { left: "left the room", kicked: "was kicked by the host", vote: "was kicked by vote", afk: "was removed for being AFK" }[reason];
    this.system(`${p.name} ${msg}.`, "red");
    this.sound("leave");
    this.kickVotes.delete(p.seat);
    for (const v of this.kickVotes.values()) v.delete(p.seat);
    if (wasHost && this.host) {
      this.broadcast("hostChanged", { seat: this.host.seat });
      this.system(`${this.host.name} is now the room owner.`, "orange");
    }
    if (this.active.length === 0) {
      this.emptySince = Date.now();
      this.clearTimers();
      return;
    }
    if (this.state === "IN_GAME") {
      if (this.active.length < 2) {
        this.system("Not enough players — game over.", "red");
        this.gameOver();
        return;
      }
      if (this.chain) {
        /* the contract ends the turn itself when the drawer is kicked / everyone left has guessed */
      } else if (p.seat === this.turn.drawerSeat && (this.turn.state === "CHOOSING" || this.turn.state === "DRAWING")) {
        this.endTurn("The drawer left");
      } else this.checkAllGuessed();
    }
    this.maybeAutostart();
  }

  // ───────────────────────── lobby ─────────────────────────
  updateSettings(p: Player, s: Partial<Settings>) {
    if (this.host !== p || !this.isPrivate || this.state !== "LOBBY") return;
    this.settings = clampSettings({ ...s, customWords: (s.customWords ?? this.settings.customWords).map(normalize).filter(Boolean) }, this.settings);
    this.broadcast("settingsUpdated", { settings: this.settings });
  }

  private maybeAutostart() {
    if (this.isPrivate || this.state !== "LOBBY") return;
    if (this.active.length >= 2 && !this.autostartTimer) {
      this.autostartAt = Date.now() + this.ms(AUTOSTART_MS);
      this.broadcast("autostart", { at: this.autostartAt });
      this.autostartTimer = setTimeout(() => {
        this.autostartTimer = undefined;
        this.autostartAt = null;
        if (this.active.length >= 2 && this.state === "LOBBY") this.startGame();
      }, this.ms(AUTOSTART_MS));
    } else if (this.active.length < 2 && this.autostartTimer) {
      clearTimeout(this.autostartTimer);
      this.autostartTimer = undefined;
      this.autostartAt = null;
      this.broadcast("autostart", { at: null });
    }
  }

  requestStart(p: Player) {
    if (this.host !== p || this.state !== "LOBBY") return;
    if (this.active.length < 2) return this.sendTo(p, "error", { message: "You need at least 2 players to start." });
    const custom = this.settings.customWords;
    if (this.chain && (this.settings.customOnly || this.settings.wordMode === "combination"))
      return this.sendTo(p, "error", { message: "Custom words aren't available on-chain yet: the sealed WordBank list is used." });
    if ((this.settings.customOnly || this.settings.wordMode === "combination") && custom.length < 10)
      return this.sendTo(p, "error", { message: "Add at least 10 custom words (comma-separated)." });
    this.startGame();
  }

  startGame() {
    this.state = "IN_GAME";
    this.round = 1;
    this.drewThisRound.clear();
    for (const p of this.players) {
      p.score = 0;
      p.joinRound = 0;
      p.lastActiveTurn = this.turn.id;
    }
    this.broadcast("gameStarted");
    this.broadcast("roundStart", { round: 1 });
    this.broadcastPlayers();
    if (this.chain) return this.startOnChain();
    this.nextDrawerOrEnd();
  }

  // ───────────────────────── on-chain mode (CHAIN=fhevm) ─────────────────────────
  private startOnChain() {
    const chain = new ChainRoom(this.chainHooks()); // fresh contract per game
    this.chain?.stop();
    this.chain = chain;
    // chain seat 0 draws first: seat humans before bots
    const ps = [...this.active].sort((a, b) => Number(!!a.bot) - Number(!!b.bot));
    this.system("Sealing a new game on-chain…", "grey");
    chain
      .start(this.settings, ps.map((p) => ({ sessionKey: p.sessionKey! })), {
        onDeployed: (addr) => { this.chainAddress = addr; this.broadcastSnapshots(); },
        onSeat: (i, cs) => { ps[i].chainSeat = cs; },
      })
      .then(() => this.system(`Game contract: ${chain.address}`, "grey"))
      .catch((e) => {
        console.error("[chain] start failed", e);
        this.system(`On-chain start failed: ${(e as Error).message.slice(0, 120)}`, "red");
        this.state = "LOBBY";
        this.broadcastSnapshots();
      });
  }

  private byChainSeat(cs: number) {
    return this.players.find((p) => p.chainSeat === cs);
  }

  private chainHooks(): ChainHooks {
    return {
      onChoosing: (cs, deadline, round) => {
        const drawer = this.byChainSeat(cs);
        if (!drawer) return;
        if (round !== this.round) {
          this.round = round;
          this.broadcast("roundStart", { round });
          this.sound("roundEnd");
        }
        this.clearTimers();
        this.turn = { ...Room.emptyTurn(), id: this.turn.id + 1, drawerSeat: drawer.seat, state: "CHOOSING", deadline };
        this.kickVotes.clear();
        this.broadcast("turnChoosing", { drawerSeat: drawer.seat, deadline, round: this.round });
        this.broadcastPlayers();
        this.system(`${drawer.name} is choosing a word!`, "blue");
      },
      onDrawing: (pattern, deadline) => {
        const t = this.turn;
        t.state = "DRAWING";
        t.pattern = pattern;
        t.drawStart = Date.now();
        t.lastDrawAt = Date.now();
        t.deadline = deadline;
        this.broadcast("turnDrawing", { drawerSeat: t.drawerSeat, pattern, deadline });
        this.system(`${this.players[t.drawerSeat]?.name} is drawing now!`, "blue");
        this.scheduleTicks();
      },
      onGuessSubmitted: (cs) => {
        const p = this.byChainSeat(cs);
        if (p) { p.lastActiveTurn = this.turn.id; this.broadcast("guessPending", { seat: p.seat }); }
      },
      onGuessResolved: (cs, hit, points) => {
        const p = this.byChainSeat(cs);
        if (!p) return;
        this.broadcast("guessResolved", { seat: p.seat, hit: hit && points > 0, points });
        if (!hit || points === 0) return;
        const t = this.turn;
        t.guessed.push(p.seat);
        t.gains.set(p.seat, points);
        p.score += points;
        this.system(`${p.name} guessed the word!`, "green");
        this.sound("correct");
        this.broadcastPlayers();
      },
      onHint: (pos, char) => {
        this.turn.revealed[pos] = char;
        this.broadcast("hint", { pos, char });
      },
      onTurnEnded: (cs, drawerPoints, willReveal) => {
        const t = this.turn;
        const d = this.byChainSeat(cs);
        if (d && drawerPoints > 0) { d.score += drawerPoints; t.gains.set(d.seat, drawerPoints); }
        this.clearTimers();
        t.state = "TURN_END";
        // stop every client's clock now; the word reveal needs one more KMS decrypt + block
        const all = this.eligibleGuessers().length;
        const reason = t.guessed.length && t.guessed.length >= all ? "Everyone guessed the word!" : "Time is up!";
        this.broadcast("turnClosing", { reason });
        this.broadcastPlayers();
        if (!willReveal) this.emitTurnEnd("");
      },
      onWordRevealed: (word) => this.emitTurnEnd(word),
      onGameOver: () => this.gameOver(),
      onError: (m) => this.system(m, "red"),
    };
  }

  private emitTurnEnd(word: string) {
    const t = this.turn;
    t.word = word || null;
    const all = this.eligibleGuessers().length;
    const reason = t.guessed.length && t.guessed.length >= all ? "Everyone guessed the word!" : "Time is up!";
    const gains: TurnGain[] = this.active.map((p) => ({ seat: p.seat, points: t.gains.get(p.seat) ?? 0 }));
    this.broadcast("turnEnd", { word, gains, likes: t.likes.size, dislikes: t.dislikes.size, reason });
    if (word) this.system(`The word was '${word}' (revealed on-chain)`, "green");
    this.sound("turnEnd");
    this.broadcastPlayers();
  }

  playAgain(p: Player) {
    if (this.state !== "GAME_OVER") return;
    if (this.isPrivate && this.host !== p) return;
    this.state = "LOBBY";
    this.round = 0;
    this.turn = Room.emptyTurn();
    for (const x of this.players) x.score = 0;
    this.broadcastSnapshots();
    this.maybeAutostart();
  }

  // ───────────────────────── turns ─────────────────────────
  private nextDrawerOrEnd() {
    const next = this.active.find((p) => !this.drewThisRound.has(p.seat) && !(p.joinRound === this.round && p.joinRound > 0));
    if (next) return this.beginChoosing(next);
    // round over
    this.broadcast("sound", { name: "roundEnd" });
    if (this.round >= this.settings.rounds) return this.gameOver();
    this.turn.state = "ROUND_END";
    this.timer = setTimeout(() => {
      this.round++;
      this.drewThisRound.clear();
      for (const p of this.players) if (p.joinRound > 0 && p.joinRound < this.round) p.joinRound = 0;
      this.broadcast("roundStart", { round: this.round });
      this.nextDrawerOrEnd();
    }, this.ms(ROUND_END_MS));
  }

  private wordPool(): string[] {
    const list = [...(WORD_LISTS[this.settings.language] ?? WORD_LISTS.en)];
    const custom = this.settings.customWords.filter((w) => w.length > 0 && w.length <= 32);
    if (this.settings.customOnly && custom.length >= 10) return custom;
    if (this.settings.wordMode === "combination" || custom.length >= 10) return [...list, ...custom];
    return list;
  }

  private beginChoosing(drawer: Player) {
    this.clearTimers();
    const pool = this.wordPool();
    const offers = new Set<string>();
    while (offers.size < Math.min(this.settings.wordChoices, pool.length)) offers.add(pool[Math.floor(Math.random() * pool.length)]);
    this.turn = { ...Room.emptyTurn(), id: this.turn.id + 1, drawerSeat: drawer.seat, state: "CHOOSING", offers: [...offers], deadline: Date.now() + this.ms(CHOOSE_TIME_MS) };
    this.drewThisRound.add(drawer.seat);
    this.kickVotes.clear();
    this.broadcast("turnChoosing", { drawerSeat: drawer.seat, deadline: this.turn.deadline, round: this.round });
    this.broadcastPlayers();
    this.sendTo(drawer, "wordOffers", { words: this.turn.offers, deadline: this.turn.deadline });
    this.system(`${drawer.name} is choosing a word!`, "blue");
    this.timer = setTimeout(() => this.chooseWord(drawer, Math.floor(Math.random() * this.turn.offers.length), true), this.ms(CHOOSE_TIME_MS));
  }

  chooseWord(p: Player, index: number, auto = false) {
    if (this.chain) return; // on-chain: the drawer's client sends chooseWord(index) itself
    if (this.turn.state !== "CHOOSING" || p.seat !== this.turn.drawerSeat) return;
    const word = this.turn.offers[index] ?? this.turn.offers[0];
    if (!auto) p.lastActiveTurn = this.turn.id;
    clearTimeout(this.timer);
    const t = this.turn;
    t.word = word;
    t.state = "DRAWING";
    t.pattern = this.settings.wordMode === "hidden" ? null : lengthPattern(word);
    t.drawStart = Date.now();
    t.lastDrawAt = Date.now();
    t.deadline = t.drawStart + this.ms(this.settings.drawTime * 1000);
    this.broadcast("turnDrawing", { drawerSeat: p.seat, pattern: t.pattern, deadline: t.deadline });
    this.sendTo(p, "yourWord", { word });
    this.system(`${p.name} is drawing now!`, "blue");
    this.timer = setTimeout(() => this.endTurn("Time is up!"), t.deadline - Date.now());
    this.scheduleHint();
    this.scheduleIdleCheck();
    this.scheduleTicks();
  }

  private scheduleTicks() {
    const t = this.turn;
    const at = t.deadline - this.ms(10_000);
    const tick = () => {
      // stop at the deadline: on-chain the turn end lands a few blocks later, and ticking past 0 looked broken
      if (this.turn !== t || t.state !== "DRAWING" || Date.now() >= t.deadline) return;
      this.broadcast("sound", { name: "tick" });
      this.tickTimer = setTimeout(tick, this.ms(1000));
    };
    this.tickTimer = setTimeout(tick, Math.max(0, at - Date.now()));
  }

  private scheduleIdleCheck() {
    const t = this.turn;
    this.idleTimer = setTimeout(() => {
      if (this.turn !== t || t.state !== "DRAWING") return;
      if (!t.drewAnything) {
        this.system(`${this.players[t.drawerSeat].name} didn't draw anything — skipping.`, "orange");
        this.endTurn("The drawer is AFK");
      }
    }, this.ms(DRAWER_IDLE_MS));
  }

  /** PRD §8.8: H hints at drawTime·k/(H+1); keep ≥2 letters hidden; none in the last 10 s. */
  private scheduleHint() {
    const t = this.turn;
    if (!t.word) return;
    const H = this.settings.hints;
    if (t.hintsGiven >= H) return;
    const letters = [...t.word].map((c, i) => (/[a-z]/.test(c) ? i : -1)).filter((i) => i >= 0);
    const k = t.hintsGiven + 1;
    const at = t.drawStart + Math.floor((this.ms(this.settings.drawTime * 1000) * k) / (H + 1));
    this.hintTimer = setTimeout(() => {
      if (this.turn !== t || t.state !== "DRAWING" || !t.word) return;
      const hiddenNow = letters.filter((i) => !t.revealed[i]);
      if (hiddenNow.length <= 2 || Date.now() + this.ms(10_000) > t.deadline) return;
      const pos = hiddenNow[Math.floor(Math.random() * hiddenNow.length)];
      t.revealed[pos] = t.word[pos];
      t.hintsGiven++;
      // hidden mode: the length becomes public at the first hint (PRD §13)
      if (t.pattern === null) t.pattern = lengthPattern(t.word);
      this.broadcast("hint", { pos, char: t.word[pos], pattern: t.pattern ?? undefined });
      this.scheduleHint();
    }, Math.max(0, at - Date.now()));
  }

  private checkAllGuessed() {
    const t = this.turn;
    if (t.state !== "DRAWING") return;
    const eligible = this.eligibleGuessers();
    if (eligible.length > 0 && eligible.every((p) => t.guessed.includes(p.seat))) this.endTurn("Everyone guessed the word!");
  }

  private eligibleGuessers() {
    return this.active.filter((p) => p.seat !== this.turn.drawerSeat && p.joinTurn < this.turn.id);
  }

  endTurn(reason: string) {
    const t = this.turn;
    if (t.state !== "CHOOSING" && t.state !== "DRAWING") return;
    this.clearTimers();
    const drawer = this.players[t.drawerSeat];
    if (t.state === "DRAWING" && t.guessed.length > 0) {
      const others = Math.max(1, this.eligibleGuessers().length + (drawer?.gone ? 0 : 0));
      const dp = drawerPoints(t.guessed.length, others, t.timeFactors);
      if (drawer && !drawer.gone) {
        drawer.score += dp;
        t.gains.set(drawer.seat, dp);
      }
    }
    // AFK: players silent for AFK_TURNS full turns get removed
    for (const p of this.active) {
      if (p.seat === t.drawerSeat && t.drewAnything) p.lastActiveTurn = t.id;
      if (t.id - p.lastActiveTurn >= AFK_TURNS && p.joinTurn < t.id - AFK_TURNS + 1) {
        setTimeout(() => this.removePlayer(p, "afk"), 0);
      }
    }
    t.state = "TURN_END";
    const gains: TurnGain[] = this.active.map((p) => ({ seat: p.seat, points: t.gains.get(p.seat) ?? 0 }));
    this.broadcast("turnEnd", { word: t.word ?? "", gains, likes: t.likes.size, dislikes: t.dislikes.size, reason });
    if (t.word) this.system(`The word was '${t.word}'`, "green");
    this.sound("turnEnd");
    this.broadcastPlayers();
    this.timer = setTimeout(() => this.nextDrawerOrEnd(), this.ms(TURN_END_MS));
  }

  private gameOver() {
    this.clearTimers();
    this.state = "GAME_OVER";
    this.turn.state = "NONE";
    const ranking = [...this.active].sort((a, b) => b.score - a.score).map((p) => ({ seat: p.seat, name: p.name, score: p.score, avatar: p.avatar }));
    this.broadcast("gameOver", { ranking });
    this.sound("gameOver");
  }

  // ───────────────────────── drawing ─────────────────────────
  draw(p: Player, ops: StrokeOp[]) {
    const t = this.turn;
    if (t.state !== "DRAWING" || p.seat !== t.drawerSeat || !Array.isArray(ops)) return;
    const clean = ops.slice(0, 200).filter(validOp);
    if (!clean.length) return;
    for (const op of clean) {
      if (op.t === "undo") popLastGroup(t.strokes);
      else if (op.t === "clear") t.strokes.length = 0;
      else t.strokes.push(op);
    }
    t.lastDrawAt = Date.now();
    t.drewAnything = true;
    p.lastActiveTurn = t.id;
    const sock = this.sock(p);
    sock?.to(this.id).emit("draw", { ops: clean });
  }

  // ───────────────────────── chat & guesses ─────────────────────────
  chatMsg(p: Player, raw: string) {
    const text = String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, CHAT_MAX_LEN);
    if (!text) return;
    const now = Date.now();
    p.chatTimes = p.chatTimes.filter((x) => now - x < 3000);
    // 1 msg / 600 ms sustained, burst of 5
    if (p.chatTimes.length >= 5 || (p.chatTimes.length && now - p.chatTimes[p.chatTimes.length - 1] < 150)) {
      return this.sendTo(p, "chat", { id: chatSeq++, text: "Slow down! You're sending messages too fast.", channel: "system", color: "red" });
    }
    p.chatTimes.push(now);
    p.lastActiveTurn = this.turn.id;
    const shown = this.settings.profanityFilter ? filterProfanity(text, this.settings.language) : text;
    const t = this.turn;
    const isDrawer = p.seat === t.drawerSeat;
    const hasGuessed = t.guessed.includes(p.seat);

    if (t.state === "DRAWING" && isDrawer) return; // drawer can't chat while drawing
    if (t.state === "DRAWING" && hasGuessed) return this.guessedChannel(p, shown);
    if (t.state === "DRAWING" && t.word && p.joinTurn < t.id) {
      const g = normalize(text);
      if (g === t.word) return this.correctGuess(p);
      if (hamming(g, t.word) <= 1 || (g.length >= 3 && levenshtein1(g, t.word))) this.sendTo(p, "closeGuess", { text });
    }
    this.pushChat({ id: chatSeq++, from: p.seat, name: p.name, text: shown, channel: "all" });
  }

  private guessedChannel(p: Player, text: string) {
    const msg: ChatMsg = { id: chatSeq++, from: p.seat, name: p.name, text, channel: "guessed", color: "green" };
    for (const q of this.active) if (this.turn.guessed.includes(q.seat) || q.seat === this.turn.drawerSeat) this.sendTo(q, "chat", msg);
  }

  private correctGuess(p: Player) {
    const t = this.turn;
    const remaining = Math.max(0, t.deadline - Date.now());
    const drawMs = this.ms(this.settings.drawTime * 1000);
    const pts = guesserPoints(remaining, drawMs, t.guessed.length);
    t.guessed.push(p.seat);
    t.timeFactors.push(timeFactorPermille(remaining, drawMs));
    t.gains.set(p.seat, pts);
    p.score += pts;
    this.sendTo(p, "yourWord", { word: t.word! });
    this.broadcast("guessResolved", { seat: p.seat, hit: true, points: pts });
    this.system(`${p.name} guessed the word!`, "green");
    this.sound("correct");
    this.broadcastPlayers();
    this.checkAllGuessed();
  }

  // ───────────────────────── social / moderation ─────────────────────────
  voteKick(voter: Player, targetSeat: number) {
    const target = this.players[targetSeat];
    if (!target || target.gone || target === voter) return;
    const set = this.kickVotes.get(targetSeat) ?? new Set<number>();
    if (set.has(voter.seat)) return;
    set.add(voter.seat);
    this.kickVotes.set(targetSeat, set);
    const needed = Math.floor((this.active.length - 1) / 2) + 1;
    this.broadcast("voteKickUpdate", { targetSeat, votes: set.size, needed });
    this.system(`${voter.name} is voting to kick ${target.name} (${set.size}/${needed})`, "orange");
    if (set.size >= needed) this.removePlayer(target, "vote");
  }

  hostKick(p: Player, targetSeat: number) {
    if (!this.isPrivate || this.host !== p) return;
    const target = this.players[targetSeat];
    if (target && !target.gone && target !== p) this.removePlayer(target, "kicked");
  }

  rate(p: Player, like: boolean) {
    const t = this.turn;
    if (t.state !== "DRAWING" || p.seat === t.drawerSeat || t.likes.has(p.seat) || t.dislikes.has(p.seat)) return;
    (like ? t.likes : t.dislikes).add(p.seat);
    this.broadcast("rated", { like, likes: t.likes.size, dislikes: t.dislikes.size });
    this.system(`${p.name} ${like ? "liked" : "disliked"} the drawing!`, like ? "green" : "red");
  }

  report(p: Player, targetSeat: number, reason: string) {
    const target = this.players[targetSeat];
    if (!target) return;
    this.onReport({
      at: new Date().toISOString(), roomId: this.id, reporter: p.name, reporterSeat: p.seat, target: target.name, targetSeat,
      reason: String(reason).slice(0, 200), strokeCount: this.turn.drawerSeat === targetSeat ? this.turn.strokes.length : 0,
      strokes: this.turn.drawerSeat === targetSeat ? this.turn.strokes.slice(-500) : [],
    });
    this.sendTo(p, "chat", { id: chatSeq++, text: `Thanks, ${target.name} has been reported.`, channel: "system", color: "orange" });
  }

  // ───────────────────────── output helpers ─────────────────────────
  pub(p: Player): PublicPlayer {
    return {
      seat: p.seat, name: p.name, avatar: p.avatar, score: p.score, connected: p.connected, isHost: this.host === p,
      guessed: this.turn.guessed.includes(p.seat), isGuest: p.isGuest,
      spectating: this.state === "IN_GAME" && p.joinTurn >= this.turn.id && this.turn.drawerSeat !== p.seat,
    };
  }

  snapshotFor(p: Player): RoomSnapshot {
    const t = this.turn;
    const visibleChat = this.chat.filter((m) => m.channel !== "private");
    return {
      id: this.id, isPrivate: this.isPrivate, state: this.state, settings: this.settings,
      players: this.active.map((x) => this.pub(x)), round: this.round,
      turn: { drawerSeat: t.drawerSeat, state: t.state, deadline: t.deadline, pattern: t.pattern, revealed: t.revealed, likes: t.likes.size, dislikes: t.dislikes.size },
      strokes: t.state === "DRAWING" || t.state === "TURN_END" ? t.strokes : [],
      chat: visibleChat.slice(-100), you: p.seat, chainAddress: this.chainAddress, adapter: this.chain ? "fhevm" : "local", autostartAt: this.autostartAt,
    };
  }

  sendSnapshot(p: Player) {
    this.sendTo(p, "roomSnapshot", this.snapshotFor(p));
    const t = this.turn;
    if (t.word && t.state === "DRAWING" && (p.seat === t.drawerSeat || t.guessed.includes(p.seat))) this.sendTo(p, "yourWord", { word: t.word });
  }

  broadcastSnapshots() {
    for (const p of this.active) this.sendSnapshot(p);
  }

  broadcastPlayers() {
    for (const p of this.active) this.broadcast("playerUpdated", { player: this.pub(p) });
  }

  sock(p: Player): Sock | undefined {
    return p.socketId ? (this.io.sockets.sockets.get(p.socketId) as Sock | undefined) : undefined;
  }

  sendTo<E extends keyof ServerToClient>(p: Player, ev: E, ...args: Parameters<ServerToClient[E]>) {
    const s = this.sock(p);
    if (s) (s.emit as (e: string, ...a: unknown[]) => void)(ev, ...args);
  }

  broadcast<E extends keyof ServerToClient>(ev: E, ...args: Parameters<ServerToClient[E]>) {
    (this.io.to(this.id).emit as (e: string, ...a: unknown[]) => void)(ev, ...args);
  }

  sound(name: SoundName) {
    this.broadcast("sound", { name });
  }

  system(text: string, color: ChatMsg["color"] = "blue", only?: Player) {
    const m: ChatMsg = { id: chatSeq++, text, channel: "system", color };
    if (only) return this.sendTo(only, "chat", m);
    this.pushChat(m);
  }

  private pushChat(m: ChatMsg) {
    this.chat.push(m);
    if (this.chat.length > 100) this.chat.shift();
    this.broadcast("chat", m);
  }

  clearTimers() {
    clearTimeout(this.timer);
    clearTimeout(this.hintTimer);
    clearTimeout(this.idleTimer);
    clearTimeout(this.tickTimer);
  }

  dispose() {
    this.chain?.stop();
    this.clearTimers();
    clearTimeout(this.autostartTimer);
    for (const p of this.players) clearTimeout(p.disconnectTimer);
  }

  /** Debug-only: current blanks as text (used in tests). */
  blanks() {
    return this.turn.pattern ? blanksFromPattern(this.turn.pattern, this.turn.revealed).join("") : null;
  }
}

// ───────────────────────── utils ─────────────────────────
export function sanitizeName(n: unknown): string {
  const s = String(n ?? "").replace(/[<>\u0000-\u001f]/g, "").trim().slice(0, 20);
  return s || "Player";
}

export function sanitizeAvatar(a: unknown): Avatar {
  const arr = Array.isArray(a) ? a : [];
  const n = (v: unknown, max: number) => Math.max(0, Math.min(max - 1, Math.floor(Number(v)) || 0));
  return [n(arr[0], 18), n(arr[1], 31), n(arr[2], 24)];
}

function validOp(op: StrokeOp): boolean {
  if (!op || typeof op !== "object") return false;
  const inb = (x: unknown) => typeof x === "number" && Number.isFinite(x) && x >= -50 && x <= 850;
  switch (op.t) {
    case "begin": return inb(op.x) && inb(op.y) && [1, 2, 3, 4, 5].includes(op.size) && (op.tool === "brush" || op.tool === "eraser");
    case "pts": return Array.isArray(op.pts) && op.pts.length <= 2000 && op.pts.every(inb);
    case "end": return true;
    case "fill": return inb(op.x) && inb(op.y);
    case "undo": case "clear": return true;
    default: return false;
  }
}

/** Remove the last op group: a fill, or a begin..end stroke. */
export function popLastGroup(ops: StrokeOp[]) {
  if (!ops.length) return;
  const last = ops[ops.length - 1];
  if (last.t === "fill") { ops.pop(); return; }
  const id = "id" in last ? last.id : undefined;
  while (ops.length) {
    const o = ops.pop()!;
    if (o.t === "begin" && o.id === id) break;
    if (!("id" in o) || o.id !== id) { ops.push(o); break; }
  }
}

/** One insertion/deletion away (the "optional shifted comparison" from PRD §8.7). */
function levenshtein1(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) !== 1) return false;
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  let i = 0, j = 0, diff = 0;
  while (i < s.length && j < l.length) {
    if (s[i] === l[j]) { i++; j++; } else { diff++; j++; if (diff > 1) return false; }
  }
  return true;
}

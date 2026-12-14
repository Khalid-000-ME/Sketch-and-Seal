"use client";
import { create } from "zustand";
import { io, type Socket } from "socket.io-client";
import type {
  Avatar, ChatMsg, ClientToServer, PublicPlayer, RoomSnapshot, ServerToClient, Settings, StrokeOp, TurnGain,
} from "@sns/shared";
import { normalize, fitsPattern } from "@sns/shared";
import { play } from "./sound";

export type GameSocket = Socket<ServerToClient, ClientToServer>;

export interface Toast { id: number; text: string; kind: "info" | "success" | "error" | "warning" }

interface State {
  connected: boolean;
  room: RoomSnapshot | null;
  myWord: string | null;
  offers: { words: string[]; deadline: number } | null;
  turnEnd: { word: string; gains: TurnGain[]; likes: number; dislikes: number; reason: string } | null;
  roundBanner: number | null;
  ranking: { seat: number; name: string; score: number; avatar: Avatar }[] | null;
  chat: (ChatMsg & { pending?: boolean })[];
  toasts: Toast[];
  voteKicks: Record<number, { votes: number; needed: number }>;
  bursts: { id: number; like: boolean }[];
  muted: number[]; // seats muted locally (by name+seat key persisted)
  pendingGuessers: number[];
  chainLog: { id: number; t: number; text: string; kind: "enc" | "tx" | "dec" | "ok" | "err" }[];
  // drawing op stream (consumed by the canvas)
  opListeners: Set<(ops: StrokeOp[], reset?: StrokeOp[]) => void>;
}

let toastSeq = 1;
let localMsg = -1;

export const useGame = create<State>(() => ({
  connected: false,
  room: null,
  myWord: null,
  offers: null,
  turnEnd: null,
  roundBanner: null,
  ranking: null,
  chat: [],
  toasts: [],
  voteKicks: {},
  bursts: [],
  muted: [],
  pendingGuessers: [],
  chainLog: [],
  opListeners: new Set(),
}));

const set = useGame.setState;
const get = useGame.getState;

let logSeq = 1;
/** On-chain activity feed shown in the Zama panel. */
export function chainLog(text: string, kind: State["chainLog"][number]["kind"] = "tx") {
  set((s) => ({ chainLog: [...s.chainLog.slice(-39), { id: logSeq++, t: Date.now(), text, kind }] }));
}

export function toast(text: string, kind: Toast["kind"] = "info") {
  const id = toastSeq++;
  set((s) => ({ toasts: [...s.toasts, { id, text, kind }] }));
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 3500);
}

function patchPlayer(p: PublicPlayer) {
  set((s) => {
    if (!s.room) return {};
    const exists = s.room.players.some((x) => x.seat === p.seat);
    const players = exists ? s.room.players.map((x) => (x.seat === p.seat ? p : x)) : [...s.room.players, p];
    return { room: { ...s.room, players } };
  });
}

function patchRoom(fn: (r: RoomSnapshot) => Partial<RoomSnapshot>) {
  set((s) => (s.room ? { room: { ...s.room, ...fn(s.room) } } : {}));
}

function pushChat(m: ChatMsg & { pending?: boolean }) {
  set((s) => ({ chat: [...s.chat.slice(-150), m] }));
}

let socket: GameSocket | null = null;

/** On-chain: recover the word from the chain if we're allowed to (drawer after auto-pick / reload, or a correct guesser). */
function restoreWordFromChain() {
  const r = get().room;
  if (!r || r.adapter !== "fhevm" || !r.chainAddress || r.turn.state !== "DRAWING" || get().myWord) return;
  const self = r.players.find((p) => p.seat === r.you);
  if (r.turn.drawerSeat !== r.you && !self?.guessed) return;
  const addr = r.chainAddress;
  // retry: right after an auto-pick the decrypt permission can lag the DrawingStarted event by a block
  const attempt = (n: number): void => void import("@/fhe/client")
    .then(({ decryptWord }) => decryptWord(addr))
    .then((word) => {
      if (word && get().room?.turn.state === "DRAWING") {
        set({ myWord: word });
        if (get().room?.turn.drawerSeat === get().room?.you) chainLog(`Auto-picked word decrypted locally: draw it!`, "ok");
      } else if (!word && n > 0) setTimeout(() => attempt(n - 1), 4000);
    })
    .catch((e) => { if (n > 0) setTimeout(() => attempt(n - 1), 4000); else console.warn("word decrypt failed", e); });
  attempt(4);
}

export function serverUrl() {
  return process.env.NEXT_PUBLIC_SERVER_URL ?? `${location.protocol}//${location.hostname}:3001`;
}

export function getSocket(): GameSocket {
  if (socket) return socket;
  const url = serverUrl();
  socket = io(url, { transports: ["websocket"], autoConnect: true }) as GameSocket;
  const s = socket;

  s.on("connect", () => {
    set({ connected: true });
    // auto-reconnect to the same seat (PRD §16)
    const sess = loadSession();
    if (sess?.roomId && sess.token) {
      void import("@/fhe/client").then(({ sessionAddress }) =>
        s.emit("joinRoom", { roomId: sess.roomId!, name: sess.name, avatar: sess.avatar, token: sess.token, sessionKey: sessionAddress() }),
      );
    }
  });
  s.on("disconnect", () => {
    set({ connected: false });
    toast("Connection lost — reconnecting…", "warning");
  });
  s.on("session", ({ token, roomId }) => {
    const prev = loadSession();
    saveSession({ ...(prev ?? { name: "", avatar: [0, 0, 0] }), token, roomId });
  });
  s.on("roomSnapshot", (room) => {
    const sess = loadSession();
    if (sess) saveSession({ ...sess, roomId: room.id });
    set({ room, chat: room.chat, turnEnd: null, offers: null, myWord: room.turn.state === "DRAWING" ? get().myWord : null, ranking: room.state === "GAME_OVER" ? get().ranking : null, muted: loadMuted(room.id) });
    for (const l of get().opListeners) l([], room.strokes);
    restoreWordFromChain();
    // warm up the relayer SDK (WASM + keys) and the per-room decrypt signature before they're needed
    if (room.adapter === "fhevm") void import("@/fhe/client").then(({ prewarm }) => prewarm(room.chainAddress ?? undefined)).catch(() => {});
    if (typeof window !== "undefined" && !location.pathname.startsWith("/r/") && room.isPrivate) history.replaceState(null, "", `/r/${room.id}`);
  });
  s.on("error", ({ message }) => {
    toast(message, "error");
    if (/doesn't exist|kicked/.test(message)) clearSession();
  });
  s.on("playerJoined", ({ player }) => patchPlayer(player));
  s.on("playerUpdated", ({ player }) => patchPlayer(player));
  s.on("playerLeft", ({ seat }) => patchRoom((r) => ({ players: r.players.filter((p) => p.seat !== seat) })));
  s.on("kicked", ({ seat }) => {
    const me = get().room?.you;
    if (seat === me) {
      toast("You were kicked from the room.", "error");
      clearSession();
      set({ room: null });
      history.replaceState(null, "", "/");
      return;
    }
    patchRoom((r) => ({ players: r.players.filter((p) => p.seat !== seat) }));
  });
  s.on("hostChanged", ({ seat }) => patchRoom((r) => ({ players: r.players.map((p) => ({ ...p, isHost: p.seat === seat })) })));
  s.on("settingsUpdated", ({ settings }) => patchRoom(() => ({ settings })));
  s.on("autostart", ({ at }) => patchRoom(() => ({ autostartAt: at })));
  s.on("gameStarted", () => {
    set({ ranking: null });
    patchRoom(() => ({ state: "IN_GAME" }));
  });
  s.on("roundStart", ({ round }) => {
    patchRoom(() => ({ round }));
    set({ roundBanner: round });
    setTimeout(() => set({ roundBanner: null }), 2200);
  });
  s.on("turnChoosing", ({ drawerSeat, deadline, round }) => {
    set({ turnEnd: null, myWord: null, offers: null, voteKicks: {}, pendingGuessers: [] });
    patchRoom((r) => ({
      round, strokes: [],
      turn: { drawerSeat, state: "CHOOSING", deadline, pattern: null, revealed: {}, likes: 0, dislikes: 0 },
      players: r.players.map((p) => ({ ...p, guessed: false, spectating: false })),
    }));
    for (const l of get().opListeners) l([], []);
    // on-chain: the drawer decrypts its own encrypted offers (nobody else, not even the server, can)
    const r = get().room;
    if (r?.adapter === "fhevm" && r.chainAddress && drawerSeat === r.you) {
      const addr = r.chainAddress;
      chainLog("Your 3 word offers arrived encrypted — decrypting with your session key", "dec");
      void import("@/fhe/client")
        .then(({ decryptOffers }) => decryptOffers(addr, r.settings.wordChoices))
        .then((words) => { chainLog("Decrypted offers locally (only you can see them)", "ok"); if (get().room?.turn.state === "CHOOSING") set({ offers: { words, deadline } }); })
        .catch((e) => { console.error("decryptOffers failed", e); chainLog("Offer decryption failed", "err"); toast(`Couldn't decrypt your words: ${(e as Error).message.slice(0, 80)}`, "error"); });
    }
  });
  s.on("wordOffers", (o) => set({ offers: o }));
  s.on("turnDrawing", ({ drawerSeat, pattern, deadline }) => {
    if (get().room?.adapter === "fhevm") chainLog(`Length pattern publicly decrypted: ${pattern ?? "?"}`, "dec");
    set({ offers: null });
    patchRoom((r) => ({ turn: { ...r.turn, drawerSeat, state: "DRAWING", pattern, deadline } }));
    restoreWordFromChain();
  });
  s.on("yourWord", ({ word }) => set({ myWord: word }));
  s.on("draw", ({ ops }) => {
    for (const l of get().opListeners) l(ops);
  });
  s.on("chat", (m) => {
    if (m.from !== undefined && get().muted.includes(m.from)) return;
    pushChat(m);
  });
  s.on("guessPending", ({ seat }) => set((st) => ({ pendingGuessers: [...new Set([...st.pendingGuessers, seat])] })));
  s.on("guessResolved", ({ seat, hit }) => {
    set((st) => ({ pendingGuessers: st.pendingGuessers.filter((x) => x !== seat) }));
    if (hit) patchRoom((r) => ({ players: r.players.map((p) => (p.seat === seat ? { ...p, guessed: true } : p)) }));
    if (hit && seat === get().room?.you) play("correct");
  });
  s.on("closeGuess", ({ text }) => {
    pushChat({ id: localMsg--, text: `'${text}' is close!`, channel: "private", color: "orange" });
    play("close");
  });
  s.on("hint", ({ pos, char, pattern }) =>
    patchRoom((r) => ({ turn: { ...r.turn, pattern: pattern ?? r.turn.pattern, revealed: { ...r.turn.revealed, [pos]: char } } })),
  );
  s.on("turnClosing", ({ reason }) => {
    if (get().room?.adapter === "fhevm") chainLog(`${reason} Turn closed on-chain; revealing the word…`, "tx");
    patchRoom((r) => ({ turn: { ...r.turn, state: "TURN_END" } }));
  });
  s.on("turnEnd", (te) => {
    if (get().room?.adapter === "fhevm") chainLog(`Turn over — word publicly decrypted: "${te.word}"`, "dec");
    set({ turnEnd: te, offers: null });
    patchRoom((r) => ({ turn: { ...r.turn, state: "TURN_END" } }));
  });
  s.on("gameOver", ({ ranking }) => {
    set({ ranking, turnEnd: null });
    patchRoom((r) => ({ state: "GAME_OVER", turn: { ...r.turn, state: "NONE" } }));
  });
  s.on("voteKickUpdate", ({ targetSeat, votes, needed }) => set((st) => ({ voteKicks: { ...st.voteKicks, [targetSeat]: { votes, needed } } })));
  s.on("rated", ({ like, likes, dislikes }) => {
    const id = toastSeq++;
    set((st) => ({ bursts: [...st.bursts, { id, like }] }));
    setTimeout(() => set((st) => ({ bursts: st.bursts.filter((b) => b.id !== id) })), 1300);
    patchRoom((r) => ({ turn: { ...r.turn, likes, dislikes } }));
  });
  s.on("sound", ({ name }) => play(name));
  return s;
}

// ───────────── actions ─────────────
export function me(): PublicPlayer | undefined {
  const r = get().room;
  return r?.players.find((p) => p.seat === r.you);
}

/**
 * Chat & guess pipeline (PRD §12).
 * - local adapter: the server checks guesses, so we simply send.
 * - fhevm adapter: a message that fits the public pattern might be the answer, so its plaintext must not
 *   leave the client until the chain says "wrong". It's shown greyed ("pending") to the sender only and
 *   submitted as an encrypted guess; see fhe/guess.ts.
 */
export async function sendChat(text: string) {
  const r = get().room;
  if (!r) return;
  const t = text.trim();
  if (!t) return;
  const self = me();
  const candidate = r.adapter === "fhevm" && r.turn.state === "DRAWING" && self && !self.guessed && r.turn.drawerSeat !== r.you &&
    (r.turn.pattern ? fitsPattern(t, r.turn.pattern) : normalize(t).length > 0);
  if (!candidate) return void getSocket().emit("chat", { text: t });
  // the contract rejects guesses mined after the deadline: say so instead of sending a doomed tx
  if (Date.now() > r.turn.deadline - 3000) {
    return pushChat({ id: localMsg--, text: `Time's up: '${t}' wasn't sent`, channel: "private", color: "orange" });
  }
  const id = localMsg--;
  pushChat({ id, from: r.you, name: self?.name, text: t, channel: "private", color: "grey", pending: true });
  chainLog(`Encrypting guess "${t}" in your browser → submitGuess tx`, "enc");
  try {
    const { submitEncryptedGuess } = await import("@/fhe/guess");
    const verdict = await submitEncryptedGuess(r, t, (pendingIdx, handle) => getSocket().emit("guessPending", { pendingIdx, handle }));
    set((s) => ({ chat: s.chat.filter((m) => m.id !== id) }));
    chainLog(verdict.hit ? "Chain verdict: HIT — compared under FHE, server never saw it" : "Chain verdict: miss — now safe to publish", verdict.hit ? "ok" : "dec");
    if (!verdict.hit) {
      getSocket().emit("chat", { text: t }); // wrong → safe to publish
      verdict.closeP?.then((close) => close && pushChat({ id: localMsg--, text: `'${t}' is close!`, channel: "private", color: "orange" })).catch(() => {});
    } else set({ myWord: verdict.word ?? normalize(t) });
  } catch (e) {
    // keep the guess visible, marked as not counted, instead of silently dropping it
    const msg = (e as { shortMessage?: string; message?: string }).shortMessage ?? (e as Error).message ?? "";
    const why = /not drawing|deadline|ended/i.test(msg) ? "the turn ended before it landed" : "the transaction failed";
    set((s) => ({ chat: s.chat.map((m) => (m.id === id ? { ...m, pending: false, color: "red", text: `'${t}' didn't count: ${why}` } : m)) }));
    chainLog(`Encrypted guess failed: ${msg.slice(0, 60)}`, "err");
  }
}

/** Drawer picks a word: local → socket; on-chain → chooseWord(index) tx from the session key. */
export async function chooseWord(index: number) {
  const r = get().room;
  const offers = get().offers;
  if (!r) return;
  if (r.adapter !== "fhevm" || !r.chainAddress) return void getSocket().emit("chooseWord", { index });
  // past the deadline the contract only accepts autoPick, so a click here would just revert
  if (offers && Date.now() > offers.deadline) return;
  const addr = r.chainAddress;
  set({ offers: null, myWord: offers?.words[index] ?? null });
  try {
    const { roomContract, submitTx } = await import("@/fhe/client");
    chainLog(`chooseWord(${index}) tx — the word stays an encrypted handle`, "tx");
    await (await submitTx(() => roomContract(addr).chooseWord(index))).wait();
    chainLog("Word sealed on-chain", "ok");
    toast("Word sealed on-chain", "success");
  } catch (e) {
    toast(`chooseWord failed: ${(e as Error).message.slice(0, 80)}`, "error");
  }
}

export function toggleMute(seat: number) {
  const r = get().room;
  if (!r) return;
  const muted = get().muted.includes(seat) ? get().muted.filter((x) => x !== seat) : [...get().muted, seat];
  set({ muted });
  localStorage.setItem(`sns:muted:${r.id}`, JSON.stringify(muted));
}

function loadMuted(roomId: string): number[] {
  try { return JSON.parse(localStorage.getItem(`sns:muted:${roomId}`) ?? "[]"); } catch { return []; }
}

// ───────────── session (reconnect token) ─────────────
export interface Session { token?: string; roomId?: string; name: string; avatar: Avatar }
export function loadSession(): Session | null {
  try { return JSON.parse(sessionStorage.getItem("sns:session") ?? "null"); } catch { return null; }
}
export function saveSession(s: Session) {
  sessionStorage.setItem("sns:session", JSON.stringify(s));
}
export function clearSession() {
  const s = loadSession();
  if (s) saveSession({ name: s.name, avatar: s.avatar });
}

export function leaveRoom() {
  getSocket().emit("leaveRoom");
  clearSession();
  set({ room: null, chat: [], ranking: null, turnEnd: null, offers: null, myWord: null });
  history.replaceState(null, "", "/");
}

export type { Settings };

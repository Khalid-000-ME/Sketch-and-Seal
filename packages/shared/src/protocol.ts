/** Socket protocol + data models (PRD §19). */

export type Avatar = [color: number, eyes: number, mouth: number];
export const AVATAR_COLORS = 18;
export const AVATAR_EYES = 31;
export const AVATAR_MOUTHS = 24;

export type WordMode = "normal" | "hidden" | "combination";
export type RoomState = "LOBBY" | "IN_GAME" | "GAME_OVER";
export type TurnState = "NONE" | "CHOOSING" | "DRAWING" | "TURN_END" | "ROUND_END";

export interface Settings {
  maxPlayers: number; // 2..20
  language: string;
  drawTime: number; // 15..240 s
  rounds: number; // 2..10
  wordMode: WordMode;
  wordChoices: number; // 1..5
  hints: number; // 0..5
  customWords: string[]; // ≥10 when used
  customOnly: boolean;
  profanityFilter: boolean;
  onchainVotekick: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  maxPlayers: 8,
  language: "en",
  drawTime: 80,
  rounds: 3,
  wordMode: "normal",
  wordChoices: 3,
  hints: 2,
  customWords: [],
  customOnly: false,
  profanityFilter: true,
  onchainVotekick: false,
};

export function clampSettings(s: Partial<Settings>, base: Settings = DEFAULT_SETTINGS): Settings {
  const n = (v: unknown, lo: number, hi: number, d: number) => {
    const x = Math.round(Number(v));
    return Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d;
  };
  const m = { ...base, ...s };
  return {
    maxPlayers: n(m.maxPlayers, 2, 20, base.maxPlayers),
    language: typeof m.language === "string" ? m.language.slice(0, 8) : "en",
    drawTime: n(m.drawTime, 15, 240, base.drawTime),
    rounds: n(m.rounds, 2, 10, base.rounds),
    wordMode: (["normal", "hidden", "combination"] as const).includes(m.wordMode as WordMode) ? m.wordMode : "normal",
    wordChoices: n(m.wordChoices, 1, 5, base.wordChoices),
    hints: n(m.hints, 0, 5, base.hints),
    customWords: Array.isArray(m.customWords) ? m.customWords.slice(0, 500).map((w) => String(w).slice(0, 32)) : [],
    customOnly: !!m.customOnly,
    profanityFilter: !!m.profanityFilter,
    onchainVotekick: !!m.onchainVotekick,
  };
}

export interface PublicPlayer {
  seat: number;
  name: string;
  avatar: Avatar;
  score: number;
  connected: boolean;
  isHost: boolean;
  guessed: boolean;
  isGuest: boolean;
  spectating: boolean; // joined mid-turn
}

export interface ChatMsg {
  id: number;
  from?: number; // seat
  name?: string;
  text: string;
  channel: "all" | "guessed" | "system" | "private";
  color?: "green" | "blue" | "red" | "orange" | "grey";
}

export type StrokeOp =
  | { t: "begin"; id: number; tool: "brush" | "eraser"; color: number; size: 1 | 2 | 3 | 4 | 5; x: number; y: number }
  | { t: "pts"; id: number; pts: number[] }
  | { t: "end"; id: number }
  | { t: "fill"; id: number; color: number; x: number; y: number }
  | { t: "undo" }
  | { t: "clear" };

export interface TurnView {
  drawerSeat: number;
  state: TurnState;
  deadline: number; // epoch ms
  pattern: string | null; // public length pattern (null in hidden mode)
  revealed: Record<number, string>;
  likes: number;
  dislikes: number;
}

export interface RoomSnapshot {
  id: string;
  isPrivate: boolean;
  state: RoomState;
  settings: Settings;
  players: PublicPlayer[];
  round: number;
  turn: TurnView;
  strokes: StrokeOp[];
  chat: ChatMsg[];
  you: number; // your seat
  chainAddress: string | null;
  adapter: "local" | "fhevm";
  autostartAt: number | null;
}

export interface TurnGain { seat: number; points: number }

/** client → server */
export interface ClientToServer {
  quickPlay: (p: { lang: string; name: string; avatar: Avatar; token?: string; sessionKey?: string }) => void;
  createPrivate: (p: { name: string; avatar: Avatar; token?: string; sessionKey?: string }) => void;
  joinRoom: (p: { roomId: string; name: string; avatar: Avatar; token?: string; sessionKey?: string }) => void;
  leaveRoom: () => void;
  updateSettings: (p: { settings: Partial<Settings> }) => void;
  startGame: () => void;
  chooseWord: (p: { index: number }) => void;
  draw: (p: { ops: StrokeOp[] }) => void;
  chat: (p: { text: string }) => void;
  guessPending: (p: { pendingIdx: number; handle: string }) => void;
  voteKick: (p: { targetSeat: number }) => void;
  kick: (p: { targetSeat: number }) => void;
  rate: (p: { like: boolean }) => void;
  report: (p: { targetSeat: number; reason: string }) => void;
  playAgain: () => void;
}

/** server → client */
export interface ServerToClient {
  roomSnapshot: (room: RoomSnapshot) => void;
  session: (p: { token: string; roomId: string }) => void;
  error: (p: { message: string }) => void;
  playerJoined: (p: { player: PublicPlayer }) => void;
  playerLeft: (p: { seat: number }) => void;
  playerUpdated: (p: { player: PublicPlayer }) => void;
  hostChanged: (p: { seat: number }) => void;
  settingsUpdated: (p: { settings: Settings }) => void;
  gameStarted: () => void;
  turnChoosing: (p: { drawerSeat: number; deadline: number; round: number }) => void;
  wordOffers: (p: { words: string[]; deadline: number }) => void; // drawer only (local adapter) / decrypted client-side (fhevm)
  turnDrawing: (p: { drawerSeat: number; pattern: string | null; deadline: number }) => void;
  yourWord: (p: { word: string }) => void; // drawer + correct guessers
  draw: (p: { ops: StrokeOp[] }) => void;
  chat: (m: ChatMsg) => void;
  guessPending: (p: { seat: number }) => void;
  guessResolved: (p: { seat: number; hit: boolean; points: number }) => void;
  closeGuess: (p: { text: string }) => void;
  hint: (p: { pos: number; char: string; pattern?: string }) => void;
  turnEnd: (p: { word: string; gains: TurnGain[]; likes: number; dislikes: number; reason: string }) => void;
  /** On-chain: the contract closed the turn; the word's public reveal follows in a block or two. */
  turnClosing: (p: { reason: string }) => void;
  roundStart: (p: { round: number }) => void;
  gameOver: (p: { ranking: { seat: number; name: string; score: number; avatar: Avatar }[] }) => void;
  voteKickUpdate: (p: { targetSeat: number; votes: number; needed: number }) => void;
  kicked: (p: { seat: number; reason: string }) => void;
  rated: (p: { like: boolean; likes: number; dislikes: number }) => void;
  autostart: (p: { at: number | null }) => void;
  sound: (p: { name: SoundName }) => void;
}

export type SoundName = "join" | "leave" | "tick" | "correct" | "turnEnd" | "roundEnd" | "gameOver" | "close";

export const CHAT_MAX_LEN = 100;
export const CHOOSE_TIME_MS = 15_000;
export const TURN_END_MS = 5_000;
export const ROUND_END_MS = 3_000;
export const AUTOSTART_MS = 5_000;
export const RECONNECT_GRACE_MS = 60_000;
export const DRAWER_IDLE_MS = 25_000;
export const AFK_TURNS = 3;

/** 26-colour classic palette (index = colour id in StrokeOp). Ids ≥ 26 encode custom 0xRRGGBB + 26. */
export const PALETTE: string[] = [
  "#ffffff", "#c1c1c1", "#ef130b", "#ff7100", "#ffe400", "#00cc00", "#00b2ff", "#231fd3", "#a300ba", "#d37caa", "#a0522d", "#592f2a", "#ecbcb4",
  "#000000", "#4c4c4c", "#740b07", "#c23800", "#e8a200", "#005510", "#00569e", "#0e0865", "#550069", "#a75574", "#63300d", "#492f31", "#d1a3a4",
];
export function colorOf(id: number): string {
  if (id < PALETTE.length) return PALETTE[id];
  return "#" + (id - PALETTE.length).toString(16).padStart(6, "0");
}
export function customColorId(hex: string): number {
  return PALETTE.length + parseInt(hex.replace("#", ""), 16);
}
export const BRUSH_SIZES: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 4, 2: 10, 3: 20, 4: 32, 5: 48 };
export const CANVAS_W = 800;
export const CANVAS_H = 600;

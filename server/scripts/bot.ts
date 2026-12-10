/**
 * A simple bot player for testing: `npx tsx scripts/bot.ts <roomId> [name]`.
 * Plays fair: it only sees the public pattern + hints and guesses from the word list.
 */
import { io } from "socket.io-client";
import { WORDS_EN, lengthPattern, type StrokeOp } from "@sns/shared";
import { DOODLES, Pen } from "./doodles";

const [roomId, name = "SealBot"] = process.argv.slice(2);
const s = io(process.env.SERVER ?? "http://localhost:3001", { transports: ["websocket"] });
let me = -1, pattern: string | null = null, revealed: Record<number, string> = {}, tried = new Set<string>(), guessed = false;
let guessTimer: NodeJS.Timeout | undefined;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (text: string) => s.emit("chat", { text });

s.on("connect", () => s.emit("joinRoom", { roomId, name, avatar: [5, 7, 3] }));
s.on("roomSnapshot", (r) => { me = r.you; console.log(`joined room ${r.id} as seat ${me}`); });
s.on("error", (e) => console.log("error:", e.message));
s.on("playerJoined", ({ player }) => setTimeout(() => say(`hi ${player.name}! 👋`), 800));
s.on("gameStarted", () => setTimeout(() => say("good luck, have fun! 🦭"), 1000));

s.on("wordOffers", async ({ words }) => {
  await sleep(2500);
  // prefer a word the bot knows how to draw
  const known = words.map((w: string, i: number) => (DOODLES[w] ? i : -1)).filter((i: number) => i >= 0);
  const i = known.length ? known[Math.floor(Math.random() * known.length)] : Math.floor(Math.random() * words.length);
  console.log("drawing:", words[i]);
  s.emit("chooseWord", { index: i });
});

s.on("yourWord", async ({ word }) => {
  if (guessed) return;
  await sleep(1000);
  const pen = new Pen();
  if (DOODLES[word]) DOODLES[word](pen);
  else {
    // unknown word: hint the shape honestly via the number of words/letters with dashes, no letters
    say("this one is hard to draw, sorry! 😅");
    let x = 120;
    for (const part of word.split(/[ -]/)) { for (let i = 0; i < part.length; i++) { pen.line([[x, 300], [x + 30, 300]], 13, 3); x += 45; } x += 45; }
  }
  for (const group of pen.ops) { s.emit("draw", { ops: group }); await sleep(250); }
});

function scheduleGuess() {
  clearTimeout(guessTimer);
  guessTimer = setTimeout(() => {
    if (guessed || !pattern) return;
    const cands = WORDS_EN.filter((w) => lengthPattern(w) === pattern && !tried.has(w) && Object.entries(revealed).every(([p, c]) => w[Number(p)] === c));
    if (cands.length) {
      const w = cands[Math.floor(Math.random() * cands.length)];
      tried.add(w);
      say(w);
    }
    scheduleGuess();
  }, 7000 + Math.random() * 6000);
}

s.on("turnChoosing", () => { pattern = null; revealed = {}; tried = new Set(); guessed = false; clearTimeout(guessTimer); });
s.on("turnDrawing", ({ drawerSeat, pattern: p }) => { pattern = p; if (drawerSeat !== me) scheduleGuess(); });
s.on("hint", ({ pos, char, pattern: p }) => { revealed[pos] = char; if (p) pattern = p; });
s.on("guessResolved", ({ seat, hit }) => { if (seat === me && hit) { guessed = true; clearTimeout(guessTimer); setTimeout(() => say("yay 🎉"), 800); } });
s.on("turnEnd", ({ word }) => { clearTimeout(guessTimer); console.log("word was", word); });
s.on("gameOver", ({ ranking }) => { console.log("game over", ranking.map((r) => `${r.name}:${r.score}`).join(" ")); setTimeout(() => say("gg! 🏆"), 1000); });
s.on("kicked", ({ seat }) => { if (seat === me) { console.log("kicked"); process.exit(0); } });

import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { io as ioc, type Socket } from "socket.io-client";
import { createGameServer } from "../src/index";
import { lengthPattern, type ClientToServer, type ServerToClient, type ChatMsg, type RoomSnapshot } from "@sns/shared";

type C = Socket<ServerToClient, ClientToServer>;
let srv: ReturnType<typeof createGameServer>;
let url = "";

async function boot(timeScale: number) {
  srv?.close();
  srv = createGameServer({ port: 0, timeScale, quiet: true });
  url = `http://localhost:${await srv.ready}`;
}
before(() => boot(0.3));
after(() => srv.close());

function client(): C {
  return ioc(url, { transports: ["websocket"], forceNew: true }) as C;
}
let LABEL = "";
function once<E extends keyof ServerToClient>(c: C, ev: E, pred: (...a: Parameters<ServerToClient[E]>) => boolean = () => true, ms = 5000) {
  return new Promise<Parameters<ServerToClient[E]>[0]>((res, rej) => {
    const t = setTimeout(() => rej(new Error(`timeout waiting for ${String(ev)} after ${LABEL}`)), ms);
    const h = (...a: Parameters<ServerToClient[E]>) => {
      if (pred(...a)) { clearTimeout(t); (c.off as any)(ev, h); res(a[0]); }
    };
    (c.on as any)(ev, h);
  });
}
function collect(c: C) {
  const chat: ChatMsg[] = [];
  c.on("chat", (m) => chat.push(m));
  return chat;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("private room: full turn — choose, draw relay, wrong/close/correct guesses, guessed channel, turn end", async () => {
  const [host, bob, carol] = [client(), client(), client()];
  const chats = [collect(host), collect(bob), collect(carol)];
  host.emit("createPrivate", { name: "Host", avatar: [1, 2, 3] });
  const snap = (await once(host, "roomSnapshot")) as RoomSnapshot;
  assert.equal(snap.isPrivate, true);
  host.emit("updateSettings", { settings: { drawTime: 30, rounds: 2, hints: 0 } });
  await once(host, "settingsUpdated");

  bob.emit("joinRoom", { roomId: snap.id, name: "Bob", avatar: [0, 0, 0] });
  await once(bob, "roomSnapshot");
  carol.emit("joinRoom", { roomId: snap.id, name: "Carol", avatar: [0, 0, 0] });
  await once(carol, "roomSnapshot");

  // non-host can't start
  bob.emit("startGame");
  const offersP = once(host, "wordOffers");
  host.emit("startGame");
  const { words } = (await offersP) as { words: string[] };
  assert.equal(words.length, 3);
  const word = words[1];

  const drawingP = once(bob, "turnDrawing");
  const hostWordP = once(host, "yourWord");
  host.emit("chooseWord", { index: 1 });
  const drawing = (await drawingP) as { pattern: string };
  assert.equal(drawing.pattern, lengthPattern(word));
  assert.equal(((await hostWordP) as { word: string }).word, word);

  // stroke relay to others, not the sender
  const drawP = once(carol, "draw");
  host.emit("draw", { ops: [{ t: "begin", id: 1, tool: "brush", color: 13, size: 2, x: 10, y: 10 }, { t: "pts", id: 1, pts: [20, 20, 30, 30] }, { t: "end", id: 1 }] });
  assert.equal(((await drawP) as any).ops.length, 3);
  // non-drawer can't draw
  bob.emit("draw", { ops: [{ t: "clear" }] });

  // wrong guess → visible to all
  bob.emit("chat", { text: "definitely wrong" });
  await once(carol, "chat", (m) => m.text === "definitely wrong").catch((e) => { console.log("CHATS", JSON.stringify(chats)); throw e; });

  // close guess → private hint for bob
  const close = word.slice(0, -1) + (word.endsWith("q") ? "x" : "q");
  const closeP = once(bob, "closeGuess");
  await sleep(200);
  bob.emit("chat", { text: close });
  await closeP;

  // correct guess → hidden, system message, bob gets the word
  await sleep(200);
  const bobWordP = once(bob, "yourWord");
  const sysP = once(carol, "chat", (m) => m.channel === "system" && /Bob guessed the word/.test(m.text));
  bob.emit("chat", { text: word.toUpperCase() });
  LABEL="sys"; await sysP;
  assert.equal(((await bobWordP) as { word: string }).word, word);
  assert.ok(!chats[2].some((m) => m.text.toLowerCase() === word), "the correct guess must never reach other players");

  // guessed channel: bob's chat reaches host (drawer) but not carol
  const hostGreenP = once(host, "chat", (m) => m.channel === "guessed" && m.text === "gg");
  await sleep(200);
  bob.emit("chat", { text: "gg" });
  LABEL="green"; await hostGreenP;
  await sleep(100);
  assert.ok(!chats[2].some((m) => m.text === "gg"), "guessed channel leaked to a non-guesser");

  // drawer can't chat while drawing
  host.emit("chat", { text: "the drawer speaks" });

  // carol guesses → everyone guessed → turn ends with gains
  const endP = once(carol, "turnEnd");
  await sleep(200);
  carol.emit("chat", { text: word });
  const end = (await endP) as { word: string; gains: { seat: number; points: number }[] };
  assert.equal(end.word, word);
  const g = Object.fromEntries(end.gains.map((x) => [x.seat, x.points]));
  assert.ok(g[1] > g[2], "first guesser earns more");
  assert.ok(g[0] > 0, "drawer earns points");
  await sleep(100);
  assert.ok(!chats[1].some((m) => m.text === "the drawer speaks"));

  // next turn: bob is choosing
  const ch = (await once(bob, "turnChoosing")) as { drawerSeat: number };
  assert.equal(ch.drawerSeat, 1);
  for (const c of [host, bob, carol]) c.close();
});

test("votekick bans; quick play matchmaking + autostart; reconnect keeps the seat", async () => {
  const a = client(), b = client(), c = client();
  a.emit("quickPlay", { lang: "en", name: "A", avatar: [0, 0, 0] });
  const sa = (await once(a, "roomSnapshot")) as RoomSnapshot;
  const tokB = once(b, "session");
  b.emit("quickPlay", { lang: "en", name: "B", avatar: [0, 0, 0] });
  const sb = (await once(b, "roomSnapshot")) as RoomSnapshot;
  assert.equal(sb.id, sa.id, "quick play joins the fullest public room");
  const { token } = (await tokB) as { token: string };
  // autostart with ≥2 players
  await once(a, "turnChoosing", () => true, 3000);

  c.emit("quickPlay", { lang: "en", name: "C", avatar: [0, 0, 0] });
  await once(c, "roomSnapshot");

  // reconnect: B drops and comes back with its token → same seat
  b.close();
  await sleep(100);
  const b2 = client();
  b2.emit("quickPlay", { lang: "en", name: "B", avatar: [0, 0, 0], token });
  const sb2 = (await once(b2, "roomSnapshot")) as RoomSnapshot;
  assert.equal(sb2.you, sb.you);

  // votekick C: 3 players → need floor(2/2)+1 = 2 votes
  const kickedP = once(a, "kicked");
  a.emit("voteKick", { targetSeat: 2 });
  b2.emit("voteKick", { targetSeat: 2 });
  const k = (await kickedP) as { seat: number; reason: string };
  assert.deepEqual(k, { seat: 2, reason: "vote" });
  for (const s of [a, b2, c]) s.close();
});

test("game reaches game over with a ranking (players stay active so AFK doesn't kick them)", async () => {
  await boot(0.05);
  const a = client(), b = client();
  for (const c of [a, b]) c.on("turnChoosing", () => setTimeout(() => c.emit("chat", { text: "hi" }), 20));
  a.emit("createPrivate", { name: "A", avatar: [0, 0, 0] });
  const s = (await once(a, "roomSnapshot")) as RoomSnapshot;
  a.emit("updateSettings", { settings: { drawTime: 15, rounds: 2, hints: 1, wordChoices: 1 } });
  b.emit("joinRoom", { roomId: s.id, name: "B", avatar: [0, 0, 0] });
  await once(b, "roomSnapshot");
  a.emit("startGame");
  const over = (await once(a, "gameOver", () => true, 15000)) as { ranking: unknown[] };
  assert.equal(over.ranking.length, 2);
  a.close(); b.close();
});

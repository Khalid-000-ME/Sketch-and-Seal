import { createServer } from "node:http";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Server } from "socket.io";
import type { ClientToServer, ServerToClient } from "@sns/shared";
import { Room, type IO, type Player, type Sock } from "./room";
import { startKeeper } from "./chain/keeper";
import { chainEnabled, getChainEnv } from "./chain/env";

const PORT = Number(process.env.PORT ?? 3001);
const TIME_SCALE = Number(process.env.SNS_TIME_SCALE ?? 1);
const REPORTS = resolve(process.env.SNS_REPORTS_FILE ?? "data/reports.jsonl");

export function createGameServer(opts: { port?: number; timeScale?: number; quiet?: boolean; chain?: boolean } = {}) {
  const rooms = new Map<string, Room>();
  const http = createServer((req, res) => {
    res.setHeader("access-control-allow-origin", "*");
    if (req.url === "/health") return void res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    if (req.url === "/rooms") {
      const list = [...rooms.values()]
        .filter((r) => !r.isPrivate)
        .map((r) => ({ id: r.id, lang: r.settings.language, players: r.active.length, max: r.settings.maxPlayers, state: r.state, round: r.round, rounds: r.settings.rounds }));
      res.setHeader("content-type", "application/json");
      return void res.end(JSON.stringify(list));
    }
    res.statusCode = 404;
    res.end();
  });
  const io: IO = new Server<ClientToServer, ServerToClient>(http, { cors: { origin: "*" }, maxHttpBufferSize: 256_000 });
  const timing = { scale: opts.timeScale ?? TIME_SCALE };

  const onReport = (r: object) => {
    try {
      mkdirSync(dirname(REPORTS), { recursive: true });
      appendFileSync(REPORTS, JSON.stringify(r) + "\n");
    } catch (e) {
      console.error("report write failed", e);
    }
  };

  const newRoom = (isPrivate: boolean, lang: string) => {
    const r = new Room(io, { isPrivate, lang, chain: opts.chain ?? chainEnabled() }, timing, onReport);
    rooms.set(r.id, r);
    return r;
  };

  // empty-room GC: delete 60 s after a room empties
  const gc = setInterval(() => {
    for (const [id, r] of rooms) if (r.emptySince && Date.now() - r.emptySince > 60_000 * timing.scale) { r.dispose(); rooms.delete(id); }
  }, 5_000);

  io.on("connection", (socket: Sock) => {
    let room: Room | undefined;
    let me: Player | undefined;
    const enter = (r: Room, name: string, avatar: unknown, token?: string, sessionKey?: string) => {
      if (room && me) leave();
      const p = r.addPlayer(socket, name, avatar as never, token, sessionKey);
      if (p) { room = r; me = p; }
    };
    const leave = () => {
      if (room && me) {
        socket.leave(room.id);
        room.removePlayer(me, "left");
      }
      room = undefined;
      me = undefined;
    };
    const guard = <A extends unknown[]>(fn: (r: Room, p: Player, ...a: A) => void) => (...a: A) => {
      if (!room || !me || me.gone) return;
      try { fn(room, me, ...a); } catch (e) { console.error(e); }
    };

    socket.on("quickPlay", ({ lang, name, avatar, token, sessionKey }) => {
      const l = typeof lang === "string" ? lang : "en";
      // reconnect if the token still owns a seat somewhere
      if (token) for (const r of rooms.values()) if (r.players.some((p) => p.token === token && !p.gone)) return enter(r, name, avatar, token, sessionKey);
      // fullest non-full public room in this language, else create one
      const candidates = [...rooms.values()]
        .filter((r) => !r.isPrivate && r.settings.language === l && !r.isFull() && r.state !== "GAME_OVER" && !(token && r.banned.has(token)))
        .sort((a, b) => b.active.length - a.active.length);
      enter(candidates[0] ?? newRoom(false, l), name, avatar, token, sessionKey);
    });
    socket.on("createPrivate", ({ name, avatar, token, sessionKey }) => enter(newRoom(true, "en"), name, avatar, token, sessionKey));
    socket.on("joinRoom", ({ roomId, name, avatar, token, sessionKey }) => {
      const r = rooms.get(String(roomId));
      if (!r) return void socket.emit("error", { message: "That room doesn't exist (anymore)." });
      enter(r, name, avatar, token, sessionKey);
    });
    socket.on("leaveRoom", leave);
    socket.on("updateSettings", guard((r, p, { settings }) => r.updateSettings(p, settings)));
    socket.on("startGame", guard((r, p) => r.requestStart(p)));
    socket.on("chooseWord", guard((r, p, { index }) => r.chooseWord(p, Number(index))));
    socket.on("draw", guard((r, p, { ops }) => r.draw(p, ops)));
    socket.on("chat", guard((r, p, { text }) => {
      if (process.env.SNS_LOG_CHAT) console.log(`[chat-in] ${r.id} seat ${p.seat}: ${JSON.stringify(text)}`);
      r.chatMsg(p, text);
    }));
    socket.on("guessPending", guard((r, p) => r.broadcast("guessPending", { seat: p.seat })));
    socket.on("voteKick", guard((r, p, { targetSeat }) => r.voteKick(p, Number(targetSeat))));
    socket.on("kick", guard((r, p, { targetSeat }) => r.hostKick(p, Number(targetSeat))));
    socket.on("rate", guard((r, p, { like }) => r.rate(p, !!like)));
    socket.on("report", guard((r, p, { targetSeat, reason }) => r.report(p, Number(targetSeat), reason)));
    socket.on("playAgain", guard((r, p) => r.playAgain(p)));
    socket.on("disconnect", () => {
      if (room && me && !me.gone) room.onDisconnect(me);
    });
  });

  const port = opts.port ?? PORT;
  const ready = new Promise<number>((res) => http.listen(port, () => res((http.address() as { port: number }).port)));
  const close = () => {
    clearInterval(gc);
    for (const r of rooms.values()) r.dispose();
    io.close();
    http.close();
  };
  return { io, rooms, ready, close };
}

const isMain = import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("src/index.ts");
if (isMain) {
  const srv = createGameServer();
  srv.ready.then((port) => {
    console.log(`Sketch & Seal realtime server on :${port} (time scale ${TIME_SCALE})`);
    if (chainEnabled()) {
      getChainEnv().then(() => startKeeper()).catch((e) => console.error("[chain] failed to start:", e));
      console.log("CHAIN=fhevm → word, guesses, hints and scores live in SketchRoom; this server never sees the word.");
    } else console.log("CHAIN not set → local adapter (dev only): the server knows the word and checks guesses itself. Set CHAIN=fhevm for on-chain mode.");
  });
}

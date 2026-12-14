/**
 * On-chain bots for CHAIN=fhevm: `npx tsx scripts/chainbots.ts [count]` (env: RPC_URL, SERVER).
 * Bot 1 creates a private room and prints the invite link; the rest join it. When a human joins,
 * the host bot hands nothing over: it simply starts the game. Bots play like the web client:
 * burner session keys, client-side decrypt of offers, encrypted guesses, plaintext only after a miss.
 */
import { io } from "socket.io-client";
import { Contract, JsonRpcProvider, Wallet } from "ethers";
import { createRequire } from "node:module";
import { WORDS_EN, MAX_CHARS, encodeChars, wordIdOf, GUESS_SENTINEL_ID, lengthPattern } from "@sns/shared";
import { createMockFhe, toHex, type FheLike } from "@sns/shared/src/fhe";
import { DOODLES, Pen } from "./doodles";

const ABI = createRequire(import.meta.url)("@sns/shared/abi/SketchRoom.json").abi;
const COUNT = Number(process.argv[2] ?? 4);
const SERVER = process.env.SERVER ?? "http://localhost:3001";
const WEB = process.env.WEB ?? "http://localhost:3000";
const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const LOCAL = RPC.includes("127.0.0.1") || RPC.includes("localhost");
const NAMES = ["Pip", "Marlo", "Juno", "Biscuit", "Tofu", "Ziggy"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const provider = new JsonRpcProvider(RPC, undefined, { pollingInterval: LOCAL ? 500 : 1000, polling: true });
const fhe: FheLike = LOCAL
  ? await createMockFhe(provider)
  : ((await (await import("@zama-fhe/relayer-sdk/node")).createInstance({ ...(await import("@zama-fhe/relayer-sdk/node")).SepoliaConfig, network: RPC })) as unknown as FheLike);

async function userDecrypt(w: Wallet, addr: string, handles: string[]) {
  const kp = fhe.generateKeypair();
  const start = Math.floor(Date.now() / 1000);
  const eip = fhe.createEIP712(kp.publicKey, [addr], start, 1);
  const sig = await w.signTypedData(eip.domain as never, { UserDecryptRequestVerification: (eip.types as any).UserDecryptRequestVerification }, eip.message);
  return fhe.userDecrypt(handles.map((handle) => ({ handle, contractAddress: addr })), kp.privateKey, kp.publicKey, sig, [addr], w.address, start, 1);
}

function bot(i: number, roomId: string | null, onRoom?: (id: string) => void) {
  const name = NAMES[i];
  const key = new Wallet(Wallet.createRandom().privateKey, provider);
  const s = io(SERVER, { transports: ["websocket"], forceNew: true, query: { bot: "1" } });
  const log = (...a: unknown[]) => console.log(`[${name}]`, ...a);
  const say = (text: string) => s.emit("chat", { text });
  let me = -1, addr = "", pattern: string | null = null, revealed: Record<number, string> = {};
  let tried = new Set<string>(), guessed = false, busy = false, started = false;
  let timer: NodeJS.Timeout | undefined;
  let myWord: string | null = null;

  s.on("connect", () => {
    const base = { name, avatar: [i % 8, (i * 3) % 8, (i * 5) % 8], sessionKey: key.address };
    if (roomId) s.emit("joinRoom", { roomId, ...base });
    else s.emit("createPrivate", base);
  });
  s.on("error", (e) => log("error:", e.message));
  s.on("roomSnapshot", (r) => {
    me = r.you;
    if (r.chainAddress) addr = r.chainAddress;
    if (onRoom && !roomId) {
      roomId = r.id;
      s.emit("updateSettings", { settings: { drawTime: LOCAL ? 80 : 240, rounds: 2, hints: 1 } });
      onRoom(r.id);
    }
  });
  s.on("playerJoined", ({ player }) => {
    if (onRoom && !started && !NAMES.includes(player.name)) {
      started = true;
      setTimeout(() => say(`hi ${player.name}! starting in 5 s`), 500);
      setTimeout(() => s.emit("startGame"), 5500);
    }
  });

  s.on("turnChoosing", async ({ drawerSeat }) => {
    pattern = null; revealed = {}; tried = new Set(); guessed = false; clearTimeout(timer);
    if (drawerSeat !== me) return;
    for (let k = 0; k < 30 && !addr; k++) await sleep(1000);
    try {
      const room = new Contract(addr, ABI, key);
      const offers: string[] = (await room.offers()).slice(0, 3);
      const clear = await userDecrypt(key, addr, offers);
      const words = offers.map((h) => WORDS_EN[Number(clear[h])]);
      const known = words.map((w, j) => (DOODLES[w] ? j : -1)).filter((j) => j >= 0);
      const pick = known.length ? known[Math.floor(Math.random() * known.length)] : 0;
      log("drawing", words[pick]);
      myWord = words[pick];
      await (await room.chooseWord(pick)).wait();
    } catch (e) { log("choose failed:", (e as Error).message); }
  });

  async function guess(text: string) {
    const c = new Contract(addr, ABI, key);
    const input = fhe.createEncryptedInput(addr, key.address);
    const id = wordIdOf("en", text);
    input.add16(id >= 0 ? id : GUESS_SENTINEL_ID);
    for (const code of encodeChars(text, MAX_CHARS)) input.add8(code);
    const enc = await input.encrypt();
    s.emit("guessPending");
    await (await c.guess(toHex(enc.handles[0] as never), (enc.handles as never[]).slice(1).map(toHex), toHex(enc.inputProof as never))).wait();
  }
  const pending = new Map<number, string>();
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (guessed || !pattern || busy) return schedule();
      const cands = WORDS_EN.filter((w) => lengthPattern(w) === pattern && !tried.has(w) && Object.entries(revealed).every(([p, ch]) => w[Number(p)] === ch));
      if (cands.length) {
        const w = cands[Math.floor(Math.random() * cands.length)];
        tried.add(w); busy = true;
        try { pending.set(me, w); await guess(w); } catch (e) { log("guess failed:", (e as Error).message); busy = false; }
      }
      schedule();
    }, (LOCAL ? 8000 : 25000) + Math.random() * 10000);
  }
  // the server only accepts strokes once the drawing phase is live on-chain, so draw on turnDrawing
  s.on("turnDrawing", async ({ drawerSeat, pattern: p }) => {
    pattern = p;
    if (drawerSeat !== me) return schedule();
    const word = myWord; myWord = null;
    if (!word) return;
    await sleep(1500);
    const pen = new Pen();
    if (DOODLES[word]) DOODLES[word](pen);
    else { let x = 120; for (const part of word.split(/[ -]/)) { for (let c = 0; c < part.length; c++) { pen.line([[x, 300], [x + 30, 300]], 13, 3); x += 45; } x += 45; } }
    for (const g of pen.ops) { s.emit("draw", { ops: g }); await sleep(250); }
  });
  s.on("hint", ({ pos, char, pattern: p }) => { revealed[pos] = char; if (p) pattern = p; });
  s.on("guessResolved", ({ seat, hit }) => {
    if (seat !== me) return;
    busy = false;
    const w = pending.get(me); pending.delete(me);
    if (hit) { guessed = true; clearTimeout(timer); setTimeout(() => say("got it!"), 800); }
    else if (w) say(w); // a miss is safe to publish
  });
  s.on("turnEnd", ({ word }) => { clearTimeout(timer); busy = false; log("word was", word); });
  s.on("gameOver", () => setTimeout(() => say("gg!"), 1000 + i * 400));
  s.on("kicked", ({ seat }) => { if (seat === me) { log("kicked"); s.close(); } });
}

bot(0, null, (id) => {
  console.log(`\nRoom ready. Join here: ${WEB}/r/${id}\n`);
  for (let i = 1; i < COUNT; i++) setTimeout(() => bot(i, id), i * 1500);
});

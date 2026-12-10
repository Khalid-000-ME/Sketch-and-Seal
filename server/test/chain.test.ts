/**
 * On-chain end-to-end (CHAIN=fhevm) against a local fhEVM mock node. Needs, in another terminal:
 *   cd contracts && npx hardhat node && npx hardhat run scripts/deploy.ts --network localhost
 * Run: SNS_CHAIN_TEST=1 npm test -w @sns/server
 *
 * Plays a full turn the way the web client does (session-key txs, client-side encrypt/decrypt) and asserts:
 *  - the server never receives the correct guess in plaintext
 *  - a player who hasn't guessed cannot user-decrypt the word
 *  - verdicts, points and the public reveal flow through to every socket
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { io as ioc, type Socket } from "socket.io-client";
import { Contract, JsonRpcProvider, Wallet } from "ethers";
import { createGameServer } from "../src/index";
import { createMockFhe, toHex, type FheLike } from "@sns/shared/src/fhe";
import { WORDS_EN, MAX_CHARS, encodeChars, wordIdOf, GUESS_SENTINEL_ID, type ClientToServer, type ServerToClient, type RoomSnapshot } from "@sns/shared";
import { createRequire } from "node:module";

const require_ = createRequire(import.meta.url);
const ABI = require_("@sns/shared/abi/SketchRoom.json").abi;
const RUN = !!process.env.SNS_CHAIN_TEST;
const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const SEPOLIA = !RPC.includes("127.0.0.1") && !RPC.includes("localhost");
const T = (ms: number) => (SEPOLIA ? ms * 6 : ms); // real coprocessor + KMS are slower than the mock
/** Local mock node → MockFhevmInstance; Sepolia → the real Zama relayer SDK. */
async function testFhe(provider: JsonRpcProvider): Promise<FheLike> {
  if (!SEPOLIA) return createMockFhe(provider);
  const sdk = await import("@zama-fhe/relayer-sdk/node");
  return (await sdk.createInstance({ ...sdk.SepoliaConfig, network: RPC })) as unknown as FheLike;
}
type C = Socket<ServerToClient, ClientToServer>;

function once<E extends keyof ServerToClient>(c: C, ev: E, pred: (...a: Parameters<ServerToClient[E]>) => boolean = () => true, ms = T(60000)) {
  return new Promise<Parameters<ServerToClient[E]>[0]>((res, rej) => {
    const t = setTimeout(() => rej(new Error(`timeout waiting for ${String(ev)}`)), ms);
    const h = (...a: Parameters<ServerToClient[E]>) => { if (pred(...a)) { clearTimeout(t); (c.off as any)(ev, h); res(a[0]); } };
    (c.on as any)(ev, h);
  });
}

async function userDecrypt(fhe: FheLike, w: Wallet, addr: string, handles: string[]) {
  const kp = fhe.generateKeypair();
  const start = Math.floor(Date.now() / 1000);
  const eip = fhe.createEIP712(kp.publicKey, [addr], start, 1);
  const sig = await w.signTypedData(eip.domain as never, { UserDecryptRequestVerification: (eip.types as any).UserDecryptRequestVerification }, eip.message);
  return fhe.userDecrypt(handles.map((handle) => ({ handle, contractAddress: addr })), kp.privateKey, kp.publicKey, sig, [addr], w.address, start, 1);
}

test("on-chain turn: encrypted offers, guesses, verdicts and reveal; server never sees the word", { skip: !RUN, timeout: SEPOLIA ? 1_800_000 : 240_000 }, async () => {
  const srv = createGameServer({ port: 0, chain: true });
  const url = `http://localhost:${await srv.ready}`;
  const received: string[] = [];
  srv.io.on("connection", (s) => s.on("chat", ({ text }: { text: string }) => received.push(String(text))));
  after(() => srv.close());

  const provider = new JsonRpcProvider(RPC, undefined, { pollingInterval: SEPOLIA ? 4000 : 500 });
  const fhe = await testFhe(provider);
  const keys = [0, 1, 2].map(() => new Wallet(Wallet.createRandom().privateKey, provider));
  const [host, bob, carol] = keys.map(() => ioc(url, { transports: ["websocket"], forceNew: true }) as C);

  host.emit("createPrivate", { name: "Host", avatar: [0, 0, 0], sessionKey: keys[0].address });
  const snap = (await once(host, "roomSnapshot")) as RoomSnapshot;
  assert.equal(snap.adapter, "fhevm");
  host.emit("updateSettings", { settings: { drawTime: SEPOLIA ? 240 : 60, hints: 1, rounds: 2 } });
  await once(host, "settingsUpdated");
  bob.emit("joinRoom", { roomId: snap.id, name: "Bob", avatar: [0, 0, 0], sessionKey: keys[1].address });
  await once(bob, "roomSnapshot");
  carol.emit("joinRoom", { roomId: snap.id, name: "Carol", avatar: [0, 0, 0], sessionKey: keys[2].address });
  await once(carol, "roomSnapshot");

  const deployedP = once(host, "roomSnapshot", (r) => !!r.chainAddress);
  const choosingP = once(host, "turnChoosing");
  host.emit("startGame");
  const addr = ((await deployedP) as RoomSnapshot).chainAddress!;
  const ch = (await choosingP) as { drawerSeat: number };
  assert.equal(ch.drawerSeat, 0);

  // drawer (host) decrypts its offers client-side and picks one with its session key
  const room = new Contract(addr, ABI, keys[0]);
  const offers: string[] = (await room.offers()).slice(0, 3);
  const clear = await userDecrypt(fhe, keys[0], addr, offers);
  const word = WORDS_EN[Number(clear[offers[1]])];
  // bob can't decrypt the offers
  await assert.rejects(userDecrypt(fhe, keys[1], addr, offers.slice(0, 1)));

  const drawingP = once(bob, "turnDrawing", () => true, T(90000));
  await (await room.chooseWord(1)).wait();
  const drawing = (await drawingP) as { pattern: string };
  assert.ok(drawing.pattern, "public length pattern published via KMS-verified decrypt");

  // non-guesser cannot decrypt the word
  const [idHandle] = await new Contract(addr, ABI, provider).wordHandles();
  await assert.rejects(userDecrypt(fhe, keys[2], addr, [idHandle]));

  async function guess(w: Wallet, text: string) {
    const c = new Contract(addr, ABI, w);
    const input = fhe.createEncryptedInput(addr, w.address);
    const id = wordIdOf("en", text);
    input.add16(id >= 0 ? id : GUESS_SENTINEL_ID);
    for (const code of encodeChars(text, MAX_CHARS)) input.add8(code);
    const enc = await input.encrypt();
    await (await c.guess(toHex(enc.handles[0] as never), (enc.handles as never[]).slice(1).map(toHex), toHex(enc.inputProof as never))).wait();
  }

  // wrong guess: verdict comes back false → client publishes the plaintext afterwards
  const wrong = "zz" + word.slice(2);
  const wrongVerdictP = once(carol, "guessResolved", (r) => r.seat === 2, T(60000));
  await guess(keys[2], wrong);
  assert.equal(((await wrongVerdictP) as { hit: boolean }).hit, false);
  carol.emit("chat", { text: wrong });
  await once(bob, "chat", (m) => m.text === wrong);

  // correct guess from bob: only the ciphertext goes on-chain, nothing goes to the server
  const sysP = once(carol, "chat", (m) => m.channel === "system" && /Bob guessed the word/.test(m.text), T(60000));
  await guess(keys[1], word);
  await sysP;
  // bob can now decrypt the word
  const bobClear = await userDecrypt(fhe, keys[1], addr, [idHandle]);
  assert.equal(WORDS_EN[Number(bobClear[idHandle])], word);

  // carol guesses too → everyone guessed → contract ends the turn → public reveal
  const endP = once(host, "turnEnd", () => true, T(90000));
  await guess(keys[2], word);
  const end = (await endP) as { word: string; gains: { seat: number; points: number }[] };
  assert.equal(end.word, word);
  assert.ok(end.gains.find((g) => g.seat === 1)!.points > end.gains.find((g) => g.seat === 2)!.points);
  assert.ok(end.gains.find((g) => g.seat === 0)!.points > 0, "drawer points");

  assert.ok(!received.some((t) => t.toLowerCase().includes(word)), `server received the word in plaintext: ${JSON.stringify(received)}`);
  for (const c of [host, bob, carol]) c.close();
});

test("on-chain full game: 2 rounds × 2 drawers, hint, game over ranking == on-chain scores", { skip: !RUN, timeout: 400_000 }, async () => {
  const srv = createGameServer({ port: 0, chain: true });
  const url = `http://localhost:${await srv.ready}`;
  after(() => srv.close());
  const provider = new JsonRpcProvider("http://127.0.0.1:8545", undefined, { pollingInterval: 500 });
  const fhe = await createMockFhe(provider);
  const keys = [0, 1].map(() => new Wallet(Wallet.createRandom().privateKey, provider));
  const socks = keys.map(() => ioc(url, { transports: ["websocket"], forceNew: true }) as C);
  const gains = [0, 0];
  let hints = 0;
  socks[0].on("turnEnd", (te) => te.gains.forEach((g) => (gains[g.seat] += g.points)));
  socks[1].on("hint", () => hints++);

  socks[0].emit("createPrivate", { name: "A", avatar: [0, 0, 0], sessionKey: keys[0].address });
  const snap = (await once(socks[0], "roomSnapshot")) as RoomSnapshot;
  socks[0].emit("updateSettings", { settings: { drawTime: 30, hints: 2, rounds: 2, wordChoices: 2 } });
  await once(socks[0], "settingsUpdated");
  socks[1].emit("joinRoom", { roomId: snap.id, name: "B", avatar: [0, 0, 0], sessionKey: keys[1].address });
  await once(socks[1], "roomSnapshot");

  const deployedP = once(socks[0], "roomSnapshot", (r) => !!r.chainAddress);
  let choosingP = once(socks[0], "turnChoosing", () => true, 120000);
  socks[0].emit("startGame");
  const addr = ((await deployedP) as RoomSnapshot).chainAddress!;
  const overP = once(socks[0], "gameOver", () => true, 380000);

  for (let turn = 0; turn < 4; turn++) {
    const ch = (await choosingP) as { drawerSeat: number; round: number };
    assert.equal(ch.drawerSeat, turn % 2, `turn ${turn} drawer`);
    assert.equal(ch.round, turn < 2 ? 1 : 2, `turn ${turn} round`);
    const drawer = keys[ch.drawerSeat], guesser = keys[1 - ch.drawerSeat];
    const room = new Contract(addr, ABI, drawer);
    const offers: string[] = [...(await room.offers())].slice(0, 2);
    const clear = await userDecrypt(fhe, drawer, addr, offers);
    const word = WORDS_EN[Number(clear[offers[0]])];
    const drawingP = once(socks[1 - ch.drawerSeat], "turnDrawing", () => true, 90000);
    console.log(`turn ${turn}: drawer ${ch.drawerSeat} round ${ch.round} word ${word}, state ${await room.turnState()}`);
    await (await room.chooseWord(0)).wait();
    await drawingP.catch(async (e) => { console.log("stuck state", await room.turnState(), await room.buildCursor()); throw e; });
    // turn 0: wait for the first hint (t = drawTime/3 = 10 s) before guessing
    if (turn === 0) await once(socks[1], "hint", () => true, 45000).catch(async (e) => {
      const blk = await provider.getBlock("latest");
      console.log("HINT DEBUG", { state: await room.turnState(), hints: await room.hintsRevealed(), pending: await room.hintPending(),
        avail: await room.hintAvailable(), next: await room.nextHintTime(), deadline: await room.phaseDeadline(), drawStart: await room.drawStart(),
        blockTs: blk!.timestamp, wall: Math.floor(Date.now() / 1000), letterMask: await room.letterMask(), wordLen: await room.wordLen() });
      throw e;
    });
    choosingP = turn < 3 ? once(socks[0], "turnChoosing", () => true, 120000) : choosingP;
    const endP = once(socks[0], "turnEnd", () => true, 90000);
    const c = new Contract(addr, ABI, guesser);
    const input = fhe.createEncryptedInput(addr, guesser.address);
    input.add16(wordIdOf("en", word));
    for (const code of encodeChars(word, MAX_CHARS)) input.add8(code);
    const enc = await input.encrypt();
    await (await c.guess(toHex(enc.handles[0] as never), (enc.handles as never[]).slice(1).map(toHex), toHex(enc.inputProof as never))).wait();
    const te = (await endP) as { word: string };
    assert.equal(te.word, word);
  }
  const over = (await overP) as { ranking: { seat: number; score: number }[] };
  assert.ok(hints >= 1, "at least one on-chain hint reached the clients");
  const ro = new Contract(addr, ABI, provider);
  for (const r of over.ranking) {
    assert.equal(r.score, gains[r.seat], `seat ${r.seat}: ranking == Σ turn gains`);
    assert.equal(r.score, Number((await ro.players(r.seat)).score), `seat ${r.seat}: ranking == on-chain score`);
  }
  socks.forEach((s) => s.close());
});

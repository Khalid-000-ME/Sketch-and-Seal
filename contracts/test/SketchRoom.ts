import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import * as hre from "hardhat";
import { ethers as E } from "ethers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { seedWordBank, defaultSettings, LANG_EN } from "../scripts/lib";
import {
  WORDS_EN, encodeChars, MAX_CHARS, GUESS_SENTINEL_ID, wordIdOf, bytes32ToPattern, lengthPattern,
  guesserPoints, drawerPoints, timeFactorPermille, codeChar,
} from "../shared";

const { ethers, fhevm } = hre as any;

async function deployBank() {
  const bank = await (await ethers.getContractFactory("WordBank")).deploy();
  await seedWordBank(bank);
  return bank;
}

async function deployRoom(bank: any, host: any, operator: any, over: any = {}) {
  const room = await (await ethers.getContractFactory("SketchRoom"))
    .connect(host)
    .deploy(await bank.getAddress(), operator.address, host.address, defaultSettings(over));
  await room.waitForDeployment();
  return room;
}

async function guessTx(room: any, signer: any, text: string) {
  const addr = await room.getAddress();
  const input = fhevm.createEncryptedInput(addr, signer.address);
  const id = wordIdOf("en", text);
  input.add16(id >= 0 ? id : GUESS_SENTINEL_ID);
  for (const c of encodeChars(text, MAX_CHARS)) input.add8(c);
  const enc = await input.encrypt();
  const tx = await room.connect(signer).guess(enc.handles[0], enc.handles.slice(1), enc.inputProof);
  const rc = await tx.wait();
  const ev = rc.logs.map((l: any) => room.interface.parseLog(l)).find((e: any) => e?.name === "GuessSubmitted");
  return { idx: ev.args.pendingIdx as bigint, rc };
}

async function publicDecrypt(handle: string) {
  const r = await fhevm.publicDecrypt([handle]);
  return { cleartexts: r.abiEncodedClearValues, proof: r.decryptionProof, value: r.clearValues[handle] };
}

async function resolveGuess(room: any, keeper: any, idx: bigint) {
  const [hit] = await room.pendingHandles(idx);
  const d = await publicDecrypt(hit);
  const rc = await (await room.connect(keeper).resolveGuess(idx, d.cleartexts, d.proof)).wait();
  const ev = rc.logs.map((l: any) => { try { return room.interface.parseLog(l); } catch { return null; } }).find((e: any) => e?.name === "GuessResolved");
  return { hit: ev.args.hit as boolean, points: Number(ev.args.points) };
}

/** Choose + oblivious build + pattern resolve. Returns the chosen word (decrypted by the drawer). */
async function chooseAndBuild(room: any, drawer: any, keeper: any, index = 0, batch = 16) {
  const addr = await room.getAddress();
  const offers = await room.offers();
  const offerWords: string[] = [];
  const n = Number((await room.getSettings()).wordChoices);
  for (let i = 0; i < n; i++) {
    offerWords.push(WORDS_EN[Number(await fhevm.userDecryptEuint(FhevmType.euint16, offers[i], addr, drawer))]);
  }
  await (await room.connect(drawer).chooseWord(index)).wait();
  let maxHCU = 0;
  while (Number(await room.turnState()) === 2) {
    const rc = await (await room.connect(keeper).buildWord(batch)).wait();
    const info = fhevm.computeTransactionHCU(rc);
    maxHCU = Math.max(maxHCU, Number(info.globalHCU));
    if (process.env.HCU_DEBUG) console.log(info);
  }
  if (Number(await room.turnState()) === 3) {
    const d = await publicDecrypt(await room.patternHandle());
    await (await room.connect(keeper).resolvePattern(d.cleartexts, d.proof)).wait();
  }
  return { word: offerWords[index], offerWords, maxHCU };
}

describe("SketchRoom (fhEVM mock)", function () {
  let bank: any;
  let signers: any[];

  before(async function () {
    signers = await ethers.getSigners();
    bank = await deployBank();
  });

  it("WordBank: 64 words sealed, hash and chars match the shared list", async function () {
    expect(await bank.wordCount(LANG_EN)).to.eq(64);
    for (const id of [0, 32, 34, 59]) {
      const [packed, len] = await bank.wordChars(LANG_EN, id);
      const bytes = E.getBytes(packed).slice(0, Number(len));
      expect(Array.from(bytes).map(codeChar).join("")).to.eq(WORDS_EN[id]);
      const pat = await bank.pattern(LANG_EN, await bank.patternIndexOf(LANG_EN, id));
      expect(bytes32ToPattern(pat)).to.eq(lengthPattern(WORDS_EN[id]));
    }
  });

  it("full turn: offers ACL, oblivious build, close/miss/hit, word ACL, scoring, reveal", async function () {
    const [host, bob, carol, keeper, bobSession] = signers;
    const room = await deployRoom(bank, host, keeper);
    const addr = await room.getAddress();
    await fhevm.assertCoprocessorInitialized(room, "SketchRoom");
    await (await room.connect(host).join(E.ZeroAddress)).wait();
    await (await room.connect(bob).join(bobSession.address)).wait();
    await (await room.connect(carol).join(E.ZeroAddress)).wait();
    await (await room.connect(host).startGame()).wait();
    expect(await room.drawerSeat()).to.eq(0);

    // offers: drawer can decrypt, others cannot
    const offers = await room.offers();
    await expect(fhevm.userDecryptEuint(FhevmType.euint16, offers[0], addr, bob)).to.be.rejected;

    const { word, maxHCU } = await chooseAndBuild(room, host, keeper, 1, 16);
    console.log(`      chosen word: "${word}", max HCU per buildWord(16) tx: ${maxHCU}`);
    expect(Number(await room.turnState())).to.eq(4); // Drawing
    expect(bytes32ToPattern(await room.lengthPattern())).to.eq(lengthPattern(word));

    // built chars == plaintext word (strictVerify correctness)
    const [, charHandles] = await room.wordHandles();
    const built: number[] = [];
    for (let i = 0; i < MAX_CHARS; i++) built.push(Number(await fhevm.userDecryptEuint(FhevmType.euint8, charHandles[i], addr, host)));
    expect(built).to.deep.eq(encodeChars(word, MAX_CHARS));

    // non-guesser cannot decrypt the word
    const [idHandle] = await room.wordHandles();
    await expect(fhevm.userDecryptEuint(FhevmType.euint16, idHandle, addr, bob)).to.be.rejected;

    // drawer can't guess
    await expect(guessTx(room, host, word)).to.be.reverted;

    // close guess (one letter off, same length) from bob's session key
    const close = word.slice(0, -1) + (word.endsWith("z") ? "y" : "z");
    const g1 = await guessTx(room, bobSession, close);
    const [, closeHandle] = await room.pendingHandles(g1.idx);
    expect(await fhevm.userDecryptEbool(closeHandle, addr, bobSession)).to.eq(true);
    await expect(fhevm.userDecryptEbool(closeHandle, addr, carol)).to.be.rejected;
    expect((await resolveGuess(room, keeper, g1.idx)).hit).to.eq(false);

    // (1 guess/s rate limit can't be exercised on automine: every block advances ≥1 s)
    await time.increase(1);

    // carol: plain miss (not close)
    const miss = "x".repeat(word.length);
    const g2 = await guessTx(room, carol, miss);
    const [, ch2] = await room.pendingHandles(g2.idx);
    expect(await fhevm.userDecryptEbool(ch2, addr, carol)).to.eq(false);
    expect((await resolveGuess(room, keeper, g2.idx)).hit).to.eq(false);
    await time.increase(1);

    // carol: correct
    const deadline = Number(await room.phaseDeadline());
    const drawTime = 80;
    const g3 = await guessTx(room, carol, word);
    const at3 = (await ethers.provider.getBlock(g3.rc.blockNumber)).timestamp;
    const r3 = await resolveGuess(room, keeper, g3.idx);
    expect(r3.hit).to.eq(true);
    expect(r3.points).to.eq(guesserPoints((deadline - at3) * 1000, drawTime * 1000, 0));
    // carol may now decrypt the word
    expect(Number(await fhevm.userDecryptEuint(FhevmType.euint16, idHandle, addr, carol))).to.eq(wordIdOf("en", word));
    await expect(guessTx(room, carol, word)).to.be.reverted; // already guessed

    // bob (via session key): correct → everyone guessed → turn ends
    await time.increase(3);
    const g4 = await guessTx(room, bobSession, word);
    const at4 = (await ethers.provider.getBlock(g4.rc.blockNumber)).timestamp;
    const r4 = await resolveGuess(room, keeper, g4.idx);
    expect(r4.points).to.eq(guesserPoints((deadline - at4) * 1000, drawTime * 1000, 1));
    expect(Number(await room.turnState())).to.eq(5); // TurnEnd
    expect(Number(await fhevm.userDecryptEuint(FhevmType.euint16, idHandle, addr, bobSession))).to.eq(wordIdOf("en", word));

    const tfs = [timeFactorPermille((deadline - at3) * 1000, 80000), timeFactorPermille((deadline - at4) * 1000, 80000)];
    const expectedDrawer = drawerPoints(2, 2, tfs);
    expect((await room.players(0)).score).to.eq(BigInt(expectedDrawer));

    // public word reveal
    const rev = await publicDecrypt(idHandle);
    await expect(room.connect(keeper).submitWordReveal(rev.cleartexts, rev.proof))
      .to.emit(room, "WordRevealed").withArgs(1, wordIdOf("en", word));

    // next turn → bob draws
    await time.increase(6);
    await (await room.connect(keeper).nextTurn()).wait();
    expect(await room.drawerSeat()).to.eq(1);
    expect(Number(await room.turnState())).to.eq(1);
  });

  it("hints: timed, never repeat, keep ≥2 letters hidden; autoPick works without the drawer", async function () {
    const [host, bob, , keeper] = signers;
    const room = await deployRoom(bank, host, keeper, { hints: 5, drawTime: 120 });
    await (await room.connect(host).join(E.ZeroAddress)).wait();
    await (await room.connect(bob).join(E.ZeroAddress)).wait();
    await (await room.connect(host).startGame()).wait();
    await expect(room.connect(keeper).autoPick()).to.be.revertedWith("not due");
    await time.increase(16);
    await (await room.connect(keeper).autoPick()).wait();
    while (Number(await room.turnState()) === 2) await (await room.connect(keeper).buildWord(32)).wait();
    const d = await publicDecrypt(await room.patternHandle());
    await (await room.connect(keeper).resolvePattern(d.cleartexts, d.proof)).wait();
    const pattern = bytes32ToPattern(await room.lengthPattern());
    const letters = pattern.replace(/[^0-9]/g, " ").split(" ").filter(Boolean).reduce((a, b) => a + Number(b), 0);
    const maxHints = Math.min(5, Math.max(0, letters - 2));

    await expect(room.revealHint()).to.be.revertedWith("no hint due");
    const seen = new Set<number>();
    for (let k = 0; k < 6; k++) {
      await time.increase(20);
      if (!(await room.hintAvailable())) break;
      const rc = await (await room.connect(keeper).revealHint()).wait();
      const ev = rc.logs.map((l: any) => room.interface.parseLog(l)).find((e: any) => e?.name === "HintRequested");
      const hd = await publicDecrypt(ev.args.handle);
      await (await room.connect(keeper).resolveHint(hd.cleartexts, hd.proof)).wait();
      const pos = Number(ev.args.pos);
      expect(seen.has(pos)).to.eq(false);
      seen.add(pos);
      expect(Number(hd.value)).to.be.within(1, 26);
    }
    expect(seen.size).to.eq(maxHints);
    expect(Number(await room.hintsRevealed())).to.be.lte(letters - 2);

    // nobody guessed → drawer gets 0 at deadline
    await time.increase(200);
    await (await room.connect(keeper).endTurn()).wait();
    expect((await room.players(0)).score).to.eq(0n);
  });

  it("hidden mode: no pattern published, guesses still verified", async function () {
    const [host, bob, , keeper] = signers;
    const room = await deployRoom(bank, host, keeper, { hiddenMode: true });
    await (await room.connect(host).join(E.ZeroAddress)).wait();
    await (await room.connect(bob).join(E.ZeroAddress)).wait();
    await (await room.connect(host).startGame()).wait();
    const { word } = await chooseAndBuild(room, host, keeper, 0, 32);
    expect(Number(await room.turnState())).to.eq(4);
    expect(await room.lengthPattern()).to.eq(E.ZeroHash);
    const g = await guessTx(room, bob, word);
    expect((await resolveGuess(room, keeper, g.idx)).hit).to.eq(true);
  });

  it("votekick majority bans and ends the drawer's turn; host migrates on leave", async function () {
    const [host, a, b, c, keeper] = signers;
    const room = await deployRoom(bank, host, keeper);
    for (const s of [host, a, b, c]) await (await room.connect(s).join(E.ZeroAddress)).wait();
    await (await room.connect(host).startGame()).wait();
    // threshold with 4 active: floor(3/2)+1 = 2
    await expect(room.connect(a).voteKick(0)).to.emit(room, "VoteCast").withArgs(0, 1, 1, 2);
    await expect(room.connect(a).voteKick(0)).to.be.revertedWith("voted");
    await expect(room.connect(a).voteKick(1)).to.be.revertedWith("bad target");
    await expect(room.connect(b).voteKick(0)).to.emit(room, "Kicked").withArgs(0, "vote");
    expect(Number(await room.turnState())).to.eq(5); // drawer kicked during choosing → TurnEnd
    expect(await room.host()).to.eq(a.address);
    await expect(room.connect(host).join(E.ZeroAddress)).to.be.revertedWith("banned");
    // a leaves → host moves to b
    await (await room.connect(a).leave()).wait();
    expect(await room.host()).to.eq(b.address);
  });

  it("game runs to GameOver across rounds; deadline functions callable by anyone", async function () {
    const [host, bob, stranger, keeper] = signers;
    const room = await deployRoom(bank, host, keeper, { rounds: 2, hints: 0 });
    await (await room.connect(host).join(E.ZeroAddress)).wait();
    await (await room.connect(bob).join(E.ZeroAddress)).wait();
    await (await room.connect(host).startGame()).wait();
    for (let t = 0; t < 4; t++) {
      await time.increase(16);
      await (await room.connect(stranger).autoPick()).wait();
      while (Number(await room.turnState()) === 2) await (await room.connect(stranger).buildWord(32)).wait();
      const d = await publicDecrypt(await room.patternHandle());
      await (await room.connect(stranger).resolvePattern(d.cleartexts, d.proof)).wait();
      await time.increase(100);
      await (await room.connect(stranger).endTurn()).wait();
      await time.increase(6);
      await (await room.connect(stranger).nextTurn()).wait();
    }
    expect(Number(await room.roomState())).to.eq(2); // GameOver
    await (await room.connect(host).playAgain()).wait();
    expect(Number(await room.roomState())).to.eq(0);
  });

  it("factory registers genuine rooms only", async function () {
    const [host, , , keeper] = signers;
    const room = await deployRoom(bank, host, keeper);
    const codeHash = E.keccak256(await ethers.provider.getCode(await room.getAddress()));
    const factory = await (await ethers.getContractFactory("SketchRoomFactory")).deploy(await bank.getAddress(), keeper.address, codeHash);
    await expect(factory.connect(host).register(await room.getAddress())).to.emit(factory, "RoomCreated");
    expect(await factory.roomCount()).to.eq(1n);
    const other = await deployRoom(bank, host, host); // wrong operator → different code hash (immutable)
    await expect(factory.connect(host).register(await other.getAddress())).to.be.reverted;
  });

  it("scoring reference: TS formula bounds", function () {
    expect(guesserPoints(80000, 80000, 0)).to.eq(500);
    expect(guesserPoints(0, 80000, 0)).to.eq(50);
    expect(guesserPoints(40000, 80000, 10)).to.eq(50 + Math.round(450 * 0.5 * 0.4));
    expect(drawerPoints(0, 3, [])).to.eq(0);
    expect(drawerPoints(3, 3, [1000, 1000, 1000])).to.eq(300 + 75);
  });
});

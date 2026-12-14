"use client";
/**
 * fhEVM client modules (PRD §10): relayer-sdk instance, session key, encrypt, user-decrypt.
 *
 * Exercised end-to-end against a local fhEVM mock node (MockFhevmInstance). The Sepolia branch
 * (relayer-sdk) uses the same calls but has not been run against the live relayer.
 */
import { Contract, JsonRpcProvider, NonceManager, Wallet } from "ethers";
import { MAX_CHARS, GUESS_SENTINEL_ID, encodeChars, decodeChars, wordIdOf, WORDS_EN } from "@sns/shared";
import { createMockFhe, toHex, type FheLike } from "@sns/shared/src/fhe";
import SketchRoomArtifact from "@sns/shared/abi/SketchRoom.json";

const RPC = process.env.NEXT_PUBLIC_RPC_URL ?? "http://127.0.0.1:8545";
let instanceP: Promise<FheLike> | null = null;
let providerP: JsonRpcProvider | null = null;

export function rpc(): JsonRpcProvider {
  providerP ??= new JsonRpcProvider(RPC, undefined, { pollingInterval: /127\.0\.0\.1|localhost/.test(RPC) ? 500 : 1000, polling: true });
  return providerP;
}

/**
 * fhe/instance.ts: singleton fhEVM instance, loaded lazily and only in fhevm rooms.
 * Local hardhat node (chainId 31337) → MockFhevmInstance over the node's mock relayer; otherwise relayer-sdk.
 */
export function fheInstance(): Promise<FheLike> {
  instanceP ??= (async () => {
    const chainId = Number((await rpc().getNetwork()).chainId);
    if (chainId === 31337) {
      // Local mock node: the mock relayer never uses the private key, so skip the WASM ML-KEM keygen
      // (it needs relayer-sdk's WASM, which only the Sepolia path loads).
      const inst = await createMockFhe(rpc());
      const rnd = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
      inst.generateKeypair = () => ({ publicKey: rnd(), privateKey: rnd() });
      return inst;
    }
    const sdk = await import("@zama-fhe/relayer-sdk/web");
    await sdk.initSDK();
    return (await sdk.createInstance({ ...sdk.SepoliaConfig, network: RPC })) as unknown as FheLike;
  })();
  return instanceP;
}

/** Address of this tab's burner key (sent on join so the server can seat + fund it). */
export function sessionAddress(): string {
  return sessionWallet().address;
}

/**
 * session/sessionKey.ts: a burner key per tab. The main wallet authorises it once via join(sessionKey);
 * the server's sponsor endpoint funds it. All game txs + user decryptions use it (no popups per guess).
 */
export function sessionWallet(): Wallet {
  let pk = sessionStorage.getItem("sns:sessionKey");
  if (!pk) {
    pk = Wallet.createRandom().privateKey;
    sessionStorage.setItem("sns:sessionKey", pk);
  }
  return new Wallet(pk, rpc());
}

/**
 * One nonce-tracking signer per tab, with submissions serialized: two quick guesses used to grab the
 * same nonce from the RPC and the second one failed silently.
 */
let txSigner: NonceManager | null = null;
let txQueue: Promise<unknown> = Promise.resolve();
export function sessionSigner(): NonceManager {
  txSigner ??= new NonceManager(sessionWallet());
  return txSigner;
}
/** Run a tx submission in order; on failure resync the nonce from the chain. Returns the sent tx. */
export function submitTx<T>(send: () => Promise<T>): Promise<T> {
  const run = txQueue.then(send);
  txQueue = run.catch(() => sessionSigner().reset());
  return run;
}

export function roomContract(address: string, signer: Wallet | NonceManager = sessionSigner()) {
  return new Contract(address, SketchRoomArtifact.abi, signer);
}

/** Load the FHE instance early, and pre-sign the room's decrypt permit once its contract exists. */
export async function prewarm(contractAddress?: string) {
  await fheInstance();
  if (contractAddress) await decryptAuthFor(contractAddress);
}

/** fhe/decrypt.ts: EIP-712 signed once per room, keypair cached for the session. */
const decryptAuth = new Map<string, { publicKey: string; privateKey: string; signature: string; start: number; days: number }>();
async function decryptAuthFor(contractAddress: string) {
  const fhe = await fheInstance();
  const w = sessionWallet();
  let auth = decryptAuth.get(contractAddress);
  if (!auth) {
    const kp = fhe.generateKeypair();
    const start = Math.floor(Date.now() / 1000);
    const days = 1;
    const eip = fhe.createEIP712(kp.publicKey, [contractAddress], start, days);
    const signature = await w.signTypedData(
      eip.domain as never,
      { UserDecryptRequestVerification: (eip.types as Record<string, never>).UserDecryptRequestVerification },
      eip.message as never,
    );
    auth = { publicKey: kp.publicKey, privateKey: kp.privateKey, signature, start, days };
    decryptAuth.set(contractAddress, auth);
  }
  return auth;
}

export async function userDecrypt(contractAddress: string, handles: string[]): Promise<Record<string, bigint | boolean | string>> {
  const fhe = await fheInstance();
  const w = sessionWallet();
  const auth = await decryptAuthFor(contractAddress);
  const res = await fhe.userDecrypt(
    handles.map((handle) => ({ handle, contractAddress })),
    auth.privateKey, auth.publicKey, auth.signature, [contractAddress], w.address, auth.start, auth.days,
  );
  return res as Record<string, bigint | boolean | string>;
}

/** fhe/encrypt.ts: one encrypted input = add16(id) + 16× add8(char): identical layout for every guess. */
export async function encryptGuess(contractAddress: string, text: string) {
  const fhe = await fheInstance();
  const input = fhe.createEncryptedInput(contractAddress, sessionWallet().address);
  const id = wordIdOf("en", text);
  input.add16(id >= 0 ? id : GUESS_SENTINEL_ID);
  for (const c of encodeChars(text, MAX_CHARS)) input.add8(c);
  const enc = await input.encrypt();
  return { handles: (enc.handles as (string | Uint8Array)[]).map(toHex), inputProof: toHex(enc.inputProof) };
}

/**
 * Drawer: decrypt the offered word ids and map them to the public list.
 * Duplicate offers (≈5% of turns with 3 of 64) → rerollOffers() once, as PRD §8.6 prescribes.
 */
export async function decryptOffers(contractAddress: string, n: number): Promise<string[]> {
  const c = roomContract(contractAddress);
  const read = async () => {
    const handles: string[] = [...(await c.offers())].slice(0, n);
    const clear = await userDecrypt(contractAddress, handles);
    return handles.map((h) => WORDS_EN[Number(clear[h])]);
  };
  let words = await read();
  if (new Set(words).size < words.length && !(await c.rerolled())) {
    await (await submitTx(() => c.rerollOffers())).wait();
    words = await read();
  }
  return words;
}

/** Drawer / correct guesser: the contract granted us ACL on the word chars → decrypt them. */
export async function decryptWord(contractAddress: string): Promise<string> {
  const c = roomContract(contractAddress);
  const [, charsRes] = await c.wordHandles();
  const chars: string[] = [...charsRes].slice(0, MAX_CHARS);
  const clear = await userDecrypt(contractAddress, chars);
  return decodeChars(chars.map((h) => Number(clear[h] ?? 0)));
}

/**
 * Chain environment for CHAIN=fhevm: provider, operator key (serialized nonce), fhEVM instance, deployments.
 * Local dev: `cd contracts && npx hardhat node` + `npx hardhat run scripts/deploy.ts --network localhost`.
 */
import { Contract, ContractFactory, JsonRpcProvider, NonceManager, Wallet, parseEther, type ContractTransactionResponse } from "ethers";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createMockFhe, type FheLike } from "@sns/shared/src/fhe";

const require_ = createRequire(import.meta.url);
export const ROOM_ARTIFACT = require_("@sns/shared/abi/SketchRoom.json") as { abi: unknown[]; bytecode: string };
const FACTORY_ABI = require_("@sns/shared/abi/SketchRoomFactory.json").abi as unknown[];

export interface ChainEnv {
  provider: JsonRpcProvider;
  operator: NonceManager;
  operatorAddress: string;
  fhe: FheLike;
  chainId: number;
  wordBank: string;
  factory: string;
  /** run an operator tx after the previous one finished (one nonce sequence) */
  send(fn: (op: NonceManager) => Promise<ContractTransactionResponse | { wait(): Promise<unknown> }>): Promise<unknown>;
  now(): Promise<number>;
}

let envP: Promise<ChainEnv> | null = null;

export function chainEnabled() {
  return process.env.CHAIN === "fhevm";
}

export function getChainEnv(): Promise<ChainEnv> {
  envP ??= (async () => {
    const rpc = process.env.RPC_URL ?? "http://127.0.0.1:8545";
    // Hardhat's well-known account #0 is the default operator on the local node only.
    const pk = process.env.OPERATOR_PK ?? "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
    const provider = new JsonRpcProvider(rpc, undefined, { pollingInterval: /127\.0\.0\.1|localhost/.test(rpc) ? 500 : 1000, polling: true });
    const chainId = Number((await provider.getNetwork()).chainId);
    const depPath = process.env.SNS_DEPLOYMENTS ?? require_.resolve(`@sns/shared/deployments/${chainId}.json`);
    const dep = JSON.parse(readFileSync(depPath, "utf8"));
    let fhe: FheLike;
    if (chainId === 31337) fhe = await createMockFhe(provider);
    else {
      const sdk = await import("@zama-fhe/relayer-sdk/node");
      fhe = (await sdk.createInstance({ ...sdk.SepoliaConfig, network: rpc })) as unknown as FheLike;
    }
    const wallet = new Wallet(pk, provider);
    const operator = new NonceManager(wallet);
    let queue: Promise<unknown> = Promise.resolve();
    const send: ChainEnv["send"] = (fn) => {
      // Serialize only submission (nonce order); confirmations overlap, so concurrent sends share blocks.
      const submitted = queue.then(() => fn(operator));
      queue = submitted.catch(() => operator.reset());
      return submitted.then((tx) => tx.wait());
    };
    const now = async () => Math.max(Math.floor(Date.now() / 1000), (await provider.getBlock("latest"))!.timestamp);
    console.log(`[chain] chainId ${chainId}, operator ${wallet.address}, WordBank ${dep.wordBank}`);
    return { provider, operator, operatorAddress: wallet.address, fhe, chainId, wordBank: dep.wordBank, factory: dep.factory, send, now };
  })();
  return envP;
}

export interface OnchainSettings {
  maxPlayers: number; language: string; drawTime: number; rounds: number; wordChoices: number; hints: number;
  hiddenMode: boolean; isPrivate: boolean; onchainVotekick: boolean;
}

/** Deploy a SketchRoom with the operator as host (guest mode) and register it in the factory. */
export async function deployRoom(env: ChainEnv, s: OnchainSettings): Promise<Contract> {
  const f = new ContractFactory(ROOM_ARTIFACT.abi as never, ROOM_ARTIFACT.bytecode, env.operator);
  let room!: Contract;
  await env.send(async () => {
    room = (await f.deploy(env.wordBank, env.operatorAddress, env.operatorAddress, s)) as Contract;
    return { wait: () => room.waitForDeployment() };
  });
  const factory = new Contract(env.factory, FACTORY_ABI as never, env.operator);
  // registry entry is informational: don't block the game on its confirmation
  // dry-run first so a revert never enters the nonce queue (a failed send there can desync pipelined nonces)
  void factory.register.staticCall(room.target)
    .then(() => env.send(() => factory.register(room.target) as Promise<ContractTransactionResponse>))
    .catch((e) => console.warn("[chain] register skipped:", ((e as { shortMessage?: string }).shortMessage ?? (e as Error).message).slice(0, 80)));
  return new Contract(room.target as string, ROOM_ARTIFACT.abi as never, env.operator);
}

/** Sponsor endpoint (PRD §17.3): fund a burner session key so it can send guess / chooseWord txs. */
export async function fund(env: ChainEnv, address: string) {
  const bal = await env.provider.getBalance(address);
  // Sepolia gas is cheap (≈0.001 gwei lately): a whole game of guesses costs far less than 0.002 ETH.
  // Override with SNS_FUND_ETH if gas spikes.
  const target = parseEther(env.chainId === 31337 ? "1" : (process.env.SNS_FUND_ETH ?? "0.002"));
  if (bal >= target / 2n) return;
  await env.send((op) => op.sendTransaction({ to: address, value: target }));
}

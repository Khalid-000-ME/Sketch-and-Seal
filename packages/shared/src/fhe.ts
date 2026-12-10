/**
 * One way to get an fhEVM "instance" (encrypt / user-decrypt / public-decrypt) for both server and browser:
 *  - chainId 31337 (local `npx hardhat node` with @fhevm/hardhat-plugin): MockFhevmInstance from @fhevm/mock-utils,
 *    talking to the node's built-in mock relayer RPC (fhevm_relayer_*).
 *  - anything else (Sepolia): @zama-fhe/relayer-sdk with its SepoliaConfig (caller passes the sdk module in).
 */
import type { JsonRpcProvider } from "ethers";

export interface FheLike {
  createEncryptedInput(contract: string, user: string): {
    add8(v: number | bigint): unknown;
    add16(v: number | bigint): unknown;
    encrypt(): Promise<{ handles: Uint8Array[] | string[]; inputProof: Uint8Array | string }>;
  };
  generateKeypair(): { publicKey: string; privateKey: string };
  createEIP712(publicKey: string, contracts: string[], start: number, days: number): {
    domain: Record<string, unknown>;
    types: Record<string, unknown>;
    message: Record<string, unknown>;
  };
  publicDecrypt(handles: string[]): Promise<{ clearValues: Record<string, unknown>; abiEncodedClearValues: string; decryptionProof: string }>;
  userDecrypt(
    handles: { handle: string; contractAddress: string }[],
    privateKey: string, publicKey: string, signature: string, contracts: string[], user: string, start: number, days: number,
  ): Promise<Record<string, unknown>>;
}

export async function createMockFhe(provider: JsonRpcProvider): Promise<FheLike> {
  const mu = await import("@fhevm/mock-utils");
  const md = (await provider.send("fhevm_relayer_metadata", [])) as {
    chainId: number; gatewayChainId: number; ACLAddress: `0x${string}`; KMSVerifierAddress: `0x${string}`; InputVerifierAddress: `0x${string}`;
  };
  const repo = await mu.contracts.FhevmContractsRepository.create(provider, { aclContractAddress: md.ACLAddress, kmsContractAddress: md.KMSVerifierAddress });
  const cfg = repo.getFhevmInstanceConfig({ chainId: md.chainId, relayerUrl: "http://localhost" });
  const inst = await mu.MockFhevmInstance.create(provider, provider, {
    verifyingContractAddressDecryption: cfg.verifyingContractAddressDecryption as `0x${string}`,
    verifyingContractAddressInputVerification: cfg.verifyingContractAddressInputVerification as `0x${string}`,
    kmsContractAddress: md.KMSVerifierAddress,
    inputVerifierContractAddress: md.InputVerifierAddress,
    aclContractAddress: md.ACLAddress,
    chainId: md.chainId,
    gatewayChainId: md.gatewayChainId,
  }, {
    inputVerifierProperties: repo.inputVerifier.inputVerifierProperties,
    kmsVerifierProperties: repo.kmsVerifier.kmsVerifierProperties,
  });
  return inst as unknown as FheLike;
}

export function toHex(x: Uint8Array | string): string {
  if (typeof x === "string") return x;
  return "0x" + Array.from(x).map((b) => b.toString(16).padStart(2, "0")).join("");
}

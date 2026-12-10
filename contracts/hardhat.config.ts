import "@fhevm/hardhat-plugin";
import "@nomicfoundation/hardhat-chai-matchers";
import "@nomicfoundation/hardhat-ethers";
import { HardhatUserConfig } from "hardhat/config";

const PK = process.env.DEPLOYER_PK;
const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.28",
    settings: { evmVersion: "cancun", optimizer: { enabled: true, runs: 1 }, viaIR: true },
  },
  networks: {
    hardhat: { allowUnlimitedContractSize: true, mining: { auto: true, interval: 1000 } },
    sepolia: {
      url: process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com",
      accounts: PK ? [PK] : [],
      chainId: 11155111,
    },
  },
  mocha: { timeout: 600000 },
};
export default config;

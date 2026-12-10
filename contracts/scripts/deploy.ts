/**
 * Deploy WordBank (seeded + sealed), a reference SketchRoom (to pin the code hash) and the registry.
 *   DEPLOYER_PK=0x... OPERATOR=0x... npx hardhat run scripts/deploy.ts --network sepolia
 * Writes ../packages/shared/deployments/<chainId>.json for the server + web.
 */
import * as hre from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { seedWordBank, defaultSettings } from "./lib";

async function main() {
  const { ethers } = hre as any;
  const [deployer] = await ethers.getSigners();
  const operator = process.env.OPERATOR ?? deployer.address;
  const bank = await (await ethers.getContractFactory("WordBank")).deploy();
  await bank.waitForDeployment();
  await seedWordBank(bank);
  const ref = await (await ethers.getContractFactory("SketchRoom")).deploy(await bank.getAddress(), operator, deployer.address, defaultSettings());
  await ref.waitForDeployment();
  const codeHash = ethers.keccak256(await ethers.provider.getCode(await ref.getAddress()));
  const factory = await (await ethers.getContractFactory("SketchRoomFactory")).deploy(await bank.getAddress(), operator, codeHash);
  await factory.waitForDeployment();
  const { chainId } = await ethers.provider.getNetwork();
  const out = { chainId: Number(chainId), wordBank: await bank.getAddress(), factory: await factory.getAddress(), operator, roomCodeHash: codeHash };
  const dir = path.join(__dirname, "../../packages/shared/deployments");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${chainId}.json`), JSON.stringify(out, null, 2));
  console.log(out);
}
main().catch((e) => { console.error(e); process.exit(1); });

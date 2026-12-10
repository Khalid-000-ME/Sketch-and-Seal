/** Copy ABIs + SketchRoom bytecode into packages/shared/abi for the server keeper and web client. */
import * as fs from "fs";
import * as path from "path";
const out = path.join(__dirname, "../../packages/shared/abi");
fs.mkdirSync(out, { recursive: true });
for (const n of ["SketchRoom", "SketchRoomFactory", "WordBank"]) {
  const a = JSON.parse(fs.readFileSync(path.join(__dirname, `../artifacts/contracts/${n}.sol/${n}.json`), "utf8"));
  fs.writeFileSync(path.join(out, `${n}.json`), JSON.stringify({ abi: a.abi, bytecode: n === "SketchRoom" ? a.bytecode : undefined }));
}
console.log("ABIs exported to", out);

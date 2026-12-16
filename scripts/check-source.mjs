import { readdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]);
const files = ["server.js", ...["api", "src", "mcp", "public", "node_tools", "scripts", "test", "e2e"].flatMap(walk)]
  .filter((file) => /\.(?:m?js)$/.test(file));
if (!files.length) throw new Error("No source files discovered");
for (const file of files) {
  const result = spawnSync(process.execPath, ["--check", file], { stdio: "inherit" });
  if (result.status !== 0) process.exit(1);
}
console.log("Syntax verified:", files.length, "files");

import { pathToFileURL } from "node:url";
import { backupProfileStore, listProfileVersions, rollbackProfileStore } from "../src/profile_store.js";

export const backupProfile = backupProfileStore;
export const listVersions = listProfileVersions;
export const rollbackProfile = rollbackProfileStore;

async function main() {
  const [action, slug, version] = process.argv.slice(2);
  if (!slug) throw new Error("Usage: version_manager.js <backup|rollback|list> <slug> [version]");
  const result = action === "backup" ? await backupProfile(slug)
    : action === "list" ? await listVersions(slug)
    : action === "rollback" && version ? await rollbackProfile(slug, version)
    : null;
  if (result === null) throw new Error("Unknown action or missing version.");
  console.log(JSON.stringify(result, null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}

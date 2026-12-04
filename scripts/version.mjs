// Keeps manifest.json's version in step with package.json.
//   node scripts/version.mjs --check   exit 1 if they differ (CI)
//   node scripts/version.mjs --sync    copy package.json's version into manifest.json
//                                      (run by the npm "version" hook)
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("..", import.meta.url);
const pkgVersion = JSON.parse(readFileSync(new URL("package.json", root), "utf8")).version;
const manifestUrl = new URL("manifest.json", root);
const manifestText = readFileSync(manifestUrl, "utf8");
const manifestVersion = JSON.parse(manifestText).version;

if (!/^\d+(\.\d+){0,3}$/.test(pkgVersion)) {
  console.error(`package.json version "${pkgVersion}" isn't a valid Chrome extension version (1-4 dot-separated integers).`);
  process.exit(1);
}

if (process.argv.includes("--sync")) {
  writeFileSync(manifestUrl, manifestText.replace(/("version":\s*)"[^"]*"/, `$1"${pkgVersion}"`));
  console.log(`manifest.json version set to ${pkgVersion}`);
} else if (manifestVersion !== pkgVersion) {
  console.error(`Version mismatch: package.json ${pkgVersion}, manifest.json ${manifestVersion}. Run: node scripts/version.mjs --sync`);
  process.exit(1);
} else {
  console.log(`Versions match (${pkgVersion}).`);
}

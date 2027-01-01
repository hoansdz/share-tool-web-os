import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = resolve(root, "node_modules/autolang-compiler/dist/autolang.wasm");
const dest = resolve(root, "public/wasm/autolang.wasm");

if (!existsSync(src)) {
  console.warn(`[sync-autolang-wasm] Missing ${src}; skipping copy.`);
  process.exit(0);
}

const srcStat = statSync(src);
let needsCopy = !existsSync(dest);
if (!needsCopy) {
  const destStat = statSync(dest);
  if (destStat.size !== srcStat.size) {
    needsCopy = true;
  } else if (!readFileSync(src).equals(readFileSync(dest))) {
    needsCopy = true;
  }
}

if (needsCopy) {
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(src, dest);
  console.log(`[sync-autolang-wasm] Copied autolang.wasm (${srcStat.size} bytes) to public/wasm/autolang.wasm`);
}

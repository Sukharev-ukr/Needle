// Runs after "vite build": writes the list of built files into dist/sw.js.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const swPath = join(dist, "sw.js");

// Every file in dist except sw.js itself.
const files = readdirSync(dist, { recursive: true })
  .map((f) => f.split("\\").join("/"))
  .filter((f) => f !== "sw.js" && statSync(join(dist, f)).isFile())
  .sort();

// Cache name changes whenever any file changes, so updates are noticed.
const hash = createHash("sha256");
for (const f of files) hash.update(f).update(readFileSync(join(dist, f)));
const cacheName = "needle-" + hash.digest("hex").slice(0, 12);

// "./" is the start page, the rest are the files.
const list = ["./", ...files.map((f) => "./" + f)];

let sw = readFileSync(swPath, "utf8");
if (!sw.includes('"__CACHE_NAME__"') || !sw.includes('"__FILE_LIST__"')) {
  throw new Error("Placeholders not found in dist/sw.js");
}
sw = sw
  .replace('"__CACHE_NAME__"', JSON.stringify(cacheName))
  .replace('"__FILE_LIST__"', JSON.stringify(list, null, 2));
writeFileSync(swPath, sw);

console.log(`sw.js: cache ${cacheName}, ${list.length} files`);

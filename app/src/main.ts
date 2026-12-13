import { openDB } from "idb";

// Change this when you release a new version.
const APP_VERSION = "v1";

const el = (id: string) => document.getElementById(id)!;

// 1. Version
el("version").textContent = APP_VERSION;

// 2. Installed app or browser tab?
const isInstalled =
  (navigator as Navigator & { standalone?: boolean }).standalone === true ||
  window.matchMedia("(display-mode: standalone)").matches;
el("mode").textContent = isInstalled ? "installed app" : "browser tab";

// 3. Online / offline, updated live
function showNetwork() {
  el("network").textContent = navigator.onLine ? "online" : "offline";
}
window.addEventListener("online", showNetwork);
window.addEventListener("offline", showNetwork);
showNetwork();

// 4 + 5. Records in IndexedDB
type TestRecord = { id: string; time: string; version: string };

const dbPromise = openDB("needle-test", 1, {
  upgrade(db) {
    db.createObjectStore("records", { keyPath: "id" });
  },
});

async function showRecords() {
  const records: TestRecord[] = await (await dbPromise).getAll("records");
  el("count").textContent = String(records.length);
  el("list").replaceChildren(
    ...records.map((r) => {
      const li = document.createElement("li");
      li.textContent = `${r.time}, ${r.version}, ${r.id}`;
      return li;
    }),
  );
}

el("save").addEventListener("click", async () => {
  const record: TestRecord = {
    id: crypto.randomUUID(),
    time: new Date().toISOString(),
    version: APP_VERSION,
  };
  await (await dbPromise).put("records", record);
  await showRecords();
});

showRecords();

// Service worker: only in the built app, not in "npm run dev".
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register("./sw.js");
}

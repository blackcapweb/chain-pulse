// Builds data/nfts.json: for each chain, the top NFT collections by 24h trading volume.
// Runs in GitHub Actions (hourly). Needs OPENSEA_API_KEY.
//
// Per chain the value is:
//   [{ name, image, volume, volumeSymbol, floor, floorSymbol, sales }, ...]  top collections by 24h volume ([] = no trading)
//   null                                           source unavailable (missing key, unsupported chain, error)

import { writeFile, mkdir } from "node:fs/promises";

const KEY = process.env.OPENSEA_API_KEY;
const OS = "https://api.opensea.io/api/v2";
// Our chain id -> OpenSea chain slugs to try, in order
const CHAINS = {
  ethereum: ["ethereum"],
  base: ["base"],
  ink: ["ink"],
  robinhood: ["robinhood"],
  bnb: ["bsc", "bnb"],
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const round = n => (n == null || isNaN(n) ? null : Number(Number(n).toPrecision(4)));

async function os(path) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(OS + path, { headers: { "x-api-key": KEY, accept: "application/json" } });
    if (r.status === 429) { await sleep((Number(r.headers.get("retry-after")) || 5) * 1000); continue; }
    if (!r.ok) throw new Error(`${r.status} ${path}`);
    return r.json();
  }
  throw new Error("rate limited " + path);
}

const TOP_N = 10;

async function collectionStats(c) {
  const st = await os(`/collections/${encodeURIComponent(c.collection)}/stats`);
  const day = (st.intervals || []).find(i => i.interval === "one_day") || {};
  if (!day.volume) return null;
  return {
    name: c.name || c.collection,
    image: c.image_url || null,
    volume: round(day.volume),
    floor: st.total?.floor_price ? round(st.total.floor_price) : null,
    volumeSymbol: st.total?.volume_symbol || "ETH",
    floorSymbol: st.total?.floor_price_symbol || st.total?.volume_symbol || "",
    sales: day.sales ?? null,
  };
}

async function topCollections(slugs) {
  let lastErr;
  for (const chain of slugs) {
    try {
      const t = await os(`/collections/top?chains=${chain}&sort_by=one_day_volume&limit=${TOP_N}`);
      const list = [];
      for (const c of t.collections || []) {
        const s = await collectionStats(c).catch(e => (console.warn(chain, c.collection, e.message), null));
        if (s) list.push(s);
      }
      return list.sort((a, b) => b.volume - a.volume);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

const chains = {};
for (const [id, slugs] of Object.entries(CHAINS)) {
  if (!KEY) { chains[id] = null; continue; }
  try { chains[id] = await topCollections(slugs); }
  catch (e) { console.warn(id, e.message); chains[id] = null; }
}
if (!KEY) console.warn("OPENSEA_API_KEY missing: NFT data skipped");

await mkdir("data", { recursive: true });
await writeFile("data/nfts.json", JSON.stringify({ updatedAt: new Date().toISOString(), chains }, null, 2));
console.log(chains);

// Builds data/nfts.json (top NFT collections by 24h volume, per chain) and
// data/sales.json (the latest 100 NFT sales per chain, within the last 24h).
// Runs in GitHub Actions (every 15 minutes). Needs OPENSEA_API_KEY.
//
// Per chain the value is:
//   [{ name, image, volume, volumeSymbol, floor, floorSymbol, sales }, ...]  top collections by 24h volume ([] = no trading)
//   null                                           source unavailable (missing key, unsupported chain, error)

import { writeFile, mkdir, readFile } from "node:fs/promises";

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

// OpenSea rate-limits bursts: space calls out and back off on 429.
let lastCall = 0;
async function os(path) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const wait = lastCall + 400 - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    const r = await fetch(OS + path, { headers: { "x-api-key": KEY, accept: "application/json", "user-agent": "chain-pulse" } });
    if (r.status === 429) { await sleep(Math.max(Number(r.headers.get("retry-after")) || 0, 5 * 2 ** attempt) * 1000); continue; }
    if (!r.ok) throw new Error(`${r.status} ${path}`);
    return r.json();
  }
  throw new Error("rate limited " + path);
}

const TOP_N = 10;

// ---------- warning flags ----------
// "new": collection created less than 7 days ago.
// "wash": 24h sales are at least 10x the number of owners (same wallets trading back and forth).
const NEW_DAYS = 7, WASH_RATIO = 10;
const meta = await readFile("data/meta.json", "utf8").then(JSON.parse).catch(() => ({})); // slug -> created date (never changes)
async function createdDate(slug) {
  if (!(slug in meta)) {
    const c = await os(`/collections/${encodeURIComponent(slug)}`).catch(() => null);
    if (!c) return null;
    meta[slug] = c.created_date || null;
  }
  return meta[slug];
}
async function flagsFor(slug, st) {
  const f = [];
  const created = await createdDate(slug);
  if (created && Date.now() - Date.parse(created) < NEW_DAYS * 86400e3) f.push("new");
  const owners = st.total?.num_owners, day = (st.intervals || []).find(i => i.interval === "one_day") || {};
  if (owners && day.sales >= WASH_RATIO * owners) f.push("wash");
  return f;
}

async function collectionStats(c) {
  const st = await os(`/collections/${encodeURIComponent(c.collection)}/stats`);
  const day = (st.intervals || []).find(i => i.interval === "one_day") || {};
  if (!day.volume) return null;
  return {
    slug: c.collection,
    contracts: (c.contracts || []).map(x => x.address?.toLowerCase()).filter(Boolean),
    name: c.name || c.collection,
    image: c.image_url || null,
    volume: round(day.volume),
    floor: st.total?.floor_price ? round(st.total.floor_price) : null,
    volumeSymbol: st.total?.volume_symbol || "ETH",
    floorSymbol: st.total?.floor_price_symbol || st.total?.volume_symbol || "",
    sales: day.sales ?? null,
    flags: await flagsFor(c.collection, st).catch(() => []),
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

// If a chain fails this run, keep its previous data instead of showing a gap.
const previous = await readFile("data/nfts.json", "utf8").then(JSON.parse).catch(() => ({}));
const chains = {};
for (const [id, slugs] of Object.entries(CHAINS)) {
  if (!KEY) { chains[id] = previous.chains?.[id] ?? null; continue; }
  try { chains[id] = await topCollections(slugs); }
  catch (e) { console.warn(id, e.message, "- keeping previous data"); chains[id] = previous.chains?.[id] ?? null; }
}
if (!KEY) console.warn("OPENSEA_API_KEY missing: NFT data skipped");

// ---------- latest sales (shown to connected users) ----------
// Reads OpenSea sales of the last 24h (newest first) and keeps the latest 100 per chain.
const OS_CHAIN = { ethereum: "ethereum", base: "base", ink: "ink", robinhood: "robinhood", bsc: "bnb", bnb: "bnb" };
const LATEST_N = 100;
const now = Math.floor(Date.now() / 1000);
const since = now - 86400;

async function latestSales() {
  const out = Object.fromEntries(Object.keys(CHAINS).map(id => [id, []]));
  const full = () => Object.values(out).every(l => l.length >= LATEST_N);
  // Newest first, so stopping early still leaves the latest sales. Budget keeps the job short.
  const deadline = Date.now() + 150_000;
  let next = null, pages = 0;
  do {
    const d = await os(`/events?event_type=sale&after=${since}&limit=50` + (next ? `&next=${encodeURIComponent(next)}` : ""));
    for (const e of d.asset_events || []) {
      const list = out[OS_CHAIN[e.chain]], p = e.payment || {};
      if (!list || list.length >= LATEST_N || !p.quantity) continue;
      list.push({
        slug: e.nft?.collection || null,
        contract: e.nft?.contract?.toLowerCase() || null,
        name: e.nft?.name || `${e.nft?.collection ?? "NFT"} #${e.nft?.identifier ?? ""}`,
        image: e.nft?.display_image_url || e.nft?.image_url || null,
        price: round(Number(p.quantity) / 10 ** Number(p.decimals ?? 18)),
        symbol: p.symbol || "",
        time: e.event_timestamp,
      });
    }
    next = d.next;
  } while (next && !full() && ++pages < 300 && Date.now() < deadline);
  for (const l of Object.values(out)) l.sort((a, b) => b.time - a.time);
  // Flag collections that fill the list (3+ sales); reuse what the top lists already know.
  const known = {};
  for (const l of Object.values(chains)) for (const c of l || []) if (c.slug) known[c.slug] = c.flags || [];
  for (const l of Object.values(out)) {
    const count = {};
    for (const x of l) if (x.slug) count[x.slug] = (count[x.slug] || 0) + 1;
    for (const [slug, n] of Object.entries(count)) {
      if (n < 3 || slug in known || Date.now() > deadline + 60_000) continue;
      known[slug] = await os(`/collections/${encodeURIComponent(slug)}/stats`).then(st => flagsFor(slug, st)).catch(() => []);
    }
    for (const x of l) x.flags = known[x.slug] || [];
  }
  return out;
}

let sales = null;
if (KEY) {
  try { sales = await latestSales(); }
  catch (e) { console.warn("latest sales:", e.message, "- keeping previous data"); }
}
const salesFile = sales
  ? { updatedAt: new Date(now * 1000).toISOString(), chains: sales }
  : await readFile("data/sales.json", "utf8").then(JSON.parse).catch(() => ({ updatedAt: null, chains: {} }));

// ---------- collection logos for the live list (contract -> name + logo) ----------
// Learned a few per run and kept, so live sales can show a picture right away.
const LOGOS_PER_RUN = 60, LOGOS_MAX = 2000;
let logos = await readFile("data/logos.json", "utf8").then(JSON.parse).catch(() => ({}));
for (const [id, l] of Object.entries(chains)) for (const c of l || []) for (const k of c.contracts || []) logos[`${id}:${k}`] = { name: c.name, image: c.image };
if (KEY && sales) {
  const todo = new Map(), until = Date.now() + 60_000;
  for (const [id, l] of Object.entries(sales)) for (const x of l) if (x.slug && x.contract && !(`${id}:${x.contract}` in logos)) todo.set(`${id}:${x.contract}`, x.slug);
  for (const [key, slug] of [...todo].slice(0, LOGOS_PER_RUN)) {
    if (Date.now() > until) break;
    const c = await os(`/collections/${encodeURIComponent(slug)}`).catch(() => null);
    if (c) logos[key] = { name: c.name || null, image: c.image_url || null };
  }
}
logos = Object.fromEntries(Object.entries(logos).slice(-LOGOS_MAX));

await mkdir("data", { recursive: true });
await writeFile("data/logos.json", JSON.stringify(logos));
await writeFile("data/nfts.json", JSON.stringify({ updatedAt: new Date().toISOString(), chains }, null, 2));
await writeFile("data/meta.json", JSON.stringify(meta, null, 2));
await writeFile("data/sales.json", JSON.stringify(salesFile, null, 2));
console.log("latest sales:", Object.fromEntries(Object.entries(salesFile.chains).map(([k, v]) => [k, v?.length ?? null])));

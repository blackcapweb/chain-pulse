// Builds data/nfts.json: today's minting collections per chain, with mint price and floor.
// Runs in GitHub Actions (hourly). Needs OPENSEA_API_KEY for EVM chains.
// Safety filter: only collections that are trending on that chain in the last 24h
// AND had at least MIN_MINTS mints since 00:00 UTC are listed.

import { writeFile, mkdir } from "node:fs/promises";

const KEY = process.env.OPENSEA_API_KEY;
const OS = "https://api.opensea.io/api/v2";
const EVM = { ethereum: "ethereum", base: "base", ink: "ink", robinhood: "robinhood" };
const TRENDING_LIMIT = 25;
const MIN_MINTS = 5;
const MAX_PER_CHAIN = 10;

const midnight = new Date();
midnight.setUTCHours(0, 0, 0, 0);
const after = Math.floor(midnight.getTime() / 1000);

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function os(path) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(OS + path, { headers: { "x-api-key": KEY, accept: "application/json" } });
    if (r.status === 429) { await sleep((Number(r.headers.get("retry-after")) || 5) * 1000); continue; }
    if (!r.ok) throw new Error(`${r.status} ${path}`);
    return r.json();
  }
  throw new Error("rate limited " + path);
}

const round = n => (n == null ? null : Number(n.toPrecision(4)));

async function mintsToday(slug) {
  let count = 0, price = null, symbol = null, next = "", pages = 0;
  do {
    const q = `/events/collection/${encodeURIComponent(slug)}?event_type=mint&after=${after}&limit=200${next ? "&next=" + encodeURIComponent(next) : ""}`;
    const d = await os(q);
    const ev = d.asset_events || [];
    count += ev.reduce((s, e) => s + (Number(e.quantity) || 1), 0);
    if (price == null) {
      const p = ev.find(e => e.payment)?.payment;
      if (p) { price = Number(p.quantity) / 10 ** p.decimals / (Number(ev.find(e => e.payment).quantity) || 1); symbol = p.symbol; }
      else if (ev.length) price = 0; // mint events with no payment = free mint
    }
    next = d.next;
    pages++;
  } while (next && pages < 5);
  return { count, price, symbol };
}

async function evmChain(chain) {
  const t = await os(`/collections/trending?chains=${chain}&timeframe=one_day&limit=${TRENDING_LIMIT}`);
  const out = [];
  for (const c of t.collections || []) {
    if (out.length >= MAX_PER_CHAIN) break;
    try {
      const m = await mintsToday(c.collection);
      if (m.count < MIN_MINTS) continue;
      const st = await os(`/collections/${encodeURIComponent(c.collection)}/stats`);
      out.push({
        name: c.name || c.collection,
        mintPrice: round(m.price),
        floor: st.total?.floor_price ? round(st.total.floor_price) : null,
        symbol: m.symbol || st.total?.floor_price_symbol || "ETH",
        mintsToday: m.count,
      });
    } catch (e) {
      console.warn(chain, c.collection, e.message);
    }
  }
  return out.sort((a, b) => b.mintsToday - a.mintsToday);
}

async function bitcoin() {
  // Magic Eden Ordinals. The list endpoint is often down; we return null when it is.
  try {
    const r = await fetch("https://api-mainnet.magiceden.dev/v2/ord/btc/popular_collections?window=1d&limit=20");
    if (!r.ok) throw new Error("HTTP " + r.status);
    const list = await r.json();
    return list
      .filter(c => Number(c.mintsToday ?? c.txnCount ?? 0) >= MIN_MINTS && c.isMinting)
      .slice(0, MAX_PER_CHAIN)
      .map(c => ({
        name: c.name,
        mintPrice: c.mintPrice != null ? round(Number(c.mintPrice) / 1e8) : null,
        floor: c.fp != null ? round(Number(c.fp) / 1e8) : null,
        symbol: "BTC",
        mintsToday: Number(c.mintsToday ?? c.txnCount),
      }));
  } catch (e) {
    console.warn("bitcoin", e.message);
    return null; // null = source unavailable (shown differently from "no mints")
  }
}

const chains = {};
if (KEY) {
  for (const [id, chain] of Object.entries(EVM)) {
    try { chains[id] = await evmChain(chain); } catch (e) { console.warn(id, e.message); chains[id] = null; }
  }
} else {
  console.warn("OPENSEA_API_KEY missing: EVM NFT data skipped");
}
chains.bitcoin = await bitcoin();

await mkdir("data", { recursive: true });
await writeFile("data/nfts.json", JSON.stringify({ updatedAt: new Date().toISOString(), chains }, null, 2));
console.log(Object.fromEntries(Object.entries(chains).map(([k, v]) => [k, v == null ? "unavailable" : v.length])));

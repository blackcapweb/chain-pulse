// Chain Pulse — everything here is read-only. No wallet, no signatures, no links.

const CHAINS = [
  { id: "ethereum",  name: "Ethereum",        color: "#8a92b2", explorer: "https://eth.blockscout.com",              rpc: "https://ethereum-rpc.publicnode.com",   llama: "ethereum" },
  { id: "base",      name: "Base",            color: "#0052ff", explorer: "https://base.blockscout.com",             rpc: "https://mainnet.base.org",              llama: "base" },
  { id: "arbitrum",  name: "Arbitrum",        color: "#28a0f0", explorer: "https://arbitrum.blockscout.com",          rpc: "https://arb1.arbitrum.io/rpc",          llama: "arbitrum" },
  { id: "ink",       name: "Ink",             color: "#7132f5", explorer: "https://explorer.inkonchain.com",         rpc: "https://rpc-gel.inkonchain.com",        llama: "ink" },
  { id: "robinhood", name: "Robinhood Chain", color: "#ccff00", explorer: "https://robinhoodchain.blockscout.com",  rpc: "https://rpc.mainnet.chain.robinhood.com",  llama: "robinhood chain" },
  { id: "polygon",   name: "Polygon",         color: "#8247e5", explorer: "https://polygon.blockscout.com",          rpc: "https://polygon-bor-rpc.publicnode.com", llama: "polygon", coin: "POL" },
  { id: "avalanche", name: "Avalanche",       color: "#e84142",                                                rpc: "https://avalanche-c-chain-rpc.publicnode.com", llama: "avalanche", coin: "AVAX", estimateTx: true },
  { id: "solana",    name: "Solana",          color: "#14f195", solana: "https://solana-rpc.publicnode.com",    llama: "solana", coin: "SOL" },
  { id: "bnb",       name: "BNB Chain",       color: "#f0b90b",                                                rpc: "https://bsc-rpc.publicnode.com",      llama: "bsc", coin: "BNB", estimateTx: true },
  { id: "hyperliquid", name: "Hyperliquid",   color: "#50e3c2",                                                rpc: "https://rpc.hyperliquid.xyz/evm",     llama: "hyperliquid l1", coin: "HYPE", estimateTx: true },
  { id: "apechain",  name: "ApeChain",        color: "#9db8ff",                                                rpc: "https://rpc.apechain.com/http",       llama: "apechain", coin: "APE", estimateTx: true },
  { id: "bitcoin",   name: "Bitcoin",         color: "#f7931a", llama: "bitcoin" },
];
// Column 3 (NFT) shows these chains
const NFT_CHAINS = ["ethereum", "base", "ink", "robinhood", "bnb"];

const GAS_REFRESH_MS = 15_000;
const SLOW_REFRESH_MS = 5 * 60_000;
const ETH_TRANSFER_GAS = 21_000;
const BTC_TX_VBYTES = 140; // typical 1-in 2-out segwit transaction

const state = {}; // per-chain values
CHAINS.forEach(c => (state[c.id] = {}));

// ---------- helpers ----------
async function getJSON(url, timeoutMs = 15_000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

const utcTime = d => d.toISOString().slice(11, 19) + " UTC";
const fmtInt =n => (n == null || isNaN(n) ? "—" : Math.round(n).toLocaleString("en-US"));
function fmtUsd(n) {
  if (n == null || isNaN(n)) return "—";
  if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + " B";
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(1) + " M";
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + " K";
  if (n >= 1) return "$" + n.toFixed(2);
  if (n >= 0.01) return "$" + n.toFixed(3);
  if (n > 0) return "<$0.01";
  return "$0";
}
function fmtGwei(g) {
  if (g == null || isNaN(g)) return "—";
  if (g >= 1) return g.toFixed(2) + " gwei";
  return g.toPrecision(2) + " gwei";
}
function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k === "style") e.setAttribute("style", v);
    else e.setAttribute(k, v);
  }
  for (const ch of children) e.append(ch instanceof Node ? ch : document.createTextNode(String(ch)));
  return e;
}

// ---------- data loaders ----------
const coinUsd = {}; // gas coin prices in USD: ETH/POL from explorer stats, others from Coinbase

async function rpc(url, calls) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const body = calls.map(([method, params], i) => ({ jsonrpc: "2.0", id: i, method, params }));
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: ctrl.signal });
    const res = await r.json();
    return calls.map((_, i) => res.find(x => x.id === i)?.result);
  } finally {
    clearTimeout(t);
  }
}

// Gas = next block's base fee + median priority tip of the last 10 blocks, read directly from the chain.
async function loadEvmGas(c) {
  const [result] = await rpc(c.rpc, [["eth_feeHistory", [10, "latest", [50]]]]);
  const base = parseInt(result.baseFeePerGas.at(-1), 16) / 1e9;
  const tips = result.reward.map(x => parseInt(x[0], 16) / 1e9).sort((a, b) => a - b);
  const gwei = base + tips[Math.floor(tips.length / 2)];
  const usd = coinUsd[c.coin || "ETH"];
  state[c.id].gas = fmtGwei(gwei);
  state[c.id].transferUsd = usd ? gwei * 1e-9 * ETH_TRANSFER_GAS * usd : null;
  state[c.id].gasErr = null;
}

// Some chains (BNB, Hyperliquid, ApeChain) have no free "transactions today" API, so we estimate:
// blocks since 00:00 UTC x average tx per block (from 40 blocks sampled evenly across the day).
async function estimateTxToday(c) {
  const url = c.rpc;
  const [latest] = await rpc(url, [["eth_getBlockByNumber", ["latest", false]]]);
  const n = parseInt(latest.number, 16), ts = parseInt(latest.timestamp, 16);
  const [older] = await rpc(url, [["eth_getBlockByNumber", ["0x" + (n - 10000).toString(16), false]]]);
  const blockTime = (ts - parseInt(older.timestamp, 16)) / 10000;
  const midnight = new Date(); midnight.setUTCHours(0, 0, 0, 0);
  const blocksToday = Math.max(1, Math.round((ts - midnight.getTime() / 1000) / blockTime));
  const samples = Array.from({ length: 40 }, (_, i) => n - Math.floor(i * blocksToday / 40));
  // small sequential batches: some public RPCs (Hyperliquid) reject or rate-limit large batches
  const counts = [];
  for (let i = 0; i < samples.length; i += 10) {
    const part = await rpc(url, samples.slice(i, i + 10).map(b => ["eth_getBlockTransactionCountByNumber", ["0x" + b.toString(16)]]));
    counts.push(...part);
  }
  if (!counts.some(Boolean)) throw new Error("no samples");
  const valid = counts.filter(Boolean).map(x => parseInt(x, 16));
  state[c.id].txToday = valid.reduce((a, b) => a + b, 0) / valid.length * blocksToday;
  state[c.id].txEstimated = true;
}

// Solana: fee = 5,000 lamports base per signature + median priority fee for a simple transfer (~450 compute units)
const SOL_TRANSFER_CU = 450;
async function loadSolanaGas(c) {
  const [fees] = await rpc(c.solana, [["getRecentPrioritizationFees", []]]);
  const p = fees.map(f => f.prioritizationFee).sort((a, b) => a - b);
  const microLamportsPerCu = p[Math.floor(p.length / 2)] || 0;
  const lamports = 5000 + microLamportsPerCu * SOL_TRANSFER_CU / 1e6;
  state[c.id].gas = Math.round(lamports).toLocaleString("en-US") + " lamports";
  state[c.id].transferUsd = coinUsd.SOL ? lamports / 1e9 * coinUsd.SOL : null;
  state[c.id].gasErr = null;
}

// Solana tx today: per-minute performance samples (non-vote tx) cover at most the last 12 hours;
// beyond that, the average rate is extended to the full day so far (marked as estimate).
async function loadSolanaTx(c) {
  const [samples] = await rpc(c.solana, [["getRecentPerformanceSamples", [720]]]);
  const midnight = new Date(); midnight.setUTCHours(0, 0, 0, 0);
  const secsToday = (Date.now() - midnight.getTime()) / 1000;
  let secs = 0, tx = 0;
  for (const s of samples) {
    if (secs >= secsToday) break;
    secs += s.samplePeriodSecs;
    tx += s.numNonVoteTransactions ?? s.numTransactions;
  }
  state[c.id].txToday = secs < secsToday ? tx * secsToday / secs : tx;
  state[c.id].txEstimated = secs < secsToday;
}

async function loadCoinPrice(coin) {
  const d = await getJSON("https://api.coinbase.com/v2/prices/" + coin + "-USD/spot");
  coinUsd[coin] = Number(d.data.amount);
}

async function loadEvmStats(c) {
  const s = await getJSON(c.explorer + "/api/v2/stats");
  if (Number(s.coin_price)) coinUsd[c.coin || "ETH"] = Number(s.coin_price);
  state[c.id].txToday = Number(s.transactions_today);
}

async function loadBitcoinGas() {
  const [fees, prices] = await Promise.all([
    getJSON("https://mempool.space/api/v1/fees/recommended"),
    getJSON("https://mempool.space/api/v1/prices"),
  ]);
  const sat = fees.halfHourFee;
  state.bitcoin.gas = sat + " sat/vB";
  state.bitcoin.transferUsd = (sat * BTC_TX_VBYTES / 1e8) * prices.USD;
  state.bitcoin.gasErr = null;
}

async function loadBitcoinTx() {
  const s = await getJSON("https://api.blockchair.com/bitcoin/stats");
  state.bitcoin.txToday = s.data?.transactions_24h;
  state.bitcoin.txIs24h = true;
}

async function loadDex(c) {
  const d = await getJSON(
    "https://api.llama.fi/overview/dexs/" + encodeURIComponent(c.llama) +
    "?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true"
  );
  state[c.id].dex = d.total24h;
}

async function refreshGas() {
  await Promise.all(CHAINS.map(c =>
    (c.id === "bitcoin" ? loadBitcoinGas() : c.solana ? loadSolanaGas(c) : loadEvmGas(c)).catch(e => (state[c.id].gasErr = e.message))
  ));
  renderChains();
  document.getElementById("gas-time").textContent = utcTime(new Date());
}

async function refreshSlow() {
  const show = p => p.then(renderChains); // draw each value as soon as it arrives
  await Promise.all([
    show(loadBitcoinTx().catch(() => {})),
    ...CHAINS.filter(c => c.explorer).map(c => show(loadEvmStats(c).catch(() => {}))),
    ...CHAINS.filter(c => c.solana).map(c => show(loadSolanaTx(c).catch(() => {}))),
    ...CHAINS.filter(c => c.estimateTx).map(c => show(estimateTxToday(c).catch(() => new Promise(r => setTimeout(r, 4000)).then(() => estimateTxToday(c))).catch(() => {}))),
    ...[...new Set(CHAINS.filter(c => c.coin && !c.explorer).map(c => c.coin))].map(coin => show(loadCoinPrice(coin).catch(() => {}))),
    ...CHAINS.map(c => show(loadDex(c).catch(() => (state[c.id].dex = null)))),
  ]);
  renderChains();
  document.getElementById("activity-time").textContent = utcTime(new Date());
}

// ---------- render ----------
const chainHead = c => el("div", { class: "chain" }, el("span", { class: "dot", style: "background:" + c.color }), c.name);
const stat = (label, value, hint) => el("div", { class: "stat" },
  el("div", { class: "label" }, label),
  el("div", { class: "value" }, value),
  ...(hint ? [el("div", { class: "dim" }, hint)] : []));

function renderChains() {
  document.getElementById("gas").replaceChildren(...CHAINS.map(c => {
    const s = state[c.id];
    const value = s.gasErr ? el("span", { class: "err" }, "unavailable") : (s.gas ?? "…");
    return el("div", { class: "card", style: "--c:" + c.color }, chainHead(c),
      stat("Gas", value),
      stat("Simple transfer", s.transferUsd == null ? "—" : fmtUsd(s.transferUsd)));
  }));
  document.getElementById("activity").replaceChildren(...CHAINS.map(c => {
    const s = state[c.id];
    return el("div", { class: "card", style: "--c:" + c.color }, chainHead(c),
      stat("DEX volume", s.dex == null ? "—" : fmtUsd(s.dex), "last 24h"),
      stat("Transactions", (s.txEstimated ? "≈ " : "") + fmtInt(s.txToday), s.txIs24h ? "last 24h" : s.txEstimated ? "today (UTC), estimate" : "today (UTC)"));
  }));
}

async function loadNfts() {
  const box = document.getElementById("nfts");
  let data;
  try {
    data = await getJSON("data/nfts.json?t=" + Date.now());
  } catch {
    box.replaceChildren(el("div", { class: "card empty" }, "NFT data is not ready yet."));
    return;
  }
  const cards = NFT_CHAINS.map(id => CHAINS.find(c => c.id === id)).map(c => {
    const list = data.chains?.[c.id];
    if (!Array.isArray(list)) return el("div", { class: "card", style: "--c:" + c.color }, chainHead(c), el("div", { class: "empty" }, "NFT data is currently unavailable."));
    if (!list.length) return el("div", { class: "card", style: "--c:" + c.color }, chainHead(c), el("div", { class: "empty" }, "No NFT trading in the last 24h."));
    return el("div", { class: "card", style: "--c:" + c.color }, chainHead(c), ...list.map((n, i) => {
      const sym = " " + (n.symbol || "");
      return el("div", { class: "nft rank-" + (i + 1) },
        el("div", { class: "nft-name" }, (i + 1) + ". " + n.name),
        el("div", { class: "nft-row" },
          el("span", {}, "Volume: " + (n.volume == null ? "—" : n.volume + sym)),
          el("span", {}, "Floor: " + (n.floor == null ? "—" : n.floor + sym)),
          el("span", {}, "Sales: " + fmtInt(n.sales))));
    }));
  });
  const when = data.updatedAt ? utcTime(new Date(data.updatedAt)) : "";
  box.replaceChildren(el("p", { class: "note" }, when), ...cards);
}

// ---------- start ----------
renderChains();
refreshGas();
refreshSlow().then(refreshGas); // again once prices are in, so transfer costs show
loadNfts();
setInterval(refreshGas, GAS_REFRESH_MS);
setInterval(refreshSlow, SLOW_REFRESH_MS);
setInterval(loadNfts, SLOW_REFRESH_MS);

// ---------- light / dark mode ----------
function setTheme(theme, save) {
  document.documentElement.dataset.theme = theme;
  if (save) localStorage.setItem("theme", theme);
  document.querySelectorAll("[data-theme-choice]").forEach(b =>
    b.setAttribute("aria-pressed", String(b.dataset.themeChoice === theme)));
}
document.querySelectorAll("[data-theme-choice]").forEach(b =>
  b.addEventListener("click", () => setTheme(b.dataset.themeChoice, true)));
setTheme(document.documentElement.dataset.theme, false);

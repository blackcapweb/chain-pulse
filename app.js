// Chain Pulse — everything here is read-only. No wallet, no signatures, no links.

const CHAINS = [
  { id: "ethereum", icon: "ethereum",  name: "Ethereum",        color: "#8a92b2", explorer: "https://eth.blockscout.com",              rpc: "https://ethereum-rpc.publicnode.com",   llama: "ethereum" },
  { id: "base", icon: "base",      name: "Base",            color: "#0052ff", explorer: "https://base.blockscout.com",             rpc: "https://mainnet.base.org", histRpc: "https://base-rpc.publicnode.com",              llama: "base" },
  { id: "arbitrum", icon: "arbitrum",  name: "Arbitrum",        color: "#28a0f0", explorer: "https://arbitrum.blockscout.com",          rpc: "https://arb1.arbitrum.io/rpc",          llama: "arbitrum" },
  { id: "ink", icon: "ink",       name: "Ink",             color: "#7132f5", explorer: "https://explorer.inkonchain.com",         rpc: "https://rpc-gel.inkonchain.com",        llama: "ink" },
  { id: "robinhood", icon: "robinhood", name: "Robinhood Chain", color: "#ccff00", explorer: "https://robinhoodchain.blockscout.com",  rpc: "https://rpc.mainnet.chain.robinhood.com",  llama: "robinhood chain" },
  { id: "polygon", icon: "polygon",   name: "Polygon",         color: "#8247e5", explorer: "https://polygon.blockscout.com",          rpc: "https://polygon.drpc.org", rpcBackup: "https://1rpc.io/matic", llama: "polygon", coin: "POL" },
  { id: "avalanche", icon: "avalanche", name: "Avalanche",       color: "#e84142",                                                rpc: "https://avalanche-c-chain-rpc.publicnode.com", llama: "avalanche", coin: "AVAX", estimateTx: true },
  { id: "solana", icon: "solana",    name: "Solana",          color: "#14f195", solana: "https://solana-rpc.publicnode.com",    llama: "solana", coin: "SOL" },
  { id: "bnb", icon: "bsc",       name: "BNB Chain",       color: "#f0b90b",                                                rpc: "https://bsc-rpc.publicnode.com",      llama: "bsc", coin: "BNB", estimateTx: true },
  { id: "hyperliquid", icon: "hyperliquid", name: "Hyperliquid",   color: "#50e3c2",                                                rpc: "https://rpc.hyperliquid.xyz/evm",     llama: "hyperliquid l1", coin: "HYPE", estimateTx: true },
  { id: "apechain", icon: "apechain",  name: "ApeChain",        color: "#9db8ff",                                                rpc: "https://rpc.apechain.com/http",       llama: "apechain", coin: "APE", estimateTx: true },
  { id: "bitcoin", icon: "bitcoin",   name: "Bitcoin",         color: "#f7931a", llama: "bitcoin" },
];
// Column 3 (NFT) shows these chains
const NFT_CHAINS = ["ethereum", "base", "ink", "robinhood", "bnb"];

const GAS_REFRESH_MS = 15_000;
const SLOW_REFRESH_MS = 5 * 60_000;
const ETH_TRANSFER_GAS = 21_000;
const BTC_TX_VBYTES = 140; // typical 1-in 2-out segwit transaction

const state = {}; // per-chain values

// ---------- website vs. Chrome extension ----------
// The extension shows the same page. NFT data comes from the website (updated every 15 min),
// falling back to the copy packed into the extension. Wallets are not available inside
// extension pages, so Connect opens the website instead.
const SITE = "https://blackcapweb.github.io/chain-pulse/";
const IS_EXT = location.protocol === "chrome-extension:";
async function getData(file) {
  const fresh = "?t=" + Date.now();
  if (IS_EXT) { try { return await getJSON(SITE + file + fresh); } catch {} }
  return getJSON(file + fresh);
}

// ---------- gas history, last 24 hours (read from the chains themselves) ----------
const gasHist = {};      // id -> [{ t, v, l }]
const HIST_SAMPLES = 48; // one point every ~30 minutes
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
    if (!Array.isArray(res)) throw new Error(res?.error?.message || "RPC error " + r.status);
    return calls.map((_, i) => res.find(x => x.id === i)?.result);
  } finally {
    clearTimeout(t);
  }
}

// Gas = next block's base fee + median priority tip of the last 10 blocks, read directly from the chain.
async function loadEvmGas(c) {
  const call = [["eth_feeHistory", [10, "latest", [50]]]];
  const [result] = await rpc(c.rpc, call).catch(e => (c.rpcBackup ? rpc(c.rpcBackup, call) : Promise.reject(e)));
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

// EVM: base fee of 48 blocks spread evenly over the last 24 hours.
async function loadEvmGasHistory(c) {
  const url = c.histRpc || c.rpc;
  const [latest] = await rpc(url, [["eth_getBlockByNumber", ["latest", false]]]);
  const n = parseInt(latest.number, 16), ts = parseInt(latest.timestamp, 16);
  const [older] = await rpc(url, [["eth_getBlockByNumber", ["0x" + (n - 10000).toString(16), false]]]);
  const blocksPerDay = 86400 / ((ts - parseInt(older.timestamp, 16)) / 10000);
  const nums = Array.from({ length: HIST_SAMPLES }, (_, i) => n - Math.round(i * blocksPerDay / (HIST_SAMPLES - 1)));
  const blocks = [];
  for (let i = 0; i < nums.length; i += 10) { // small batches: some public RPCs limit batch size
    blocks.push(...await rpc(url, nums.slice(i, i + 10).map(b => ["eth_getBlockByNumber", ["0x" + b.toString(16), false]])));
  }
  const pts = blocks.filter(Boolean).map(b => {
    const v = parseInt(b.baseFeePerGas || "0x0", 16) / 1e9;
    return { t: parseInt(b.timestamp, 16) * 1000, v, l: fmtGwei(v) };
  }).sort((a, b) => a.t - b.t);
  // chains with no base fee (BNB) have a flat price: nothing to chart
  gasHist[c.id] = pts.some(p => p.v > 0) ? pts : null;
}

// Bitcoin: median fee rate per block over the last 24 hours (mempool.space).
async function loadBitcoinGasHistory() {
  const d = await getJSON("https://mempool.space/api/v1/mining/blocks/fee-rates/24h");
  gasHist.bitcoin = d.map(x => ({ t: x.timestamp * 1000, v: x.avgFee_50, l: x.avgFee_50 + " sat/vB" }));
}

async function refreshGasHistory() {
  const retry = f => f().catch(() => new Promise(r => setTimeout(r, 4000)).then(f));
  await Promise.all(CHAINS.map(c => {
    const f = c.id === "bitcoin" ? loadBitcoinGasHistory : c.solana ? null : () => loadEvmGasHistory(c);
    if (!f) { gasHist[c.id] = null; return; }
    return retry(f).then(renderChains).catch(() => {});
  }));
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
const ICON_BASE = "https://icons.llamao.fi/icons/chains/rsz_";
function img(src, cls, alt = "") {
  const i = el("img", { class: cls, src, alt, loading: "lazy", referrerpolicy: "no-referrer", decoding: "async" });
  i.addEventListener("error", () => i.classList.add("broken")); // keep layout, hide broken images
  return i;
}
const chainHead = c => el("div", { class: "chain" },
  img(ICON_BASE + c.icon + ".jpg", "chain-icon"),
  el("span", { class: "dot", style: "background:" + c.color }), c.name);
const STAT_KIND = { "Gas": "k-gas", "Simple transfer": "k-transfer", "DEX volume": "k-dex", "Transactions": "k-tx" };
const stat = (label, value, hint) => el("div", { class: "stat " + (STAT_KIND[label] || "") },
  el("div", { class: "label" }, label),
  el("div", { class: "value" }, value),
  ...(hint ? [el("div", { class: "dim" }, hint)] : []));

// Sparkline: 2px line in the chain color, hover shows the nearest point (time + value).
const SVG_NS = "http://www.w3.org/2000/svg";
function sparkline(points, color) {
  const wrap = el("div", { class: "spark" });
  if (points.length < 2) {
    wrap.append(el("div", { class: "spark-empty" }, "Loading 24h history…"));
    return wrap;
  }
  const W = 200, H = 36, pad = 3;
  const vs = points.map(p => p.v), min = Math.min(...vs), max = Math.max(...vs);
  const t0 = points[0].t, t1 = points.at(-1).t;
  const x = t => pad + (W - 2 * pad) * (t1 === t0 ? 1 : (t - t0) / (t1 - t0));
  const y = v => max === min ? H / 2 : H - pad - (H - 2 * pad) * (v - min) / (max - min);
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `Gas over the last ${Math.round((t1 - t0) / 3600000)} hours: low ${points[vs.indexOf(min)].l}, high ${points[vs.indexOf(max)].l}`);
  const line = document.createElementNS(SVG_NS, "polyline");
  line.setAttribute("points", points.map(p => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" "));
  line.setAttribute("fill", "none");
  line.setAttribute("stroke", color);
  line.setAttribute("stroke-width", "2");
  line.setAttribute("vector-effect", "non-scaling-stroke");
  line.setAttribute("stroke-linejoin", "round");
  line.setAttribute("stroke-linecap", "round");
  svg.append(line);
  const dot = el("span", { class: "spark-dot", style: "background:" + color });
  const tip = el("span", { class: "spark-tip" });
  wrap.append(svg, dot, tip);
  wrap.addEventListener("pointermove", e => {
    const r = wrap.getBoundingClientRect();
    const tx = t0 + (t1 - t0) * Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const p = points.reduce((a, b) => Math.abs(b.t - tx) < Math.abs(a.t - tx) ? b : a);
    const px = x(p.t) / W * r.width, py = y(p.v) / H * r.height;
    dot.style.left = px + "px"; dot.style.top = py + "px";
    tip.textContent = utcTime(new Date(p.t)) + " · " + p.l;
    tip.style.left = Math.min(Math.max(px, 60), r.width - 60) + "px";
    wrap.classList.add("hover");
  });
  wrap.addEventListener("pointerleave", () => wrap.classList.remove("hover"));
  return wrap;
}

// Thin bar: this chain's DEX volume relative to the largest chain on the page.
function volumeBar(value, max, color) {
  const pct = value && max ? Math.max(1.5, 100 * value / max) : 0;
  return el("div", { class: "bar", style: "--c:" + color, title: value ? `${fmtUsd(value)} · ${(100 * value / max).toFixed(1)}% of the top chain` : "" },
    el("span", { style: `width:${pct}%` }));
}

const withBar = (node, bar) => (node.append(bar), node);

// Simple 24h gas line. Hover shows time + value. Nothing is shown when there is no history to chart.
function gasChart(c) {
  const pts = gasHist[c.id];
  if (!pts || pts.length < 2) return el("div", { class: "gas-chart empty" });
  return el("div", { class: "gas-chart" }, el("span", { class: "gas-chart-label" }, "24h"), sparkline(pts, c.color));
}

function renderChains() {
  const maxDex = Math.max(0, ...CHAINS.map(c => state[c.id].dex || 0));
  document.getElementById("chains").replaceChildren(...CHAINS.map(c => {
    const s = state[c.id];
    const gas = s.gasErr ? el("span", { class: "err" }, "unavailable") : (s.gas ?? "…");
    return el("div", { class: "card", style: "--c:" + c.color }, chainHead(c),
      stat("Gas", gas),
      stat("Simple transfer", s.transferUsd == null ? "—" : fmtUsd(s.transferUsd)),
      gasChart(c),
      withBar(stat("DEX volume", s.dex == null ? "—" : fmtUsd(s.dex), "last 24h"), volumeBar(s.dex, maxDex, c.color)),
      stat("Transactions", (s.txEstimated ? "≈ " : "") + fmtInt(s.txToday),
        s.txIs24h ? "last 24h" : s.txEstimated ? "today (UTC), estimate" : "today (UTC)"));
  }));
}

// Connected = paid within 24h and not disconnected.
const VIEW_KEY = "disconnected";
const isConnected = () => !!unlockedUntil() && localStorage.getItem(VIEW_KEY) !== "1";
const nftChains = () => NFT_CHAINS.map(id => CHAINS.find(c => c.id === id));
const chainCard = (c, ...kids) => el("div", { class: "card", style: "--c:" + c.color }, ...kids);

// Top 10 collections of the last 24h for one chain (free page, and right column of the paid page)
// Warning tags (computed by scripts/fetch-nfts.mjs)
const FLAG = {
  new: ["New", "Collection created less than 7 days ago. Be careful: copies of known projects are often new."],
  wash: ["Suspicious volume", "24h sales are 10x or more the number of owners: the same wallets may be trading back and forth."],
};
const flagTags = flags => (flags || []).filter(f => FLAG[f]).map(f => el("span", { class: "flag flag-" + f, title: FLAG[f][1] }, FLAG[f][0]));

function nftCard(c, list) {
  if (!Array.isArray(list)) return chainCard(c, chainHead(c), el("div", { class: "empty" }, "NFT data is currently unavailable."));
  if (!list.length) return chainCard(c, chainHead(c), el("div", { class: "empty" }, "No NFT trading in the last 24h."));
  return chainCard(c, chainHead(c), el("div", { class: "nft-list" }, ...list.map((n, i) => {
    const vSym = " " + (n.volumeSymbol || n.symbol || ""), fSym = " " + (n.floorSymbol || n.symbol || "");
    return el("div", { class: "nft rank-" + (i + 1) },
      n.image ? img(n.image, "nft-img") : el("div", { class: "nft-img placeholder" }, String(i + 1)),
      el("div", { class: "nft-name" }, (i + 1) + ". " + n.name, ...flagTags(n.flags)),
      el("div", { class: "nft-row" },
        el("span", { class: "k-vol" }, "Volume: " + (n.volume == null ? "—" : n.volume + vSym)),
        el("span", { class: "k-floor" }, "Floor: " + (n.floor == null ? "—" : n.floor + fSym)),
        el("span", { class: "k-sales" }, "Sales: " + fmtInt(n.sales))));
  })));
}

// Latest sales for one chain (left column of the paid page)
const saleRow = x => el("div", { class: "sale" },
  x.image ? img(x.image, "nft-img") : el("div", { class: "nft-img placeholder" }, (x.name || "?").trim().charAt(0) || "?"),
  el("div", { class: "sale-name" }, x.name, ...flagTags(x.flags)),
  el("div", { class: "sale-row" },
    el("span", { class: "sale-price k-vol" }, x.price == null ? "—" : x.price + " " + x.symbol),
    el("span", { class: "k-sales" }, ago(x.time))));

function saleCard(c, list) {
  const head = el("div", { class: "sales-head" }, chainHead(c),
    el("span", { class: "sales-count", "data-count": c.id }, saleCount(c.id, list)));
  if (!Array.isArray(list)) return chainCard(c, head, el("div", { class: "empty" }, "Sales data is currently unavailable."));
  if (!list.length) return chainCard(c, head, el("div", { class: "empty" }, "No sales in the last 24h."));
  return chainCard(c, head, el("div", { class: "sale-wrap" }, el("div", { class: "sale-list", "data-sales": c.id }, ...list.map(saleRow))));
}

// ---------- live sales (while the paid page is open) ----------
// Between two OpenSea updates, new sales are read from the chains themselves: public nodes,
// no key, read-only. OpenSea's marketplace contract (Seaport) logs one event per filled order.
// Names and pictures of brand-new sales are completed by the next OpenSea update.
const SEAPORT = ["0x0000000000000068f116a894984e2db1123eb395", "0x00000000000000adc04c56bf30ac9d3c0aaf14dc"]; // 1.6, 1.5
const ORDER_FULFILLED = "0x9d9af8e38d66c62e2c12f0225249fd9d721c54b83f48d9352c97c6cacdcb6f31";
const COIN0 = "0x" + "0".repeat(40);
// Only well-known currencies: a fake token calling itself "ETH" must not show up as a price.
const LIVE = {
  ethereum: { rpc: "https://ethereum-rpc.publicnode.com", step: 100, coins: { [COIN0]: ["ETH", 18], "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2": ["WETH", 18], "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48": ["USDC", 6] } },
  base: { rpc: "https://base-rpc.publicnode.com", step: 3000, coins: { [COIN0]: ["ETH", 18], "0x4200000000000000000000000000000000000006": ["WETH", 18], "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": ["USDC", 6] } },
  ink: { rpc: "https://rpc-gel.inkonchain.com", step: 900, coins: { [COIN0]: ["ETH", 18], "0x4200000000000000000000000000000000000006": ["WETH", 18] } },
  robinhood: { rpc: "https://rpc.mainnet.chain.robinhood.com", step: 5000, coins: { [COIN0]: ["ETH", 18], "0x0bd7d308f8e1639fab988df18a8011f41eacad73": ["WETH", 18], "0x5fc5360d0400a0fd4f2af552add042d716f1d168": ["USDG", 6] } },
  bnb: { rpc: "https://bsc-rpc.publicnode.com", step: 1500, coins: { [COIN0]: ["BNB", 18], "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c": ["WBNB", 18] } },
};
const LIVE_MS = 15_000, LIVE_MAX_GAP = 30 * 60, SALES_N = 100;
const topLists = {};   // chain -> list from data/nfts.json (names, logos and tags of known collections)
let logos = {};        // "chain:contract" -> { name, image }, from data/logos.json
const baseSales = {};  // chain -> list from data/sales.json
const live = {};       // chain -> { items: Map, last, blockTime, ok }
const nftNames = {};   // chain:contract -> collection name read from the contract
const hex = n => "0x" + Math.max(0, Math.floor(n)).toString(16);

// One OrderFulfilled log -> the NFTs sold and what was paid for them.
function decodeSale(log, coins) {
  const w = log.data.slice(2).match(/.{64}/g), num = i => BigInt("0x" + w[i]);
  const items = (at, size) => {
    const start = Number(num(at)) / 32, n = Number(num(start));
    return Array.from({ length: n }, (_, k) => { const i = start + 1 + k * size; return { type: Number(num(i)), token: "0x" + w[i + 1].slice(24).toLowerCase(), id: num(i + 2), amount: num(i + 3) }; });
  };
  const offer = items(2, 4), paid = items(3, 5), isNft = x => x.type === 2 || x.type === 3;
  const listed = offer.some(isNft); // seller's listing, otherwise a buyer's accepted offer
  const nfts = (listed ? offer : paid).filter(isNft), money = (listed ? paid : offer).filter(x => x.type < 2);
  const coin = money.length && money.every(m => m.token === money[0].token) ? coins[money[0].token] : null;
  if (!coin) return [];
  const total = Number(money.reduce((s, m) => s + m.amount, 0n)) / 10 ** coin[1];
  return nfts.map(n => ({ key: log.transactionHash + n.token + n.id, contract: n.token, id: n.id.toString(), price: Number((total / nfts.length).toPrecision(4)), symbol: coin[0] }));
}

const decodeText = r => { // ABI string -> plain text
  try {
    const len = parseInt(r.slice(66, 130), 16), b = r.slice(130, 130 + len * 2).match(/../g).map(h => parseInt(h, 16));
    return new TextDecoder().decode(new Uint8Array(b)).replace(/[\p{C}]/gu, "").trim().slice(0, 40);
  } catch { return ""; }
};

async function pollLive(id) {
  const cfg = LIVE[id], base = baseSales[id];
  if (!cfg || !Array.isArray(base)) return;
  const st = (live[id] ||= { items: new Map(), last: 0, blockTime: 0, ok: 0 });
  const [head] = await rpc(cfg.rpc, [["eth_getBlockByNumber", ["latest", false]]]);
  if (!head) throw new Error("no block");
  const top = parseInt(head.number, 16), topTime = parseInt(head.timestamp, 16);
  if (!st.blockTime) {
    const [old] = await rpc(cfg.rpc, [["eth_getBlockByNumber", [hex(top - 1000), false]]]);
    if (!old) throw new Error("no block");
    st.blockTime = (topTime - parseInt(old.timestamp, 16)) / 1000;
  }
  // First time: from the newest known sale on. Later: from the last block seen, with a small overlap.
  const gap = Math.min(LIVE_MAX_GAP, topTime - (base[0]?.time ?? 0));
  const oldest = top - Math.ceil(LIVE_MAX_GAP / st.blockTime);
  const from = Math.max(oldest, st.last ? st.last - Math.ceil(15 / st.blockTime) : top - Math.ceil(gap / st.blockTime));
  for (let a = from; a <= top; a += cfg.step) {
    const [logs] = await rpc(cfg.rpc, [["eth_getLogs", [{ address: SEAPORT, topics: [ORDER_FULFILLED], fromBlock: hex(a), toBlock: hex(Math.min(top, a + cfg.step - 1)) }]]]);
    if (!Array.isArray(logs)) throw new Error("no logs");
    for (const log of logs) {
      let sold = [];
      try { sold = decodeSale(log, cfg.coins); } catch {}
      const time = Math.round(topTime - (top - parseInt(log.blockNumber, 16)) * st.blockTime);
      // An accepted offer logs both sides; the buyer's side has the full price.
      for (const x of sold) if (x.price > 0 && !(st.items.get(x.key)?.price >= x.price)) st.items.set(x.key, { ...x, time });
    }
  }
  st.last = top;
  const missing = [...new Set([...st.items.values()].map(x => x.contract))].filter(k => !(id + ":" + k in nftNames)).slice(0, 40);
  if (missing.length) {
    const r = await rpc(cfg.rpc, missing.map(k => ["eth_call", [{ to: k, data: "0x06fdde03" }, "latest"]])).catch(() => null);
    if (r) missing.forEach((k, i) => (nftNames[id + ":" + k] = r[i] ? decodeText(r[i]) : ""));
  }
  st.ok = Date.now();
}

// OpenSea's list plus everything newer that was read live.
function salesFor(id) {
  const base = baseSales[id], st = live[id];
  if (!Array.isArray(base) || !st) return base ?? null;
  const newest = base[0]?.time ?? 0;
  for (const [k, x] of st.items) if (x.time <= newest) st.items.delete(k); // now covered by OpenSea
  const fresh = [...st.items.values()].sort((a, b) => b.time - a.time).slice(0, SALES_N).map(x => {
    const sold = base.find(o => o.contract === x.contract), top = topLists[id]?.find(o => o.contracts?.includes(x.contract));
    const logo = logos[id + ":" + x.contract];
    const shortId = x.id.length > 8 ? x.id.slice(0, 6) + "…" : x.id;
    return { ...x, name: (logo?.name || nftNames[id + ":" + x.contract] || "NFT") + " #" + shortId, image: logo?.image || null, flags: top?.flags || sold?.flags };
  });
  return [...fresh, ...base].slice(0, SALES_N);
}
const saleCount = (id, list) => {
  if (!Array.isArray(list)) return "";
  const isLive = live[id] && Date.now() - live[id].ok < 60_000;
  return isLive && list.length ? "● Live · last sale " + ago(list[0].time) : list.length + " latest sales";
};

let liveBusy = false;
async function refreshLive() {
  if (liveBusy || document.hidden || !isConnected()) return;
  liveBusy = true;
  await Promise.all(Object.keys(LIVE).map(async id => {
    try { await pollLive(id); } catch {} // chain not reachable: keep showing OpenSea's list
    const list = salesFor(id), box = document.querySelector(`[data-sales="${id}"]`), count = document.querySelector(`[data-count="${id}"]`);
    if (count) count.textContent = saleCount(id, list);
    if (!box || !list?.length) return;
    const at = box.scrollTop;
    box.replaceChildren(...list.map(saleRow));
    box.scrollTop = at;
  }));
  liveBusy = false;
}

async function loadNfts() {
  const on = isConnected();
  updateConnect();
  document.body.classList.toggle("connected", on); // paid page: no network/gas column
  document.getElementById("nft-title").textContent = on ? "NFT market" : "Top NFTs of the last 24h";
  document.getElementById("nft-note").textContent = on
    ? "Left: the 100 latest sales. Right: the 10 top collections of the last 24h."
    : "The 10 collections with the highest volume in the last 24h.";
  const free = document.getElementById("nfts"), paid = document.getElementById("paid");
  free.hidden = on; paid.hidden = !on;
  const box = on ? paid : free;
  const [data, sales, logoData] = await Promise.all([
    getData("data/nfts.json").catch(() => null),
    on ? getData("data/sales.json").catch(() => null) : null,
    on ? getData("data/logos.json").catch(() => null) : null,
  ]);
  if (!data) return box.replaceChildren(el("div", { class: "card empty" }, "NFT data is not ready yet."));
  const when = d => (d?.updatedAt ? utcTime(new Date(d.updatedAt)) : "—");
  if (!on) return free.replaceChildren(el("p", { class: "note" }, when(data)), ...nftChains().map(c => nftCard(c, data.chains?.[c.id])));
  if (sales) Object.assign(baseSales, sales.chains);
  Object.assign(topLists, data.chains);
  if (logoData) logos = logoData;
  // paid: one row per chain, latest sales on the left, top 24h on the right
  paid.replaceChildren(
    el("div", { class: "paid-head" },
      el("div", {}, el("h3", {}, "Latest sales"), el("p", { class: "note" }, "OpenSea data " + when(sales) + " · chains marked Live add new sales every 15s")),
      el("div", {}, el("h3", {}, "Top of the last 24h"), el("p", { class: "note" }, "Updated " + when(data)))),
    ...nftChains().map(c => el("div", { class: "paid-row" },
      saleCard(c, salesFor(c.id)), nftCard(c, data.chains?.[c.id]))));
  refreshLive();
}

// ---------- connect: 1-hour table, unlocked for 24h by a small support payment on Base ----------
// The payment is a plain ETH transfer: no contract call, no approval, no signature.
const PAY_TO = "0xc123845004bd6e542925Db155A517038ac47d56A";                   // Base address that receives support payments (set before publishing)
const PAY_WEI = 10n ** 13n;            // 0.00001 ETH
const PAY_LABEL = "0.00001 ETH";
const BASE_CHAIN_ID = "0x2105";        // 8453
const BASE_RPC = "https://mainnet.base.org";
const UNLOCK_KEY = "salesUnlock";
const UNLOCK_MS = 24 * 3600 * 1000;

function unlockedUntil() {
  try {
    const u = JSON.parse(localStorage.getItem(UNLOCK_KEY));
    return u && u.until > Date.now() ? u.until : 0;
  } catch { return 0; }
}

// Checks on Base itself that the transaction succeeded, went to PAY_TO and paid enough.
async function verifyPayment(hash, from) {
  for (let i = 0; i < 40; i++) {
    const [tx, rc] = await rpc(BASE_RPC, [["eth_getTransactionByHash", [hash]], ["eth_getTransactionReceipt", [hash]]]).catch(() => []);
    if (rc) {
      return rc.status === "0x1" && tx &&
        tx.to?.toLowerCase() === PAY_TO.toLowerCase() &&
        (!from || tx.from?.toLowerCase() === from.toLowerCase()) &&
        BigInt(tx.value) >= PAY_WEI;
    }
    await new Promise(r => setTimeout(r, 3000));
  }
  return false;
}

// Did this wallet already pay in the last 24h (e.g. in another browser)? Read from Base via Blockscout.
async function findRecentPayment(from) {
  const since = Date.now() - UNLOCK_MS;
  let url = `https://base.blockscout.com/api/v2/addresses/${PAY_TO}/transactions?filter=to`;
  for (let page = 0; page < 5 && url; page++) {
    const d = await getJSON(url);
    for (const t of d.items || []) {
      const time = Date.parse(t.timestamp);
      if (time < since) return null;
      if (t.from?.hash?.toLowerCase() === from.toLowerCase() && t.status === "ok" && BigInt(t.value) >= PAY_WEI)
        return { hash: t.hash, until: time + UNLOCK_MS };
    }
    const n = d.next_page_params;
    url = n ? `https://base.blockscout.com/api/v2/addresses/${PAY_TO}/transactions?filter=to&` + new URLSearchParams(n) : null;
  }
  return null;
}

let payStatus = "";
function setStatus(t) { payStatus = t; document.getElementById("pay-status").textContent = t; }
async function payAndUnlock() {
  const eth = window.ethereum;
  if (!eth) { return setStatus("No browser wallet found."); }
  try {
    setStatus("Connect your wallet…");
    const [from] = await eth.request({ method: "eth_requestAccounts" });
    setStatus("Checking for a payment in the last 24h…");
    const paid = await findRecentPayment(from).catch(() => null);
    if (paid) {
      localStorage.setItem(UNLOCK_KEY, JSON.stringify(paid));
      localStorage.removeItem(VIEW_KEY);
      setStatus("");
      return loadNfts();
    }
    try {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: BASE_CHAIN_ID }] });
    } catch (e) {
      if (e.code !== 4902) throw e;
      await eth.request({ method: "wallet_addEthereumChain", params: [{ chainId: BASE_CHAIN_ID, chainName: "Base",
        nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: [BASE_RPC], blockExplorerUrls: ["https://basescan.org"] }] });
    }
    // Never send unless the wallet is really on Base (some wallets ignore or silently skip the switch).
    const chainNow = await eth.request({ method: "eth_chainId" });
    if (String(chainNow).toLowerCase() !== BASE_CHAIN_ID) {
      return setStatus("Please switch your wallet to the Base network, then press Connect again. Nothing was sent.");
    }
    setStatus(`Confirm ${PAY_LABEL} on Base in your wallet…`);
    const hash = await eth.request({ method: "eth_sendTransaction",
      params: [{ from, to: PAY_TO, value: "0x" + PAY_WEI.toString(16), chainId: BASE_CHAIN_ID }] });
    setStatus("Confirming on Base…");
    if (!(await verifyPayment(hash, from))) return setStatus("Payment not confirmed. Nothing unlocked.");
    localStorage.setItem(UNLOCK_KEY, JSON.stringify({ hash, until: Date.now() + UNLOCK_MS }));
    localStorage.removeItem(VIEW_KEY);
    setStatus("");
  } catch (e) {
    setStatus(e?.code === 4001 ? "Cancelled. Nothing paid." : "Error: " + (e?.message || e));
  }
  loadNfts();
}

const ago = t => {
  const m = Math.max(0, Math.round((Date.now() / 1000 - t) / 60));
  return m < 1 ? "just now" : m < 60 ? m + " min ago" : Math.floor(m / 60) + " h " + (m % 60) + " min ago";
};

// Connected -> "Disconnect" (back to 24h). Paid but disconnected -> "Connect" again, no new payment.
function updateConnect() {
  const btn = document.getElementById("connect");
  if (IS_EXT) return;
  document.getElementById("refresh").hidden = !isConnected();
  const on = isConnected();
  btn.classList.toggle("big", !on);
  if (on) btn.textContent = "Disconnect";
  else btn.replaceChildren(el("span", { class: "connect-main" }, "Latest Sales"),
    el("span", { class: "connect-sub" }, unlockedUntil() ? "Connect" : `Connect · ${PAY_LABEL}/day`));
}
function onConnectClick() {
  if (isConnected()) localStorage.setItem(VIEW_KEY, "1");              // disconnect
  else if (unlockedUntil()) localStorage.removeItem(VIEW_KEY);        // reconnect, already paid today
  else return payAndUnlock();
  setStatus("");
  loadNfts();
}

// Paid page: reload the latest data files now (they are rebuilt every 15 minutes).
async function onRefreshClick() {
  const btn = document.getElementById("refresh");
  btn.disabled = true; btn.textContent = "↻ Refreshing…";
  await loadNfts().catch(() => {});
  btn.disabled = false; btn.textContent = "↻ Refresh";
}

// ---------- start ----------
renderChains();
refreshGas();
refreshSlow().then(refreshGas);
refreshGasHistory();
setInterval(refreshGasHistory, 10 * 60_000); // again once prices are in, so transfer costs show
loadNfts();
setInterval(refreshGas, GAS_REFRESH_MS);
setInterval(refreshSlow, SLOW_REFRESH_MS);
setInterval(loadNfts, SLOW_REFRESH_MS);
setInterval(refreshLive, LIVE_MS);
{
  const btn = document.getElementById("connect");
  document.getElementById("refresh").addEventListener("click", onRefreshClick);
  if (IS_EXT) btn.addEventListener("click", () => window.open(SITE, "_blank", "noopener"));
  else if (PAY_TO) btn.addEventListener("click", onConnectClick);
  else { btn.disabled = true; btn.title = "Payments not set up yet"; }
}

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

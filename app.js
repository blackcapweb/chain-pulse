// Chain Pulse — everything here is read-only. No wallet, no signatures, no links.

const CHAINS = [
  { id: "ethereum",  name: "Ethereum",        color: "#8a92b2", explorer: "https://eth.blockscout.com",              rpc: "https://ethereum-rpc.publicnode.com",   llama: "ethereum" },
  { id: "base",      name: "Base",            color: "#0052ff", explorer: "https://base.blockscout.com",             rpc: "https://mainnet.base.org",              llama: "base" },
  { id: "ink",       name: "Ink",             color: "#7132f5", explorer: "https://explorer.inkonchain.com",         rpc: "https://rpc-gel.inkonchain.com",        llama: "ink" },
  { id: "robinhood", name: "Robinhood Chain", color: "#ccff00", explorer: "https://robinhoodchain.blockscout.com",  rpc: "https://rpc.mainnet.chain.robinhood.com",  llama: "robinhood chain" },
  { id: "bitcoin",   name: "Bitcoin",         color: "#f7931a", llama: "bitcoin" },
];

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

const fmtInt = n => (n == null || isNaN(n) ? "—" : Math.round(n).toLocaleString("tr-TR"));
function fmtUsd(n) {
  if (n == null || isNaN(n)) return "—";
  if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + " Mr";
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
let ethUsd = null; // ETH price, from the explorer stats

// Gas = next block's base fee + median priority tip of the last 10 blocks, read directly from the chain.
async function loadEvmGas(c) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const r = await fetch(c.rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_feeHistory", params: [10, "latest", [50]] }),
      signal: ctrl.signal,
    });
    const { result } = await r.json();
    const base = parseInt(result.baseFeePerGas.at(-1), 16) / 1e9;
    const tips = result.reward.map(x => parseInt(x[0], 16) / 1e9).sort((a, b) => a - b);
    const gwei = base + tips[Math.floor(tips.length / 2)];
    state[c.id].gas = fmtGwei(gwei);
    state[c.id].transferUsd = ethUsd ? gwei * 1e-9 * ETH_TRANSFER_GAS * ethUsd : null;
    state[c.id].gasErr = null;
  } finally {
    clearTimeout(t);
  }
}

async function loadEvmStats(c) {
  const s = await getJSON(c.explorer + "/api/v2/stats");
  if (Number(s.coin_price)) ethUsd = Number(s.coin_price);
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
    (c.id === "bitcoin" ? loadBitcoinGas() : loadEvmGas(c)).catch(e => (state[c.id].gasErr = e.message))
  ));
  renderChains();
  document.getElementById("updated").textContent =
    "Son güncelleme: " + new Date().toLocaleTimeString("tr-TR");
}

async function refreshSlow() {
  await Promise.all([
    loadBitcoinTx().catch(() => {}),
    ...CHAINS.filter(c => c.explorer).map(c => loadEvmStats(c).catch(() => {})),
    ...CHAINS.map(c => loadDex(c).catch(() => (state[c.id].dex = null))),
  ]);
  renderChains();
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
    const value = s.gasErr ? el("span", { class: "err" }, "okunamadı") : (s.gas ?? "…");
    return el("div", { class: "card" }, chainHead(c),
      stat("Gas", value),
      stat("Basit transfer", s.transferUsd == null ? "—" : fmtUsd(s.transferUsd)));
  }));
  document.getElementById("activity").replaceChildren(...CHAINS.map(c => {
    const s = state[c.id];
    return el("div", { class: "card" }, chainHead(c),
      stat("DEX hacmi", s.dex == null ? "—" : fmtUsd(s.dex), "son 24 saat"),
      stat("İşlem sayısı", fmtInt(s.txToday), s.txIs24h ? "son 24 saat" : "bugün (UTC)"));
  }));
}

async function loadNfts() {
  const box = document.getElementById("nfts");
  let data;
  try {
    data = await getJSON("data/nfts.json?t=" + Date.now());
  } catch {
    box.replaceChildren(el("div", { class: "card empty" }, "NFT verisi henüz hazır değil."));
    return;
  }
  const cards = CHAINS.map(c => {
    const list = data.chains?.[c.id];
    if (list == null) return el("div", { class: "card" }, chainHead(c), el("div", { class: "empty" }, "NFT verisi şu an alınamıyor."));
    if (!list.length) return el("div", { class: "card" }, chainHead(c), el("div", { class: "empty" }, "Bugün filtreyi geçen mint yok."));
    return el("div", { class: "card" }, chainHead(c), ...list.map(n => el("div", { class: "nft" },
      el("div", { class: "nft-name" }, n.name),
      el("div", { class: "nft-row" },
        el("span", {}, "Mint: " + (n.mintPrice == null ? "—" : n.mintPrice === 0 ? "Ücretsiz" : n.mintPrice + " " + n.symbol)),
        el("span", {}, "Floor: " + (n.floor == null ? "—" : n.floor + " " + n.symbol)),
        el("span", {}, fmtInt(n.mintsToday) + " mint")))));
  });
  const when = data.updatedAt ? "Güncelleme: " + new Date(data.updatedAt).toLocaleTimeString("tr-TR") : "";
  box.replaceChildren(el("p", { class: "note" }, when), ...cards);
}

// ---------- start ----------
renderChains();
refreshSlow().then(refreshGas); // stats first, so the ETH price is known for transfer costs
loadNfts();
setInterval(refreshGas, GAS_REFRESH_MS);
setInterval(refreshSlow, SLOW_REFRESH_MS);
setInterval(loadNfts, SLOW_REFRESH_MS);

// Chain Pulse — everything here is read-only. No wallet, no signatures, no links.

const CHAINS = [
  { id: "ethereum",  name: "Ethereum",        color: "#8a92b2", explorer: "https://eth.blockscout.com",               llama: "ethereum" },
  { id: "base",      name: "Base",            color: "#0052ff", explorer: "https://base.blockscout.com",              llama: "base" },
  { id: "ink",       name: "Ink",             color: "#7132f5", explorer: "https://explorer.inkonchain.com",          llama: "ink" },
  { id: "robinhood", name: "Robinhood Chain", color: "#ccff00", explorer: "https://robinhoodchain.blockscout.com",   llama: "robinhood chain" },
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
async function loadEvm(c) {
  const s = await getJSON(c.explorer + "/api/v2/stats");
  const gwei = s.gas_prices?.average ?? s.gas_prices?.fast;
  const ethUsd = Number(s.coin_price);
  state[c.id].gas = fmtGwei(gwei);
  state[c.id].transferUsd = gwei != null && ethUsd ? gwei * 1e-9 * ETH_TRANSFER_GAS * ethUsd : null;
  state[c.id].txToday = Number(s.transactions_today);
  state[c.id].gasErr = null;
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
    (c.id === "bitcoin" ? loadBitcoinGas() : loadEvm(c)).catch(e => (state[c.id].gasErr = e.message))
  ));
  renderChains();
  document.getElementById("updated").textContent =
    "Son güncelleme: " + new Date().toLocaleTimeString("tr-TR");
}

async function refreshSlow() {
  await Promise.all([
    loadBitcoinTx().catch(() => {}),
    ...CHAINS.map(c => loadDex(c).catch(() => (state[c.id].dex = null))),
  ]);
  renderChains();
}

// ---------- render ----------
function renderChains() {
  const tbody = document.querySelector("#chains tbody");
  tbody.replaceChildren(...CHAINS.map(c => {
    const s = state[c.id];
    const name = el("div", { class: "chain" }, el("span", { class: "dot", style: "background:" + c.color }), c.name);
    const gasCell = s.gasErr ? el("span", { class: "err" }, "okunamadı") : (s.gas ?? "…");
    const tx = el("td", {}, fmtInt(s.txToday));
    if (s.txIs24h) tx.append(el("div", { class: "dim" }, "son 24 saat"));
    return el("tr", {},
      el("td", {}, name),
      el("td", {}, gasCell),
      el("td", {}, s.transferUsd == null ? "—" : fmtUsd(s.transferUsd)),
      tx,
      el("td", {}, s.dex == null ? "—" : fmtUsd(s.dex)),
    );
  }));
}

async function loadNfts() {
  const box = document.getElementById("nfts");
  let data;
  try {
    data = await getJSON("data/nfts.json?t=" + Date.now());
  } catch {
    box.replaceChildren(el("div", { class: "empty" }, "NFT verisi henüz hazır değil."));
    return;
  }
  const groups = CHAINS.map(c => {
    const list = data.chains?.[c.id];
    const head = el("h3", {}, c.name);
    if (list == null) return el("div", { class: "nft-group" }, head, el("div", { class: "empty" }, "Bu ağ için NFT verisi şu an alınamıyor."));
    if (!list.length) return el("div", { class: "nft-group" }, head, el("div", { class: "empty" }, "Bugün filtreyi geçen mint yok."));
    const rows = list.map(n => el("tr", {},
      el("td", {}, n.name),
      el("td", {}, n.mintPrice == null ? "—" : (n.mintPrice === 0 ? "Ücretsiz" : n.mintPrice + " " + n.symbol)),
      el("td", {}, n.floor == null ? "—" : n.floor + " " + n.symbol),
      el("td", {}, fmtInt(n.mintsToday)),
    ));
    const table = el("table", {},
      el("thead", {}, el("tr", {}, el("th", {}, "Koleksiyon"), el("th", {}, "Mint fiyatı"), el("th", {}, "Floor"), el("th", {}, "Bugünkü mint"))),
      el("tbody", {}, ...rows));
    return el("div", { class: "nft-group" }, head, el("div", { class: "table-wrap" }, table));
  });
  const when = data.updatedAt ? "NFT verisi: " + new Date(data.updatedAt).toLocaleString("tr-TR") : "";
  box.replaceChildren(el("p", { class: "note" }, when), ...groups);
}

// ---------- start ----------
renderChains();
refreshGas();
refreshSlow();
loadNfts();
setInterval(refreshGas, GAS_REFRESH_MS);
setInterval(refreshSlow, SLOW_REFRESH_MS);
setInterval(loadNfts, SLOW_REFRESH_MS);

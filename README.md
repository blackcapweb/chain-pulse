# Chain Pulse

Read-only dashboard for Ethereum, Base, Ink, Robinhood Chain and Bitcoin:

- Live gas price and the cost of a simple transfer (refreshes every 15 s)
- Transactions today (UTC; Bitcoin: last 24 h)
- DEX volume, last 24 h
- Today's NFT mints with mint price and floor (trending collections only)

No wallet connection, no signatures, no outbound links.

## How it works

- `index.html`, `app.js`, `style.css`: static page. Gas, tx and DEX data are fetched in the browser from Blockscout, mempool.space, Blockchair and DefiLlama.
- `scripts/fetch-nfts.mjs`: run hourly by GitHub Actions (`.github/workflows/nfts.yml`), writes `data/nfts.json` from OpenSea (EVM) and Magic Eden (Ordinals).

## Setup

1. Add an OpenSea API key as the repository secret `OPENSEA_API_KEY`.
2. Enable GitHub Pages (deploy from branch `main`, root folder).

Local preview: `npx http-server . -p 8137`

## Chrome extension

The same dashboard ships as a Chrome extension (Manifest V3, no permissions).
Clicking the toolbar icon opens the dashboard in a tab.

```sh
node scripts/build-extension.mjs   # -> dist/extension and dist/chain-pulse-extension.zip
```

Load it: `chrome://extensions` → Developer mode → **Load unpacked** → `dist/extension`.
Upload `dist/chain-pulse-extension.zip` to the Chrome Web Store to publish.

Inside the extension, NFT data is read from the website (`SITE` in `app.js`), falling back to
the copy packed at build time. Wallets are not available in extension pages, so the Connect
button opens the website.

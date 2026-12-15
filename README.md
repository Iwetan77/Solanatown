# SolanaTown

A live Solana token map for CoinGecko's Long Tail hackathon. A flame means a pool is trading faster than its own recent pace. Select the house to see how much liquidity stands behind that activity, who holds the supply and which checks are still unknown.

![A sampled Solana village in daylight](docs/media/town.png)

**Live:** https://solanatown-seven.vercel.app (Vercel, private Blob history store, CDN-cached API routes)

## Setup

Use Node.js 24, pnpm 11, a writable local data directory and a WebGL 2 browser. The tested environment uses WSL Ubuntu. A CoinGecko key with Analyst access enables the full dataset.

```sh
git clone https://github.com/Iwetan77/Solanatown.git
cd Solanatown
cp .env.example .env.local
# Edit .env.local in your editor before starting the server.
pnpm i
pnpm dev
```

Open [the village](http://localhost:3000). Set `COINGECKO_API_KEY` in the local file, choose `pro` or `demo` for `COINGECKO_API_TIER` and set `COINGECKO_RPM` within the plan limit. Use at most 100 on Demo. Keep the key off the client. A fresh install waits for its first snapshot. Later starts can show a recent saved town immediately. A checkpoint over ten minutes old triggers a refresh before the response. If the feed is empty, the last known snapshot keeps its original timestamp. Run one server per key so the process-local limiter covers all requests.

Local runs use Node 24's built-in SQLite support for five-minute measurements in `data/solanatown.sqlite`. The checkpoint in `data/state.json.gz` stores the latest town, token metadata, peaks, launch cohorts and hourly comparisons. The first local checkpoint imports prior SQLite history without changing the old rows. Override the paths with `SOLANATOWN_DB` and `SOLANATOWN_STATE`.

For Vercel, connect a **private** Blob store using the server-side `BLOB_READ_WRITE_TOKEN` or `BLOB_STORE_ID` with OIDC. A connected store replaces the local recorder with a compressed checkpoint written at most once per 20 minutes per process. Recent observations can be lost on restart. There is no SQLite archive in this mode. Without a store, history on Vercel lasts only for the lifetime of each instance. The limiter and refresh lock are process-local. Use one writer per API key.

Use the **search bar** to find a token by symbol, name or contract address, or a wallet by address. Select **Hottest** to inspect a spike or **Ghost Town** to examine thin or collapsed liquidity. Hover a roof for the underlying metrics, click a walker for the latest sampled trade, drag to orbit, right-drag to pan and scroll to zoom. The field guide explains the map. The trees and gardens on empty plots, the river, lake and hills are scenery.

## How CoinGecko API is used

The server sends the key in a header. It validates responses with Zod, shares in-flight requests, caches results by path, backs off on 429 and caps the token bucket at 300 requests per minute. When an incoming request finds a snapshot between 45 seconds and ten minutes old, it receives the timestamped snapshot and starts a background refresh. On-demand lookups share the same budget. [Endpoint contracts and plan notes](docs/ENDPOINTS.md) and [mapping decisions](docs/DECISIONS.md) detail the sampled fields.

In the table, `N` expands to `/onchain/networks/solana`. Braced names are addresses or IDs.

| Endpoint | Use |
| --- | --- |
| `N/trending_pools` | Candidate houses and volume windows |
| `N/new_pools` | Recent launches and pool enrollment |
| `N/pools` | High-volume sample |
| `N/pools/{pool}` | Recheck cohort members outside the current sample |
| `N/pools/{pool}/ohlcv/hour` | Town Hall chart and seven-day replay |
| `N/pools/{pool}/trades` | Unique wallet walkers and sampled buy or sell direction |
| `N/pools/{pool}/liquidity_events` | Recent additions and removals where the DEX is tracked |
| `N/tokens/{mint}/info` | Categories, concentration, holder count, authorities, launchpad data and trust checks |
| `N/tokens/{mint}` | Price, total reserves and top pools |
| `N/tokens/{mint}/top_holders` | Ranked holder list |
| `N/tokens/{mint}/holders_chart` | Holder series returned by the detail API |
| `N/tokens/{mint}/top_traders` | Probe and contract coverage for trader PnL only |
| `/onchain/categories` | Probe of cross-network categories only |
| `/onchain/categories/{id}/pools` | Probe of mixed-network membership only |
| `/onchain/wallets/{address}/balances?networks=solana` | Returned holdings matched to houses |
| `/onchain/wallets/{address}/pnl?networks=solana` | Realized plus unrealized PnL on your house |
| `/onchain/search/pools` | Search response probe and contract tests only |
| `/onchain/pools/megafilter?networks=solana` | Additional long-tail, established and frontier pools |
| `/ping` | Key tier check during probing |

The live map samples up to 300 base tokens. Each uses its deepest observed pool. Districts use the first narrative category, then a launchpad category. Missing metadata stays separate from a known empty category list. Long-tail volume excludes Downtown majors and ghosts. Houses stand on plots along ring streets and face the road; straight avenues split the districts. Roof color and style indicate district, height and footprint scale with liquidity, cracks indicate concentration and boards mark raised security flags. A scaffold marks a pool under 24 hours old.

Heat compares the last hour with the hourly rate over the preceding portion of the 24-hour window, shortened for young pools. A flame requires at least 3× and $2,000 in the last hour. Zero or insufficient history yields unknown. Ghosts have under $1,000 liquidity or a drop of at least 80% from an observed peak of $5,000 or more.

## How Solana is used

Every displayed pool comes from Solana. Town Hall copies the full mint and links to Solscan. Each walker is a wallet: an orange shirt means its last sampled trade was a buy, blue means a sell, and size follows USD trade buckets. Skin tone and hair vary per wallet and carry no meaning. Buyers approach along the street in front of a house. Sellers head away along that street. Walkers steer around buildings. Only the last sampled trade per wallet is shown, up to 400 walkers. Trades are sampled from the 12 busiest pools on every refresh plus 12 that rotate through the rest, and each house first gets up to 12 of its newest traders before any house gets more, so one busy token can't fill the town. Selecting a house draws a crowd: the wallets that traded it plus the nearest walkers. That movement is a UI interaction, not a trade.

**Search** takes a symbol, a contract address or a wallet. Tokens on the map open their Town Hall. A full address that isn't on the map goes to `/api/lookup/{address}`, which asks CoinGecko whether it is a Solana token (price, liquidity, volume, FDV) or a wallet (portfolio value, realized and unrealized PnL, top holdings, best and worst realized trades). Holdings that have a house here are one click away. A wallet that is walking in the village is followed by the camera. Lookups have their own budget of 30 a minute inside the shared 300 rpm limit, so searches never starve the village refresh.

**Connect wallet** discovers Wallet Standard extensions such as Phantom, Backpack and Solflare through the Solana wallet adapter. The server forwards only the public address for balance and PnL lookups. No signature, transaction or private key is requested. Your visitor tours the intersection of the returned positive balances and mapped tokens. Disconnect removes the house and visitor.

## Screenshots

Playwright captured the village above and the following live views. The sample changes over time.

![Town Hall showing a score and its deductions](docs/media/hall.png)

![Wallet search: portfolio, PnL and best trades, with the walker found in the village](docs/media/search.png)

![Daily narrative with the sample window and district shares](docs/media/almanac.png)

## Publishing and verification

Open [the Almanac](http://localhost:3000/almanac) for a deterministic recap or [the facts API](http://localhost:3000/api/almanac) for its inputs. Embed the condensed edition from a deployed instance using the following markup on the same origin.

```html
<iframe src="/embed/almanac" title="SolanaTown daily almanac" width="560" height="520"></iframe>
```

```sh
pnpm typecheck && pnpm lint && pnpm vitest run
pnpm exec playwright install chromium
pnpm build && pnpm e2e
pnpm tsx scripts/assert-honest-labels.ts
pnpm tsx scripts/check-submission.ts
```

On the original WSL host, export `LD_LIBRARY_PATH=$HOME/.cache/pw-libs/root/usr/lib/x86_64-linux-gnu` before Playwright. The browser tests use a live server and require API access. Run `CAPTURE_MEDIA=1 pnpm e2e media.spec.ts` after a build to refresh the four images. The submission check expects a synchronized checkout of main. See [the three-minute walkthrough](docs/DEMO.md).

## Honest limitations

- The map is a rotating sample. District area follows observed volume share, with minimum widths for readability, and a district is widened when it needs room for its houses (for example, many tokens whose CoinGecko categories haven't loaded yet). The labels always show the real share. If a district's plots run out, a house can move to the other maturity band of the same district; Town Hall says so. Use the displayed percentages and raw metrics.
- A verdict starts at 100 and floors at zero. Unknown checks are skipped and listed, so a high score with sparse data offers little evidence. The latest 30 liquidity events can cover less than a day. Large turnover alone cannot establish wash trading. Scores are heuristics. They do not provide investment advice.
- [Replay](http://localhost:3000/replay) follows up to 60 current long-tail pools by volume through 168 completed hourly slots. It shows price and volume only. The current selection introduces survivorship bias. Missing candles remain unknown.
- Local SQLite samples require incoming traffic and at least five minutes between observations. Inactive periods leave gaps. Unseen token peaks expire after 14 days. Launch cohorts are retained for 37 days. Peak liquidity is token-level across observed main pools. Pool switches can affect the comparison. The Almanac compares available observations within a day and only counts ghost transitions among matching tokens. Coverage can change while category metadata loads.
- Launch cohorts use the observed DEX as a venue proxy. Only pools first observed under 24 hours old enter. Survival uses the first available observation at or after each mark. Rechecks can lag during downtime. A missing reading stays pending. No historic liquidity is inferred from candles.
- The API plan, supported DEXs and returned wallet balance page limit coverage. Unknown PnL stays neutral. The browser wallet tests use a mock connection.
- The performance test requires 300 distinct sampled tokens and 400 wallets. It measures CPU work inside the frame callback. Browser presentation intervals can be longer on software graphics.

## Attribution

On-chain data provided by [GeckoTerminal](https://www.geckoterminal.com/) · Powered by [CoinGecko API](https://www.coingecko.com/en/api/). See the [CoinGecko attribution guide](https://brand.coingecko.com/resources/attribution-guide).

## Model credits

All houses, villagers, trees, terrain and effects are procedural three.js geometry or drawn in code. No external GLB models are included. Steering, flocking, particles and flow fields draw on Daniel Shiffman's *The Nature of Code*. The interface uses Fredoka and Nunito.

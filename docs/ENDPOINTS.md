# CoinGecko endpoints: what the docs say

Checked on 2026-12-15 against `https://docs.coingecko.com/llms.txt` and each endpoint's reference page (`https://docs.coingecko.com/reference/<page>.md`). Nothing here comes from memory. Response shapes are pinned by the raw fixtures that `scripts/probe.ts` saves to `fixtures/` and by the zod schemas in `src/server/schemas.ts`.

## Base URL, auth, limits

| | Pro key (Basic/Analyst/Lite/Pro/Enterprise) | Demo key |
|---|---|---|
| Root URL | `https://pro-api.coingecko.com/api/v3` | `https://api.coingecko.com/api/v3` |
| Header | `x-cg-pro-api-key` | `x-cg-demo-api-key` |
| Rate limit | depends on plan | 100 calls/min |

- Onchain endpoints use the same auth with `/onchain` in the path. Network id: `solana`.
- The app uses the header method only. Query-string keys are never used because they leak into logs.
- Every request counts toward the per-minute limit, 4xx/5xx included. Our limiter is a token bucket capped at **300 rpm** (`COINGECKO_RPM`, clamped to 300), and it backs off exponentially on 429.
- Error codes we handle: `10005` plan restricted, `10010`/`10011` wrong key type for the root URL, `429` rate limited.
- The plan tier is set with `COINGECKO_API_TIER` (`pro` | `demo`). `probe.ts` auto-detects a mismatch through `/ping` and prints the right value.

## Endpoints used

"Plan" means the minimum plan listed on the endpoint's reference page.

| Name (fixture) | Path | Plan | Fields we use | Powers |
|---|---|---|---|---|
| trending_pools | `/onchain/networks/{network}/trending_pools?include=base_token,quote_token,dex&page=` | all | pool address, name, `pool_created_at`, `reserve_in_usd`, `fdv_usd`, `market_cap_usd`, `volume_usd.{m5,m15,m30,h1,h6,h24}`, `transactions.*.{buys,sells,buyers,sellers}`, `price_change_percentage.*`, base token relationship + included token (address, symbol, name) | village buildings (hot set) |
| new_pools | `/onchain/networks/{network}/new_pools?include=…&page=` | all (page > 10 needs Analyst) | same as above | frontier ring, launchpad cohort |
| top_pools | `/onchain/networks/{network}/pools?include=…&sort=h24_volume_usd_desc&page=` | all | same as above | center/middle rings |
| pool | `/onchain/networks/{network}/pools/{address}?include=…&include_volume_breakdown=true` | all | pool attributes + buy/sell volume | Town Hall |
| pool_ohlcv | `/onchain/networks/{network}/pools/{pool_address}/ohlcv/{day\|hour\|minute\|second}?aggregate=&limit=&currency=usd&before_timestamp=` | all (history depth depends on plan) | `ohlcv_list` `[ts, o, h, l, c, v]` | price chart, 7-day replay |
| pool_trades | `/onchain/networks/{network}/pools/{pool_address}/trades` | all (last 300 trades / 24h without Analyst params) | `tx_from_address`, `kind` (buy/sell), `volume_in_usd`, `block_timestamp` | villagers |
| liquidity_events | `/onchain/networks/{network}/pools/{pool_address}/liquidity_events?kind=&per_page=` | **Analyst+** | add/remove kind, USD value, timestamp | Town Hall liquidity events |
| token_info | `/onchain/networks/{network}/tokens/{address}/info` | all | `holders.count`, `holders.distribution_percentage.top_10`, `mint_authority`, `freeze_authority`, `is_honeypot`, `gt_score`, `categories`, `gt_category_ids`, `launchpad_details`, `developer_holding_percentage` | cracks (concentration), **security flags**, districts, Verdict |
| token_data | `/onchain/networks/{network}/tokens/{address}?include=top_pools` | all | price, FDV, market cap, total reserve, top pools | Town Hall pools list |
| top_holders | `/onchain/networks/{network}/tokens/{address}/top_holders?holders=` | **Analyst+** (beta) | holder address, percentage, value | Town Hall top holders |
| holders_chart | `/onchain/networks/{network}/tokens/{token_address}/holders_chart?days=7\|30\|max` | **Analyst+** (beta) | `[timestamp, holder_count]` | holder trend |
| top_traders | `/onchain/networks/{network_id}/tokens/{token_address}/top_traders?traders=&sort=` | **Analyst+** (beta) | trader address, realized/unrealized PnL | villager PnL glow |
| categories | `/onchain/categories?sort=h24_volume_usd_desc&page=` | **Analyst+** | id, name, `h24_volume_usd`, `reserve_in_usd`, `volume_change_percentage` | districts list |
| category_pools | `/onchain/categories/{category_id}/pools?include=base_token&sort=&page=` | **Analyst+** | pools (all networks, filtered to `solana_` ids) | district membership |
| wallet_balances | `/onchain/wallets/{address}/balances?networks=solana` | **Analyst+** | token address, balance, value_usd | your house |
| wallet_pnl | `/onchain/wallets/{address}/pnl?networks=solana` | **Analyst+** | realized/unrealized PnL | your house PnL |
| search_pools | `/onchain/search/pools?query=&network=solana&include=base_token` | all | pools | search box |
| megafilter | `/onchain/pools/megafilter?networks=solana&sort=&page=&include=base_token` (+ `reserve_in_usd_min`, `pool_created_hour_max`, `top_10_holders_percentage_max`, `checks`, …) | **Analyst+** | pools | extra long-tail sampling |

## Notes and gaps

- **Token security exists, inside token_info.** There's no separate "token security" endpoint. `/tokens/{address}/info` returns `mint_authority`, `freeze_authority` (`'yes'|'no'`), `is_honeypot` (boolean or `'unknown'`) and `gt_score`, so the **boarded door stays**. It's drawn only when token_info has been fetched and a flag is actually raised. `'unknown'` renders as unknown, never as safe.
- **Categories are cross-network.** `/onchain/categories` has no network filter, and its volume numbers cover every chain. District share is therefore computed from the **Solana pools we sample** (summed `volume_usd.h24` per category), not from the category totals. See `docs/DECISIONS.md`.
- **Trades without Analyst params** return the last 300 trades from the past 24h. That's plenty for villagers.
- **WebSocket** (`wss`, beta): available on paid plans, Basic and up (5 connections on Basic, 10 on Analyst+). `OnchainTrade` (G2) works from Basic. `OnchainNewToken` (G4) needs **Analyst+**. Each response costs 0.1 credit. SolanaTown polls REST on a budget instead (see snapshot), because it's simpler and works on every tier. WebSocket stays a possible future addition.
- Endpoints the probing key's plan can't reach are listed in `fixtures/_unavailable.json`. Those features render "unknown" or "not available on this API plan". They are never guessed.

## Attribution

Source: CoinGecko Attribution Guide, <https://brand.coingecko.com/resources/attribution-guide>, linked from docs.coingecko.com.
For onchain data the guide says: *"When displaying on-chain data from GeckoTerminal or Coingecko API, please attribute it as follows"*. The text options include "On-chain data provided by GeckoTerminal" (link `https://www.geckoterminal.com`) and "Powered by Coingecko API" (link `https://www.coingecko.com/en/api/`). The attribution has to sit in a visible spot close to the data, without implying a partnership. The optional UTM is `?utm_source=solanatown&utm_medium=referral`.

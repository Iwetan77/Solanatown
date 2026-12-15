# Decisions (spec vs. what the API actually returns)

Each entry gives the change and the reason. Newest at the bottom.

1. **Boarded door is kept.** The spec allowed dropping it if no Solana security endpoint existed. There's no standalone endpoint, but `/onchain/networks/solana/tokens/{address}/info` returns `mint_authority`, `freeze_authority` and `is_honeypot`. `null` or `'unknown'` values render as "unknown" and never draw a door.
2. **Liquidity events are tracked per DEX.** The probe got `HTTP 400 "Liquidity events are not tracked for this network or DEX."` for an Orca pool, and pumpswap/raydium pools work. The Town Hall shows "not tracked by CoinGecko for this DEX" when the API says so.
3. **District share comes from sampled Solana pools, not category totals.** `/onchain/categories` is cross-network (its top ids include `robinhood-tokenized-securities`, `clanker-world`), and `/onchain/categories/{id}/pools` mixes networks (`robinhood_`, `eth_`, `solana_` ids). District land = the category's share of summed `volume_usd.h24` across the Solana pools in our snapshot, and the UI states the sample size.
4. **Ranking by "top pools" volume includes wash pools.** `/onchain/networks/solana/pools?sort=h24_volume_usd_desc` returned pools with `reserve_in_usd` of `0.0005` USD. They are classified as Ghost Town (liquidity below the floor), not dropped silently.

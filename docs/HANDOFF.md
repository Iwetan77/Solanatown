# Handoff: where the build stands (2026-12-15, ~02:50 local)

Read this first, then `docs/ENDPOINTS.md` and `docs/DECISIONS.md`. The original build spec (phases 0–10, gates, git rules) is the source of truth. Ask the owner for it if you don't have it.

## Hard rules that still apply
- Never commit `.env*` (except `.env.example`) or `*.sqlite`. The CoinGecko key lives only in `.env.local` (`COINGECKO_API_KEY`, `COINGECKO_API_TIER=pro`). Never print or log it.
- **No AI attribution anywhere**: no Co-authored-by, no "Generated with", nothing in commits, README or code. Don't change git user.name or user.email.
- Commit per phase as `phase-N: <summary>` and push to `origin main` (https://github.com/Iwetan77/Solanatown.git). Never force-push.
- Never weaken a gate to make it pass. Never fabricate data: missing data renders "unknown".

## Done and passing
- **Phase 0** (committed): the key is a pro/Analyst key and all 18 endpoints are probed. Fixtures are in `fixtures/`.
- **Phase 1** (committed): `src/server/coingecko.ts` (token bucket at ≤300 rpm, burst-safe, 429 backoff, TTL cache), `schemas.ts` (zod, built from fixtures), `snapshot.ts` (300 tokens every 45s, about 83 rpm worst case), `detail.ts`, `recorder.ts` (SQLite), and routes `/api/village`, `/api/token/[address]`, `/api/almanac` (stub). `scripts/smoke.ts` passes.
- **Phase 2** (committed): `src/sim/model.ts` (rings, Downtown for majors, heat measured against the token's own baseline, ghosts) and `src/sim/layout.ts` (seeded sectors, spatial hash). Tests pass.
- **Uncommitted until this WIP commit; unit tests pass (58/58):**
  - `src/sim/agents.ts`: Nature of Code steering and flocking, with tests.
  - `src/sim/particles.ts`: pool and flow field, with tests.
  - `src/verdict/rules.ts`: Verdict rules. **No tests written yet.**
  - `src/client/*`: three.js scene, Village, TownHall, Legend, shareCard, Attribution. A `WalletHouse` placeholder returns null.
  - `e2e/*.spec.ts` and `playwright.config.ts` are written but **not run yet**.

## In progress: visual restyle (owner's request)
The owner wants the look of this reference video: https://x.com/DilumSanjaya/status/2089033113460727968/video/1. It's a bright, cozy village builder:
- green grass, a dense low-poly forest ring, winding dirt paths, a river and lake;
- colorful houses with gable roofs (red, blue, yellow), towers and barns, and a campfire plaza at the center (= Downtown);
- small chunky villagers;
- a cream parchment UI with brown rims and a rounded font: a top resource bar, a left "quests" card, a bottom menu, and a villager info card;
- soft daylight with sun shadows and a tilted isometric-style camera.

The approved mapping (every visual stays tied to a real metric):
- Building type and roof color come from the district. Height = liquidity (`HEIGHT` config lowered to 0.9–5.5).
- Cracks, boarded door and scaffolding stay as they are now.
- Heat shows as a flame icon bubble over the building plus embers and an orange ground ring.
- Ghost Town is a grey clearing with leaning houses.
- The top bar shows real totals: tokens, long-tail 24h volume, hot count, ghosts, villagers.
- Clicking a villager opens a card: wallet, last trade, size.
- Forest, river and lake are scenery only, and the legend labels them that way.

Status:
- Fonts Fredoka and Nunito are in `public/fonts` (`@font-face` rules still need adding to `globals.css`; the old Fraunces/Plex fonts were removed). `globals.css`, `village.css` and `src/client/scene.ts` still have the OLD dusk style.
- **Next step: rewrite `src/client/scene.ts` (keep its public API) and restyle the CSS.**

Owner's 3D models: `C:\Users\DELL\Downloads\elements` (WSL: `/mnt/c/Users/DELL/Downloads/elements`).
- `just_people.glb` (CC-BY-4.0, by Miguelangelo Rosario, walk animation "Take 001", about 54k triangles) and `human.glb` (CC-BY-4.0, by doctortex) are OK to use with credit.
- `people_at_restaurant_street.glb` (CC-BY-4.0) is heavy.
- `female_sitting.glb` is too heavy (1.1M triangles).
- `farmers_pack_low-poly.glb` is CC-BY-NC: **don't use it** (cash-prize entry).
- Credit any model you use in the README and the app.

## Remaining phases (cut order if short on time: Phase 8 → time-lapse → LLM polish → share card)
1. **Phase 3–5 gates:**
   - `pnpm add -D pngjs @types/pngjs` (typecheck fails until then). Then `pnpm build && pnpm e2e`.
   - Headless Chromium needs `LD_LIBRARY_PATH=$HOME/.cache/pw-libs/root/usr/lib/x86_64-linux-gnu` (libnss3/libnspr4 extracted there without sudo).
   - Perf gate: median frame time under 20 ms at 300 buildings, 400 villagers and 2000 particles. If it fails, STOP and report a profile.
   - The e2e debug hooks are on `window.__debug` (see `Village.tsx`).
2. **Phase 6:**
   - Add `tests/verdict` with table-driven cases, missing-data cases, boundaries, and a check that every reason string contains a number.
   - Add an e2e test for CA copy, verdict reasons and share PNG (`window.__lastShare`, `window.__lastCopied`).
3. **Phase 7:**
   - Cohort logic is in `src/history/cohort.ts`, and the recorder already enrolls pools. Write tests with a fake clock.
   - 7-day replay from hourly OHLCV, labeled "price/volume replay".
   - `scripts/assert-honest-labels.ts`.
4. **Phase 8:** wallet connect (`@solana/wallet-adapter`, read-only) → `scene.setYou(wallet, holdings, pnlPositive)` already exists. Use `/onchain/wallets/{addr}/balances` and `/pnl`.
5. **Phase 9:**
   - `src/almanac/facts.ts`, `template.ts`, optional Groq polish with a number validator, `/almanac` and `/embed/almanac`.
   - Facts worth surfacing:
     - About 59% of long-tail volume sits in tokens with no CoinGecko category.
     - Wash pools: millions of 24h volume on less than $1 of liquidity.
6. **Phase 10:** README sections, `docs/DEMO.md`, `scripts/check-submission.ts`, screenshots in `docs/media/`.

## Gotchas
- **Dev server:** the snapshot timer lives on `globalThis`, so restart `pnpm dev` after editing `snapshot.ts`.
- **Next 16:** `agentRules: false` is set so it doesn't create AGENTS.md.
- **ESLint:** the react-hooks rules forbid setState inside effects and reading refs during render. The scene is created in a callback ref.

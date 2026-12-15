/** CoinGecko attribution per https://brand.coingecko.com/resources/attribution-guide (on-chain data section). */
export const ATTRIBUTION_TEXT = "On-chain data provided by GeckoTerminal · Powered by CoinGecko API";

export function Attribution({ className }: { className?: string }) {
  return (
    <p className={`attribution ${className ?? ""}`} data-testid="attribution">
      On-chain data provided by{" "}
      <a href="https://www.geckoterminal.com/?utm_source=solanatown&utm_medium=referral" target="_blank" rel="noreferrer">GeckoTerminal</a>
      {" · "}Powered by{" "}
      <a href="https://www.coingecko.com/en/api/?utm_source=solanatown&utm_medium=referral" target="_blank" rel="noreferrer">CoinGecko API</a>
    </p>
  );
}

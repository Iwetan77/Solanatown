import type { Metadata, Viewport } from "next";
import { Attribution } from "@/client/Attribution";
import "./globals.css";
import "./village.css";

export const metadata: Metadata = {
  title: "SolanaTown · a live village of the Solana long tail",
  description: "Every building is a Solana token, every walker a wallet that just traded it. Risk verdicts, ghost towns and a daily almanac from CoinGecko on-chain data.",
};

export const viewport: Viewport = { themeColor: "#fff4d6" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <footer className="site-footer">
          <Attribution />
        </footer>
      </body>
    </html>
  );
}

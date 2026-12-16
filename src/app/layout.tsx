import type { Metadata, Viewport } from "next";
import { Attribution } from "@/client/Attribution";
import "./globals.css";
import "./village.css";

export const metadata: Metadata = {
  title: "SolanaTown · a live village of the Solana long tail",
  description: "Every building is a Solana token, every walker a wallet that just traded it. Risk verdicts, ghost towns and a daily almanac from CoinGecko on-chain data.",
  metadataBase: new URL("https://thesolanatown.vercel.app"),
  openGraph: {
    title: "SolanaTown · the Solana long tail as a live town",
    description: "Every house is a token, every walker a real wallet. Flames, ghost towns and a Degen Frontier, from live CoinGecko on-chain data.",
    url: "/", siteName: "SolanaTown", type: "website",
    images: [{ url: "/og.jpg", width: 1200, height: 630, alt: "SolanaTown: a 3D village of Solana tokens on a laptop screen" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "SolanaTown · the Solana long tail as a live town",
    description: "Every house is a token, every walker a real wallet. Live CoinGecko on-chain data.",
    images: ["/og.jpg"],
  },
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

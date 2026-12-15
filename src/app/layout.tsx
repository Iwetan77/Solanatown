import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SolanaTown",
  description: "A live 3D village of the Solana long tail.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

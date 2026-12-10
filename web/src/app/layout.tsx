import type { Metadata, Viewport } from "next";
import { Fredoka, Nunito } from "next/font/google";
import "./globals.css";

const display = Fredoka({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-display" });
const body = Nunito({ subsets: ["latin"], weight: ["400", "600", "700", "800"], variable: "--font-body" });

export const metadata: Metadata = {
  title: "Sketch & Seal — draw, guess, encrypted",
  description: "A multiplayer draw-and-guess game where the secret word is sealed with Zama fhEVM.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ff6b4a" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="sketchseal" className={`${display.variable} ${body.variable}`}>
      <body>{children}</body>
    </html>
  );
}

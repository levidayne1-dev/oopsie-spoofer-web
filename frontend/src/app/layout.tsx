import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "OOPSIE Studio — TikTok & Instagram Spoofer",
  description: "Paste a TikTok or Instagram Reel link, add aesthetic text overlays, and generate spoofed variants.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="antialiased selection:bg-indigo-500/30 selection:text-indigo-200">
        {children}
      </body>
    </html>
  );
}

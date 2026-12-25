import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI Microdrama Studio — Local-First Directing Room",
  description:
    "Engine 1 v3.0 Literary-to-Microdrama Desktop Web Studio (Next.js 15 + SQLite Drizzle + FFmpeg)",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body
        suppressHydrationWarning
        className="min-h-screen bg-background font-sans text-foreground antialiased"
      >
        {children}
      </body>
    </html>
  );
}

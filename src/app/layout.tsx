import type { Metadata } from "next";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/jetbrains-mono";
import { MotionProvider } from "@/components/providers/motion-provider";
import { StudioCustomCursor } from "@/components/StudioCustomCursor";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI Microdrama Studio",
  description:
    "Local-first AI Microdrama Studio (Next.js 15 + SQLite Drizzle + FFmpeg)",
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
        className="min-h-screen bg-[#050811] font-sans text-[#f1f5f9] antialiased"
      >
        <MotionProvider>
          <StudioCustomCursor />
          {children}
        </MotionProvider>
      </body>
    </html>
  );
}

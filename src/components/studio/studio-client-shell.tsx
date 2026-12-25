"use client";

import dynamic from "next/dynamic";
import type { StudioSnapshot } from "@/types/studio";

const StudioWorkspaceNoSSR = dynamic(
  () =>
    import("@/components/studio/studio-workspace").then(
      (mod) => mod.StudioWorkspace
    ),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-screen w-screen items-center justify-center bg-background text-xs text-muted-foreground">
        Loading AI Microdrama Studio...
      </div>
    ),
  }
);

export function StudioClientShell({
  initialSnapshot,
}: {
  initialSnapshot: StudioSnapshot;
}) {
  return <StudioWorkspaceNoSSR initialSnapshot={initialSnapshot} />;
}

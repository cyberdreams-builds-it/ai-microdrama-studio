"use client";

import * as React from "react";
import type { AspectRatio } from "@/lib/adapters/types";
import { cn } from "@/lib/utils";

/**
 * Ordered intuitively from vertical → square → wide for side-by-side comparison.
 * Row 1: Auto, 9:16, 2:3, 3:4, 4:5, 1:1
 * Row 2: 5:4, 4:3, 3:2, 16:9, 21:9
 */
export const ASPECT_RATIO_DISPLAY_ORDER: AspectRatio[] = [
  "Auto",
  "9:16",
  "2:3",
  "3:4",
  "4:5",
  "1:1",
  "5:4",
  "4:3",
  "3:2",
  "16:9",
  "21:9",
];

export const ASPECT_RATIO_HELPER_TEXT: Record<AspectRatio, string> = {
  Auto: "Adapts automatically to reference framing or project default",
  "9:16": "Vertical microdrama (native across all image & video models)",
  "2:3": "Tall photo (native for images · smart I2V / safe-crop for video)",
  "3:4": "Classic portrait (native across all image & video models)",
  "4:5": "Tall editorial (native for images · smart I2V / safe-crop for video)",
  "1:1": "Square frame (native across all image & video models)",
  "5:4": "Print landscape (native for images · smart I2V / safe-crop for video)",
  "4:3": "Classic frame (native across all image & video models)",
  "3:2": "35mm landscape (native for images · smart I2V / safe-crop for video)",
  "16:9": "Standard widescreen (native across all image & video models)",
  "21:9": "Ultrawide cinema (native across all image & video models)",
};

const FRAME_DIMS: Record<
  Exclude<AspectRatio, "Auto">,
  { width: number; height: number }
> = {
  "9:16": { width: 14, height: 25 },
  "2:3": { width: 14, height: 21 },
  "3:4": { width: 15, height: 20 },
  "4:5": { width: 16, height: 20 },
  "1:1": { width: 18, height: 18 },
  "5:4": { width: 20, height: 16 },
  "4:3": { width: 20, height: 15 },
  "3:2": { width: 21, height: 14 },
  "16:9": { width: 25, height: 14 },
  "21:9": { width: 28, height: 12 },
};

interface AspectRatioShapeProps {
  ratio: AspectRatio;
  selected?: boolean;
  /** "compact" scales the icon to 0.75× for inline badges and dropdown rows. */
  size?: "default" | "compact";
  className?: string;
}

export function AspectRatioShape({
  ratio,
  selected = false,
  size = "default",
  className,
}: AspectRatioShapeProps) {
  const isCompact = size === "compact";
  const stageClass = isCompact ? "h-[21px] w-[26px]" : "h-[28px] w-[34px]";

  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center",
        stageClass,
        className
      )}
    >
      <span
        className={cn(
          "inline-flex items-center justify-center transition-transform duration-150",
          isCompact && "scale-75"
        )}
      >
        {ratio === "Auto" ? (
          <svg
            width="18"
            height="18"
            viewBox="0 0 18 18"
            fill="none"
            className={cn(
              "transition-all duration-150 group-hover:scale-105",
              selected
                ? "text-sky-400 drop-shadow-[0_0_8px_rgba(56,189,248,0.45)]"
                : "text-slate-400/80 group-hover:text-slate-200"
            )}
          >
            <path
              d="M2 6V3.5C2 2.67 2.67 2 3.5 2H6M12 2H14.5C15.33 2 16 2.67 16 3.5V6M16 12V14.5C16 15.33 15.33 16 14.5 16H12M6 16H3.5C2.67 16 2 15.33 2 14.5V12"
              stroke="currentColor"
              strokeWidth={selected ? 1.8 : 1.6}
              strokeLinecap="round"
              strokeDasharray="2 2"
            />
          </svg>
        ) : (
          <span
            style={{
              width: FRAME_DIMS[ratio].width,
              height: FRAME_DIMS[ratio].height,
            }}
            className={cn(
              "block rounded-[2.5px] transition-all duration-150 group-hover:scale-105",
              selected
                ? "border-[1.75px] border-sky-400 bg-sky-400/20 shadow-[0_0_12px_rgba(56,189,248,0.35)]"
                : "border-[1.5px] border-slate-400/70 bg-slate-400/10 group-hover:border-slate-200 group-hover:bg-slate-200/15"
            )}
          />
        )}
      </span>
    </span>
  );
}

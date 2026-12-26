import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors duration-150 focus:outline-none focus:ring-1 focus:ring-ring",
  {
    variants: {
      variant: {
        default:
          "border-blue-400/30 bg-blue-500/15 text-blue-200",
        secondary:
          "border-[rgba(148,179,224,0.16)] bg-[#111a2e] text-[#cbd5e1]",
        destructive:
          "border-rose-500/35 bg-rose-500/15 text-rose-200",
        outline:
          "border-[rgba(148,179,224,0.18)] text-[#94a3b8]",
        emerald:
          "border-emerald-400/30 bg-emerald-500/12 text-[#34d399]",
        sky:
          "border-sky-400/30 bg-sky-500/15 text-sky-200",
        violet:
          "border-indigo-400/30 bg-indigo-500/15 text-indigo-200",
        sapphire:
          "border-[rgba(147,197,253,0.45)] bg-blue-500/20 text-blue-100",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };

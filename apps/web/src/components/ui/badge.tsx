import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export type BadgeTone =
  | "neutral"
  | "teal"
  | "crimson"
  | "indigo"
  | "amber"
  | "violet"
  | "ink";

const toneClasses: Record<BadgeTone, string> = {
  neutral: "bg-paper-muted text-ink-muted border-line",
  teal: "bg-teal-soft text-teal-archive border-teal-archive/20",
  crimson: "bg-crimson-soft text-crimson border-crimson/20",
  indigo: "bg-indigo-soft text-indigo-archive border-indigo-archive/20",
  amber: "bg-amber-soft text-amber-archive border-amber-archive/25",
  violet: "bg-violet-soft text-violet-archive border-violet-archive/20",
  ink: "bg-ink text-paper border-ink",
};

export function Badge({
  className,
  tone = "neutral",
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium leading-tight whitespace-nowrap",
        toneClasses[tone],
        className,
      )}
      {...props}
    />
  );
}

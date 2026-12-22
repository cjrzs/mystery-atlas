import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export type BadgeTone =
  | "neutral"
  | "teal"
  | "green"
  | "crimson"
  | "indigo"
  | "amber"
  | "violet"
  | "ink";

/* Apple 风格标签：胶囊外形、无描边、系统色浅底 + 同色文字 */
const toneClasses: Record<BadgeTone, string> = {
  neutral: "bg-ink/[0.06] text-ink-muted",
  teal: "bg-teal-soft text-teal-archive",
  green: "bg-green-soft text-green-archive",
  crimson: "bg-crimson-soft text-crimson",
  indigo: "bg-indigo-soft text-indigo-archive",
  amber: "bg-amber-soft text-amber-archive",
  violet: "bg-violet-soft text-violet-archive",
  ink: "bg-ink text-paper",
};

export function Badge({
  className,
  tone = "neutral",
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-transparent px-2 py-0.5 text-[11px] font-medium leading-tight whitespace-nowrap",
        toneClasses[tone],
        className,
      )}
      {...props}
    />
  );
}

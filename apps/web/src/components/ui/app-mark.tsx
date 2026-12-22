import { BookOpenText } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * 品牌应用图标：参考 Apple 应用图标的连续圆角、纵向渐变与顶部高光。
 */
export function AppMark({
  size = 32,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden text-white",
        "bg-[linear-gradient(160deg,#5e9bff_0%,#2f6bff_45%,#5b3df5_100%)]",
        "shadow-[inset_0_0.5px_0_rgb(255_255_255/0.45),0_1px_2px_rgb(0_0_0/0.12),0_4px_12px_rgb(47_107_255/0.28)]",
        className,
      )}
      style={{ width: size, height: size, borderRadius: size * 0.2375 }}
    >
      <span className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent" />
      <BookOpenText size={Math.round(size * 0.52)} strokeWidth={2.1} className="relative" />
    </span>
  );
}

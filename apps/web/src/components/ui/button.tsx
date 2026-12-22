"use client";

import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "ink";
export type ButtonSize = "xs" | "sm" | "md" | "lg" | "icon";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

/*
 * Apple 风格按钮：胶囊外形、无边框填充、按下时轻微缩放回弹。
 * primary  —— 系统蓝实心
 * secondary—— 灰色半透明填充（类似 iOS tinted gray）
 * ghost    —— 透明底，悬停出现浅灰填充
 * danger   —— 浅红填充，悬停转为实心红
 * ink      —— 深色实心（深色模式下自动反转）
 */
const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-teal-archive text-white shadow-[inset_0_0.5px_0_rgb(255_255_255/0.25),0_1px_2px_rgb(0_0_0/0.12)] hover:bg-teal-deep",
  secondary:
    "bg-ink/[0.06] text-ink hover:bg-ink/[0.1]",
  ghost:
    "bg-transparent text-ink-muted hover:bg-ink/[0.06] hover:text-ink",
  danger:
    "bg-crimson/10 text-crimson hover:bg-crimson hover:text-white",
  ink:
    "bg-ink text-paper hover:bg-ink/85",
};

const sizeClasses: Record<ButtonSize, string> = {
  xs: "h-7 px-3 text-xs gap-1.5 rounded-full",
  sm: "h-8 px-3.5 text-[13px] gap-1.5 rounded-full",
  md: "h-9 px-4 text-sm gap-2 rounded-full",
  lg: "h-11 px-5 text-[15px] gap-2 rounded-full",
  icon: "h-8 w-8 p-0 rounded-full",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = "secondary", size = "md", type = "button", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex items-center justify-center font-medium tracking-[-0.005em] select-none cursor-pointer",
        "transition-[background-color,color,box-shadow,transform,opacity] duration-200 ease-apple active:scale-[0.96]",
        "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-archive/30",
        "disabled:opacity-40 disabled:pointer-events-none",
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...props}
    />
  );
});

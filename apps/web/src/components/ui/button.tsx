"use client";

import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "ink";
export type ButtonSize = "xs" | "sm" | "md" | "lg" | "icon";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-teal-archive text-white border border-teal-archive shadow-xs hover:bg-teal-deep active:translate-y-px",
  secondary:
    "bg-surface text-ink border border-line hover:bg-paper-muted hover:border-line-strong active:translate-y-px",
  ghost:
    "bg-transparent text-ink-muted border border-transparent hover:bg-paper-muted hover:text-ink",
  danger:
    "bg-crimson-soft text-crimson border border-crimson/25 hover:bg-crimson hover:text-white active:translate-y-px",
  ink:
    "bg-ink text-paper border border-ink hover:bg-ink/90 active:translate-y-px",
};

const sizeClasses: Record<ButtonSize, string> = {
  xs: "h-7 px-2.5 text-xs gap-1.5 rounded-md",
  sm: "h-8 px-3 text-xs gap-1.5 rounded-md",
  md: "h-9 px-3.5 text-sm gap-2 rounded-lg",
  lg: "h-10 px-4.5 text-sm gap-2 rounded-lg",
  icon: "h-8 w-8 p-0 rounded-md",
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
        "inline-flex items-center justify-center font-medium transition-all duration-150 select-none cursor-pointer",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-archive/40 focus-visible:ring-offset-1 focus-visible:ring-offset-paper",
        "disabled:opacity-50 disabled:pointer-events-none",
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...props}
    />
  );
});

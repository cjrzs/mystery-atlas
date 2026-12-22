"use client";

import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";

type DialogProps = {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: ReactNode;
  className?: string;
  hideHeader?: boolean;
};

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  className,
  hideHeader = false,
}: DialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4 backdrop-blur-[6px] animate-overlay-in"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={cn(
          "w-full max-w-md overflow-hidden rounded-2xl text-ink material-glass animate-dialog-in",
          className,
        )}
      >
        {!hideHeader && (
          <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-1">
            <div className="min-w-0">
              {title && (
                <h2 className="font-display text-[17px] font-semibold text-ink">
                  {title}
                </h2>
              )}
              {description && (
                <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
                  {description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭窗口"
              className="-mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink/[0.06] text-ink-muted transition-colors hover:bg-ink/[0.1] hover:text-ink cursor-pointer"
            >
              <X size={14} strokeWidth={2.5} />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

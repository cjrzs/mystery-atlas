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
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={cn(
          "w-full max-w-md rounded-xl border border-line-strong bg-surface text-ink shadow-xl overflow-hidden",
          className,
        )}
      >
        {!hideHeader && (
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4 bg-paper/60">
            <div className="min-w-0">
              {title && (
                <h2 className="font-serif text-base font-bold text-ink">
                  {title}
                </h2>
              )}
              {description && (
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                  {description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭窗口"
              className="rounded-md p-1 text-ink-muted hover:bg-paper-muted hover:text-ink cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

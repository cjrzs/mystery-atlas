"use client";

import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { cn } from "@/lib/cn";

type ToastTone = "info" | "success" | "error";

type ToastItem = {
  id: number;
  message: string;
  tone: ToastTone;
};

type ToastContextValue = {
  push: (message: string, tone?: ToastTone) => void;
};

const ToastContext = createContext<ToastContextValue>({
  push: () => undefined,
});

let nextToastId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const push = useCallback(
    (message: string, tone: ToastTone = "info") => {
      const id = nextToastId++;
      setItems((current) => [...current.slice(-3), { id, message, tone }]);
      window.setTimeout(() => dismiss(id), 3200);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed right-4 bottom-4 z-50 flex flex-col items-end gap-2 max-w-sm w-[calc(100vw-2rem)]"
      >
        {items.map((item) => (
          <div
            key={item.id}
            className="pointer-events-auto flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-ink material-glass animate-toast-in"
          >
            <span
              className={cn(
                "flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                item.tone === "success" && "bg-green-archive text-white",
                item.tone === "error" && "bg-crimson text-white",
                item.tone === "info" && "bg-teal-archive text-white",
              )}
            >
              {item.tone === "success" && <CheckCircle2 size={15} strokeWidth={2.4} />}
              {item.tone === "error" && <AlertCircle size={15} strokeWidth={2.4} />}
              {item.tone === "info" && <Info size={15} strokeWidth={2.4} />}
            </span>
            <span className="flex-1 text-[13px] font-medium leading-snug">
              {item.message}
            </span>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              aria-label="关闭提示"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-ink/[0.06] hover:text-ink cursor-pointer"
            >
              <X size={13} strokeWidth={2.5} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

"use client";

import Link from "next/link";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Wallet, BookUp, ChevronDown, FolderLock, LogOut, UserRound, Wrench } from "lucide-react";
import { apiRequest, AUTH_REQUIRED_EVENT, type CurrentUser } from "@/lib/api";
import { cn } from "@/lib/cn";

type Credentials = { email: string; password: string };
type Registration = Credentials & { display_name: string };

type AuthContextValue = {
  user: CurrentUser | null;
  loading: boolean;
  login: (credentials: Credentials) => Promise<CurrentUser>;
  register: (registration: Registration) => Promise<CurrentUser>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = async () => {
    try {
      setUser(await apiRequest<CurrentUser>("/auth/me"));
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    apiRequest<CurrentUser>("/auth/me")
      .then((currentUser) => {
        if (active) setUser(currentUser);
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleUnauthorized = () => setUser(null);
    window.addEventListener(AUTH_REQUIRED_EVENT, handleUnauthorized);
    return () => window.removeEventListener(AUTH_REQUIRED_EVENT, handleUnauthorized);
  }, []);

  const login = async (credentials: Credentials) => {
    const nextUser = await apiRequest<CurrentUser>("/auth/login", {
      method: "POST",
      body: JSON.stringify(credentials),
    });
    setUser(nextUser);
    return nextUser;
  };

  const register = async (registration: Registration) => {
    const nextUser = await apiRequest<CurrentUser>("/auth/register", {
      method: "POST",
      body: JSON.stringify(registration),
    });
    setUser(nextUser);
    return nextUser;
  };

  const logout = async () => {
    await apiRequest<void>("/auth/logout", { method: "POST" });
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, refresh }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}

export function AccountButton({ compact = false }: { compact?: boolean }) {
  const { user, loading, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (loading) {
    return (
      <span
        className={cn(
          "inline-block skeleton-shimmer animate-shimmer rounded-full",
          compact ? "h-8 w-8" : "h-8 w-20",
        )}
      />
    );
  }

  if (!user) {
    return (
      <Link
        href="/login"
        className={cn(
          "inline-flex items-center justify-center gap-1.5 rounded-full bg-teal-archive font-medium text-white transition-[background-color,transform] duration-200 hover:bg-teal-deep active:scale-[0.96]",
          compact ? "h-8 shrink-0 whitespace-nowrap px-3 text-xs" : "h-8 px-3.5 text-[13px]",
        )}
      >
        <UserRound size={14} />
        <span>登录</span>
      </Link>
    );
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        title={user.email}
        aria-expanded={open}
        aria-haspopup="menu"
        className={cn(
          "inline-flex items-center gap-2 rounded-full transition-[background-color,transform] duration-200 hover:bg-ink/[0.06] active:scale-[0.97] cursor-pointer",
          compact ? "h-8 px-1" : "h-8 pl-1 pr-2.5",
        )}
      >
        <span className="flex h-6.5 w-6.5 items-center justify-center rounded-full bg-gradient-to-b from-[#5ac8fa] to-teal-archive text-xs font-semibold text-white shadow-[inset_0_0.5px_0_rgb(255_255_255/0.35)]">
          {user.display_name.slice(0, 1).toUpperCase()}
        </span>
        {!compact && (
          <>
            <span className="max-w-28 truncate text-[13px] font-medium text-ink">
              {user.display_name}
            </span>
            <ChevronDown
              size={13}
              className={cn(
                "text-ink-muted transition-transform",
                open && "rotate-180",
              )}
            />
          </>
        )}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-60 origin-top-right overflow-hidden rounded-2xl material-glass z-40 animate-dialog-in"
        >
          <div className="border-b border-line/70 px-4 py-3">
            <div className="truncate text-sm font-semibold text-ink">
              {user.display_name}
            </div>
            <div className="truncate text-xs text-ink-muted">{user.email}</div>
          </div>
          <div className="p-1.5 space-y-0.5">
            <Link href="/points" onClick={()=>setOpen(false)} className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium hover:bg-teal-archive hover:text-white">
              <Wallet size={14}/><span>点数与模型</span>
            </Link>
            <Link
              href="/?scope=private"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-teal-archive hover:text-white [&:hover_svg]:text-white"
            >
              <FolderLock size={14} className="text-amber-archive" />
              <span>我的私人档案</span>
            </Link>
            <Link
              href="/library/import"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-teal-archive hover:text-white [&:hover_svg]:text-white"
            >
              <BookUp size={14} className="text-teal-archive" />
              <span>上传书籍</span>
            </Link>
            <Link
              href="/maintenance"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-teal-archive hover:text-white [&:hover_svg]:text-white"
            >
              <Wrench size={14} className="text-indigo-archive" />
              <span>档案维护中心</span>
            </Link>
          </div>
          <div className="border-t border-line/70 p-1.5">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                void logout();
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-crimson transition-colors hover:bg-crimson/10 cursor-pointer"
            >
              <LogOut size={14} />
              <span>退出登录</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

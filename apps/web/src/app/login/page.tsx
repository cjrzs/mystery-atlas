"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, Suspense, useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  BookOpenText,
  LogIn,
  ShieldCheck,
  UserPlus,
} from "lucide-react";
import { AppHeader } from "@/components/app-header";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/empty-state";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";

type Mode = "login" | "register";

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-paper">
          <AppHeader />
          <main className="mx-auto max-w-md px-4 py-16">
            <Skeleton className="h-96 w-full rounded-2xl" />
          </main>
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading, login, register } = useAuth();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const nextPath = searchParams.get("next");
  const destination =
    nextPath?.startsWith("/") && !nextPath.startsWith("//") ? nextPath : "/";

  useEffect(() => {
    if (!loading && user) router.replace(destination);
  }, [destination, loading, router, user]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      if (mode === "login") {
        await login({ email, password });
      } else {
        await register({ email, password, display_name: displayName });
      }
      router.replace(destination);
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "无法连接服务器，请稍后重试",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-paper">
      <AppHeader />
      <main className="mx-auto flex max-w-md flex-col justify-center px-4 py-10 sm:py-16">
        <section
          aria-labelledby="auth-title"
          className="overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-sm"
        >
          <div className="h-1.5 w-full bg-teal-archive" />

          <div className="p-6 sm:p-7 space-y-6">
            <header className="flex items-start gap-3">
              <Link
                href="/"
                aria-label="返回公共档案"
                className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-paper text-ink-muted hover:border-line-strong hover:text-ink"
              >
                <ArrowLeft size={16} />
              </Link>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-soft text-teal-archive border border-teal-archive/20">
                <BookOpenText size={20} />
              </span>
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-subtle">
                  Mystery Atlas Account
                </p>
                <h1
                  id="auth-title"
                  className="mt-0.5 font-serif text-xl font-bold text-ink"
                >
                  {mode === "login" ? "登录谜案经纬" : "创建读者账户"}
                </h1>
              </div>
            </header>

            <div
              role="tablist"
              aria-label="账户操作"
              className="grid grid-cols-2 rounded-xl border border-line bg-paper-muted/75 p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === "login"}
                onClick={() => {
                  setMode("login");
                  setError("");
                }}
                className={cn(
                  "rounded-lg py-2 text-xs font-semibold transition-all cursor-pointer",
                  mode === "login"
                    ? "bg-surface text-ink shadow-xs"
                    : "text-ink-muted hover:text-ink",
                )}
              >
                登录
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "register"}
                onClick={() => {
                  setMode("register");
                  setError("");
                }}
                className={cn(
                  "rounded-lg py-2 text-xs font-semibold transition-all cursor-pointer",
                  mode === "register"
                    ? "bg-surface text-ink shadow-xs"
                    : "text-ink-muted hover:text-ink",
                )}
              >
                注册
              </button>
            </div>

            <form className="space-y-4" onSubmit={submit}>
              {mode === "register" && (
                <label className="block space-y-1.5 text-xs">
                  <span className="font-semibold text-ink">显示名称</span>
                  <input
                    autoComplete="name"
                    required
                    maxLength={120}
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                    placeholder="用于站内署名与档案维护展示"
                    className="h-10 w-full rounded-xl border border-line bg-paper/60 px-3.5 text-sm text-ink placeholder:text-ink-subtle focus:border-teal-archive focus:bg-surface focus:outline-none"
                  />
                </label>
              )}

              <label className="block space-y-1.5 text-xs">
                <span className="font-semibold text-ink">邮箱地址</span>
                <input
                  autoComplete="email"
                  required
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="reader@example.com"
                  className="h-10 w-full rounded-xl border border-line bg-paper/60 px-3.5 text-sm text-ink placeholder:text-ink-subtle focus:border-teal-archive focus:bg-surface focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5 text-xs">
                <span className="font-semibold text-ink">密码</span>
                <input
                  autoComplete={
                    mode === "login" ? "current-password" : "new-password"
                  }
                  required
                  minLength={8}
                  maxLength={128}
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="至少 8 位字符"
                  className="h-10 w-full rounded-xl border border-line bg-paper/60 px-3.5 text-sm text-ink placeholder:text-ink-subtle focus:border-teal-archive focus:bg-surface focus:outline-none"
                />
              </label>

              {error && (
                <p
                  role="alert"
                  className="flex items-center gap-2 rounded-xl border border-crimson/30 bg-crimson-soft px-3.5 py-2.5 text-xs text-crimson"
                >
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{error}</span>
                </p>
              )}

              <Button
                type="submit"
                variant="primary"
                size="lg"
                disabled={submitting}
                className="w-full"
              >
                {mode === "login" ? <LogIn size={15} /> : <UserPlus size={15} />}
                <span>
                  {submitting
                    ? "正在提交…"
                    : mode === "login"
                      ? "登录档案库"
                      : "创建读者账户"}
                </span>
              </Button>
            </form>

            <div className="flex items-center gap-2 border-t border-line pt-4 text-[11px] text-ink-subtle">
              <ShieldCheck size={14} className="shrink-0 text-teal-archive" />
              <span>
                登录后可跨设备同步阅读进度、私密上传书籍并参与公共档案维护。
              </span>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

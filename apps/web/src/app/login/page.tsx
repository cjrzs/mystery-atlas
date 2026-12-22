"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, Suspense, useEffect, useState } from "react";
import {
  AlertCircle,
  LogIn,
  ShieldCheck,
  UserPlus,
} from "lucide-react";
import { AppHeader } from "@/components/app-header";
import { AppMark } from "@/components/ui/app-mark";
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
      <main className="relative mx-auto flex max-w-[440px] flex-col justify-center px-4 py-12 sm:py-20">
        <div
          aria-hidden="true"
          className="hero-aurora pointer-events-none absolute inset-x-[-40%] top-0 h-[360px] opacity-80 blur-3xl"
        />
        <section
          aria-labelledby="auth-title"
          className="relative overflow-hidden rounded-[28px] apple-card animate-rise"
        >
          <div className="p-7 sm:p-9 space-y-7">
            <header className="flex flex-col items-center text-center">
              <AppMark size={64} />
              <h1
                id="auth-title"
                className="mt-5 font-display text-[28px] font-semibold tracking-tight text-ink"
              >
                {mode === "login" ? "登录谜案经纬" : "创建读者账户"}
              </h1>
              <p className="mt-1.5 text-[15px] text-ink-muted">
                {mode === "login" ? "使用你的谜案经纬账户继续追查。" : "一个账户，同步全部阅读与推理。"}
              </p>
            </header>

            <div
              role="tablist"
              aria-label="账户操作"
              className="grid grid-cols-2 rounded-[11px] bg-ink/[0.06] p-[3px]"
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
                  "rounded-[8px] py-1.5 text-[13px] font-medium transition-[background-color,color,box-shadow] duration-200 cursor-pointer",
                  mode === "login"
                    ? "bg-surface text-ink shadow-[0_0_0_0.5px_rgb(0_0_0/0.04),0_3px_8px_rgb(0_0_0/0.12),0_3px_1px_rgb(0_0_0/0.04)] dark:bg-paper-muted"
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
                  "rounded-[8px] py-1.5 text-[13px] font-medium transition-[background-color,color,box-shadow] duration-200 cursor-pointer",
                  mode === "register"
                    ? "bg-surface text-ink shadow-[0_0_0_0.5px_rgb(0_0_0/0.04),0_3px_8px_rgb(0_0_0/0.12),0_3px_1px_rgb(0_0_0/0.04)] dark:bg-paper-muted"
                    : "text-ink-muted hover:text-ink",
                )}
              >
                注册
              </button>
            </div>

            <form className="space-y-4" onSubmit={submit}>
              {mode === "register" && (
                <label className="block space-y-1.5 text-[13px]">
                  <span className="pl-1 font-medium text-ink-muted">显示名称</span>
                  <input
                    autoComplete="name"
                    required
                    maxLength={120}
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                    placeholder="用于站内署名与档案维护展示"
                    className="h-12 w-full rounded-xl px-4 text-[15px] apple-field"
                  />
                </label>
              )}

              <label className="block space-y-1.5 text-[13px]">
                <span className="pl-1 font-medium text-ink-muted">邮箱地址</span>
                <input
                  autoComplete="email"
                  required
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="reader@example.com"
                  className="h-12 w-full rounded-xl px-4 text-[15px] apple-field"
                />
              </label>

              <label className="block space-y-1.5 text-[13px]">
                <span className="pl-1 font-medium text-ink-muted">密码</span>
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
                  className="h-12 w-full rounded-xl px-4 text-[15px] apple-field"
                />
              </label>

              {error && (
                <p
                  role="alert"
                  className="flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs text-crimson bg-crimson-soft"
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

            <div className="flex items-center justify-center gap-2 text-center text-[12px] leading-relaxed text-ink-subtle">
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

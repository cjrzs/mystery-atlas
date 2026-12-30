"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle, KeyRound, RefreshCw } from "lucide-react";
import { AppHeader } from "@/components/app-header";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import {
  type Order,
  BookQuote,
  fmt,
  total,
  useBalance,
} from "@/components/point-balance";
import { apiRequest } from "@/lib/api";
import { cn } from "@/lib/cn";

const card = "apple-card rounded-2xl p-5 sm:p-6 space-y-4 min-w-0";
const field =
  "block mt-1.5 w-full rounded-xl border border-line bg-ink/[.025] px-3 py-2.5 text-sm";
const muted = "text-xs text-ink-muted leading-relaxed";
const line =
  "flex items-center justify-between gap-3 border-b border-line/70 py-3 last:border-0";
const title = "font-semibold text-lg";
const money = (c: number) => "¥" + (c / 100).toFixed(2);
const state: Record<string, string> = {
  pending: "待核款",
  issued: "已发码",
  redeemed: "已兑换",
  void: "已作废",
};
type AdminInfo = {
  users: { email: string; free: number; paid: number; verified: boolean }[];
  orders: (Order & { email: string })[];
  revenue: number;
  cost: number;
  missing: number;
  monthly: number;
};
type ActionResult = { code?: string; points?: number };
export default function PointsPage() {
  const { user, loading } = useAuth();
  const { balance: b, error, reload } = useBalance(user?.id);
  const [tab, change] = useState(0);
  const [modal, show] = useState(false);
  const [pack, select] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, msg] = useState("");
  const [issued, setIssued] = useState("");
  const [admin, update] = useState<AdminInfo | null>(null);
  const [search, query] = useState("");
  const [offset, page] = useState(0);
  const [filter, filterBy] = useState("");
  const lock = useRef(false);
  const toast = useToast();
  const isAdmin = user?.role === "admin";
  const loadAdmin = useCallback(async () => {
    if (!isAdmin || tab !== 2) return;
    try {
      update(
        await apiRequest<AdminInfo>(
          "/points/admin?search=" +
            encodeURIComponent(filter) +
            "&offset=" +
            offset,
        ),
      );
    } catch (e) {
      msg(e instanceof Error ? e.message : "管理数据加载失败");
    }
  }, [tab, isAdmin, filter, offset]);
  useEffect(() => {
    const timer = setTimeout(loadAdmin, 0);
    return () => clearTimeout(timer);
  }, [loadAdmin]);
  async function act(
    path: string,
    body: object,
    success: string,
    method = "POST",
  ) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    msg("");
    try {
      const data = await apiRequest<ActionResult>("/points/" + path, {
        method,
        body: JSON.stringify(body),
      });
      if (data.code) setIssued(data.code);
      if (path === "redeem") show(false);
      toast.push(
        data.points ? "已到账 " + fmt(data.points) + " 点" : success,
        "success",
      );
      await Promise.all([reload(), loadAdmin()]);
    } catch (e) {
      msg(e instanceof Error ? e.message : "操作失败，请重试");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const alert = message && (
    <p
      role="alert"
      className="rounded-xl bg-crimson-soft text-crimson p-3 text-sm"
    >
      {message}
    </p>
  );
  const purchase = () => {
    msg("");
    show(true);
  };
  const tabs = isAdmin
    ? ["我的点数", "模型设置", "发码管理"]
    : ["我的点数", "模型设置"];
  const pending = b?.orders.find((o) => o.state === "pending");
  return (
    <div className="min-h-screen bg-paper text-ink text-sm">
      <AppHeader />
      <main className="mx-auto max-w-[1060px] px-4 sm:px-6 py-9 space-y-6">
        <header className="flex gap-4 flex-wrap items-end justify-between">
          <div>
            <p className="font-semibold text-teal-archive">个人中心</p>
            <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight mt-1">
              点数与模型
            </h1>
          </div>
          {user && (
            <div className="flex bg-ink/[.055] rounded-2xl p-1 gap-1">
              {tabs.map((name, i) => (
                <button
                  key={name}
                  disabled={busy}
                  onClick={() => {
                    change(i);
                    msg("");
                  }}
                  aria-pressed={tab === i}
                  className={cn(
                    "px-3.5 py-2 rounded-xl transition cursor-pointer",
                    tab === i
                      ? "bg-surface shadow-sm font-semibold"
                      : "text-ink-muted hover:text-ink",
                  )}
                >
                  {name}
                </button>
              ))}
            </div>
          )}
        </header>
        {!loading && !user ? (
          <Link href="/login?next=/points" className="text-teal-archive">
            登录后查看个人点数 ›
          </Link>
        ) : !b ? (
          <div className={card}>
            {error || "正在读取点数…"}
            {error && <Button onClick={reload}>重试</Button>}
          </div>
        ) : (
          <>
            {!modal && alert}
            {!b.verified && (
              <form
                className={card}
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(
                    "verify",
                    { code: new FormData(e.currentTarget).get("otp") },
                    "验证通过，已领取本月点数",
                  );
                }}
              >
                <h2 className={title}>验证邮箱，领取 {fmt(b.monthly)} 点</h2>
                <p>验证码将发到 {user?.email}，10 分钟内有效。</p>
                <div className="flex gap-2 flex-wrap items-center">
                  <Button
                    disabled={busy}
                    onClick={() => act("verification", {}, "验证码已发送")}
                  >
                    发送验证码
                  </Button>
                  <input
                    required
                    pattern="[0-9]{6}"
                    name="otp"
                    placeholder="6 位验证码"
                    className="rounded-xl bg-paper p-2 w-32"
                    inputMode="numeric"
                  />
                  <Button type="submit" disabled={busy} variant="primary">
                    验证并领取
                  </Button>
                </div>
              </form>
            )}
            {tab === 0 && (
              <div className="grid gap-5 md:grid-cols-[1.13fr_1fr] items-start">
                <div className="min-w-0 space-y-5">
                  <div className="relative overflow-hidden rounded-2xl p-6 text-white shadow-sm bg-linear-to-br from-[#0b438d] via-[#006dea] to-[#5673f5]">
                    <div
                      className="absolute inset-0 pointer-events-none opacity-50"
                      style={{
                        background:
                          "repeating-radial-gradient(ellipse 150px 130px at 97% 10%,transparent 0 15px,#ffffff30 16px,transparent 17px 22px)",
                        maskImage:
                          "linear-gradient(80deg,transparent 35%,black)",
                      }}
                    />
                    <div className="relative">
                      <div className="flex items-center gap-1">
                        当前可用点数
                        <button
                          aria-label="刷新余额"
                          onClick={reload}
                          className="p-1 cursor-pointer"
                        >
                          <RefreshCw size={13} />
                        </button>
                      </div>
                      <div className="flex items-center justify-between flex-wrap mb-4 gap-2">
                        <strong className="text-[45px] tracking-tight tabular-nums">
                          {fmt(total(b))}
                        </strong>
                        <button
                          className="rounded-full bg-white text-[#0062c4] font-semibold px-4 py-2.5 cursor-pointer hover:opacity-90"
                          onClick={purchase}
                        >
                          购买 / 兑换
                        </button>
                      </div>
                      <div className="grid grid-cols-3 border-t border-white/30 pt-4 gap-1">
                        {[
                          ["本月免费剩余", b.free],
                          ["购买剩余", b.paid],
                          ["分析中已冻结", b.held],
                        ].map(([key, value]) => (
                          <div key={key}>
                            <div className="text-white/85 text-xs">{key}</div>
                            <b className="text-xl">{fmt(Number(value))}</b>
                          </div>
                        ))}
                      </div>
                      <p className="mt-4 text-xs leading-relaxed text-white/90">
                        每月 1 日（北京时间）发放 {fmt(b.monthly)}{" "}
                        点。免费点当月有效，优先使用。购买点长期有效。
                      </p>
                    </div>
                  </div>
                  <div className={card}>
                    <div className="flex justify-between">
                      <h2 className={title}>当前模型</h2>
                      <button
                        className="text-teal-archive cursor-pointer"
                        onClick={() => change(1)}
                      >
                        管理设置 ›
                      </button>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="bg-teal-soft p-3 text-teal-archive rounded-xl">
                        <KeyRound size={19} />
                      </span>
                      <div>
                        <b>
                          DeepSeek{" "}
                          {b.personal && b.model === "deepseek-v4-pro"
                            ? "V4 Pro"
                            : "Flash"}
                        </b>
                        <p className={muted}>
                          {b.personal
                            ? "个人密钥 · ••••" + b.suffix + " · 平台扣 0 点"
                            : "平台模型 · 按实际用量扣点"}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className={card}>
                    <h2 className={title}>点数明细</h2>
                    <div className="max-h-96 overflow-auto">
                      {!b.entries.length && (
                        <p className={muted}>暂无点数记录</p>
                      )}
                      {b.entries.map((e) => (
                        <div className={line} key={e.id}>
                          <div className="min-w-0">
                            <div className="truncate font-medium">
                              {e.label}
                            </div>
                            <div className={muted}>
                              {new Date(e.created).toLocaleString("zh-CN")}{" "}
                              {e.personal ? "· 个人密钥" : ""}{" "}
                              {e.state === "released"
                                ? "· 已解冻"
                                : e.state === "done" && e.ceiling > 0
                                  ? "· 退回 " + fmt(e.ceiling + e.delta) + " 点"
                                  : ""}
                            </div>
                          </div>
                          <b
                            className={cn(
                              "shrink-0",
                              e.delta > 0
                                ? "text-green-archive"
                                : e.state === "held"
                                  ? "text-amber-archive"
                                  : "",
                            )}
                          >
                            {e.state === "held"
                              ? "冻结 " + fmt(e.ceiling)
                              : (e.delta > 0 ? "+" : "") + fmt(e.delta)}
                          </b>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="min-w-0 space-y-5">
                  <div className={card}>
                    <BookQuote preview balance={b} />
                  </div>
                  <div className={card}>
                    <h2 className={title}>本书助手</h2>
                    <p className="leading-relaxed text-ink-muted">
                      {b.personal
                        ? "个人密钥模式下不扣平台点数，模型费用由服务商收取。"
                        : "普通提问通常消耗 2–3 点，每轮最多扣 5 点。真相复盘每轮最多扣 50 点。阅读已有内容免费。"}
                    </p>
                    <Link className="text-teal-archive" href="/">
                      去档案库选书 ›
                    </Link>
                  </div>
                </div>
              </div>
            )}
            {tab === 1 && (
              <div className="grid md:grid-cols-2 gap-5 items-start">
                <form
                  className={card}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const data = new FormData(e.currentTarget);
                    e.currentTarget.reset();
                    void act(
                      "model",
                      { model: data.get("model"), key: data.get("key") },
                      "验证通过，已启用个人密钥",
                      "PUT",
                    );
                  }}
                >
                  <h2 className={title}>选择模型来源</h2>
                  <div className={line}>
                    <div>
                      <b>使用平台模型</b>
                      <p className={muted}>DeepSeek Flash · 使用点数</p>
                    </div>
                    <Button
                      disabled={!b.personal || busy}
                      onClick={() =>
                        act("model/platform", {}, "已启用平台点数")
                      }
                    >
                      {b.personal ? "切换到平台" : "正在使用"}
                    </Button>
                  </div>
                  <div className={line}>
                    <div>
                      <b>使用个人 API Key</b>
                      <p className={muted}>
                        {b.suffix ? "已保存 · ••••" + b.suffix : "尚未配置"}
                      </p>
                    </div>
                    {b.suffix && (
                      <Button
                        disabled={busy || b.personal}
                        onClick={() =>
                          act("model/personal", {}, "已启用个人密钥")
                        }
                      >
                        {b.personal ? "正在使用" : "启用"}
                      </Button>
                    )}
                  </div>
                  <label className="block">
                    服务商
                    <select className={field}>
                      <option>DeepSeek 官方</option>
                    </select>
                  </label>
                  <label className="block">
                    阅读与复核模型
                    <select
                      name="model"
                      key={b.model}
                      defaultValue={b.model}
                      className={field}
                    >
                      <option value="deepseek-flash">DeepSeek Flash</option>
                      <option value="deepseek-v4-pro">DeepSeek V4 Pro</option>
                    </select>
                  </label>
                  <label className="block">
                    API Key
                    <input
                      name="key"
                      className={field}
                      autoComplete="off"
                      type="password"
                      required
                      minLength={16}
                      maxLength={512}
                      placeholder={
                        b.suffix ? "输入新密钥以替换" : "填写个人 API Key"
                      }
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="submit"
                      variant="primary"
                      disabled={busy || !b.verified}
                    >
                      {busy ? "正在处理…" : "验证并启用"}
                    </Button>
                    {b.suffix && (
                      <Button
                        variant="danger"
                        disabled={busy}
                        onClick={() => {
                          if (
                            confirm(
                              "移除个人密钥后，新任务会使用平台点数。确认移除？",
                            )
                          )
                            void act("model/remove", {}, "已移除密钥");
                        }}
                      >
                        移除密钥
                      </Button>
                    )}
                  </div>
                </form>
                <div className={card}>
                  <h2 className={title}>费用由谁承担？</h2>
                  <p className="bg-teal-soft rounded-xl text-teal-deep p-4 leading-relaxed">
                    个人密钥模式下平台扣 0 点，模型费用由 DeepSeek
                    从你的账户收取。密钥失效或余额不足会暂停调用。
                  </p>
                  <p className="leading-relaxed">
                    验证后，书籍信息、正文和问题会按任务需要发送给所选模型服务商。密钥加密保存，仅展示末四位。请使用有权处理的内容。
                  </p>
                  <p className={muted}>
                    已启动的任务不会自动切换付款方式。停用或替换密钥后，原密钥任务会在下次请求前暂停。
                  </p>
                  <Button onClick={() => change(0)}>查看余额与样书</Button>
                </div>
              </div>
            )}
            {tab === 2 && isAdmin && (
              <div className="space-y-5">
                <div className={card}>
                  <div className="flex flex-wrap justify-between gap-2">
                    <h2 className={title}>收款后发码</h2>
                    <Button onClick={loadAdmin}>刷新</Button>
                  </div>
                  <p className={muted}>
                    请核对收款金额及订单号。兑换码仅限下单账号使用，补发将使旧码失效。
                  </p>
                  <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      page(0);
                      filterBy(search);
                    }}
                  >
                    <input
                      className={field}
                      placeholder="按邮箱查找订单或用户"
                      value={search}
                      onChange={(e) => query(e.target.value)}
                    />
                    <Button type="submit">查找</Button>
                  </form>
                  {issued && (
                    <div className="bg-teal-soft p-4 rounded-xl break-all">
                      <p>请立即复制，此兑换码仅展示一次。</p>
                      <code className="block py-2 select-all">{issued}</code>
                      <Button onClick={() => setIssued("")}>已记录</Button>
                    </div>
                  )}
                  {admin?.orders.map((o) => (
                    <div className={cn(line, "flex-wrap")} key={o.id}>
                      <div className="break-all">
                        <b>
                          {o.email} · {money(o.cents)} · {fmt(o.points)} 点
                        </b>
                        <p className={muted}>
                          {o.id} · {state[o.state]}{" "}
                          {o.suffix ? " · 尾号 " + o.suffix : ""}
                        </p>
                      </div>
                      {["pending", "issued"].includes(o.state) && (
                        <div className="flex gap-2">
                          <Button
                            disabled={busy || !!issued}
                            variant="primary"
                            onClick={() => {
                              if (
                                confirm(
                                  o.state === "pending"
                                    ? "确认已收到 " +
                                        money(o.cents) +
                                        "，为 " +
                                        o.email +
                                        " 发码？"
                                    : "确认作废旧码并补发新码？",
                                )
                              )
                                void act(
                                  "admin/orders/" +
                                    o.id +
                                    (o.state === "pending"
                                      ? "/issue"
                                      : "/replace"),
                                  {},
                                  "已发码",
                                );
                            }}
                          >
                            {o.state === "pending" ? "已核款，发码" : "补发"}
                          </Button>
                          <Button
                            disabled={busy}
                            variant="danger"
                            onClick={() => {
                              if (
                                confirm(
                                  "确认将此订单作废？线下款项需人工核对。",
                                )
                              )
                                void act(
                                  "admin/orders/" + o.id + "/void",
                                  {},
                                  "已作废",
                                );
                            }}
                          >
                            作废
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                  {admin && !admin.orders.length && (
                    <p className={muted}>暂无订单</p>
                  )}
                </div>
                {admin && (
                  <>
                    <div className={card}>
                      <h2 className={title}>平台累计收支</h2>
                      <div className="grid gap-3 sm:grid-cols-3">
                        {[
                          ["已核款", admin.revenue],
                          ["已知模型成本", admin.cost],
                          ["估算模型毛利", admin.revenue - admin.cost],
                        ].map(([label, n]) => (
                          <div
                            key={label}
                            className="bg-ink/[.04] rounded-xl p-4"
                          >
                            <p className={muted}>{label}</p>
                            <b className="text-lg">¥{Number(n).toFixed(3)}</b>
                          </div>
                        ))}
                      </div>
                      <p className={muted}>
                        已核款含已发码未兑换订单。模型毛利尚未扣除未使用点数对应的未来成本、服务器和检索费用。缺少用量的请求共{" "}
                        {admin.missing} 次。
                      </p>
                      <form
                        className="flex flex-wrap items-end gap-3"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void act(
                            "admin/gift",
                            {
                              monthly: Number(
                                new FormData(e.currentTarget).get("gift"),
                              ),
                            },
                            "已更新，下次发放时生效",
                            "PUT",
                          );
                        }}
                      >
                        <label>
                          每人每月免费点数
                          <input
                            key={admin.monthly}
                            type="number"
                            name="gift"
                            min="0"
                            max="100000"
                            required
                            className={field}
                            defaultValue={admin.monthly}
                          />
                        </label>
                        <Button disabled={busy} type="submit">
                          保存额度
                        </Button>
                      </form>
                    </div>
                    <div className={card}>
                      <h2 className={title}>用户余额</h2>
                      {admin.users.map((u) => (
                        <div key={u.email} className={cn(line, "flex-wrap")}>
                          <span className="break-all">{u.email}</span>
                          <span>
                            {u.verified
                              ? "免费 " + fmt(u.free) + " · 购买 " + fmt(u.paid)
                              : "待验证"}
                          </span>
                        </div>
                      ))}
                      <div className="flex gap-2">
                        <Button
                          disabled={!offset}
                          onClick={() => page(offset - 50)}
                        >
                          上一页
                        </Button>
                        <Button
                          disabled={
                            Math.max(admin.users.length, admin.orders.length) <
                            50
                          }
                          onClick={() => page(offset + 50)}
                        >
                          下一页
                        </Button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
            <Dialog
              open={modal}
              title="购买与兑换"
              onClose={() => {
                if (!busy) show(false);
              }}
            >
              <div className="p-5 space-y-4 max-h-[75dvh] overflow-y-auto">
                <p className={muted}>
                  选择套餐并提交订单。核款后由管理员提供兑换码，到账点数长期有效。
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {b.packs.map((p, i) => (
                    <button
                      key={p.cents}
                      type="button"
                      className={cn(
                        "rounded-xl py-4 border cursor-pointer",
                        pack === i
                          ? "border-teal-archive bg-teal-soft text-teal-deep"
                          : "border-line",
                      )}
                      onClick={() => select(i)}
                    >
                      <b className="block text-base">{money(p.cents)}</b>
                      {fmt(p.points)} 点
                    </button>
                  ))}
                </div>
                <Button
                  className="w-full"
                  disabled={busy || !!pending || !b.verified}
                  variant="primary"
                  onClick={() =>
                    act(
                      "orders",
                      { cents: b.packs[pack].cents },
                      "请联系管理员完成线下付款",
                    )
                  }
                >
                  {pending ? "已有待核款订单" : "提交购买意向"}
                </Button>
                <p className="whitespace-pre-line break-words">
                  {b.instructions ||
                    "请联系管理员核对订单号和付款方式。本页不会发起自动扣款。"}
                </p>
                {b.orders.slice(0, 5).map((o) => (
                  <div className="text-xs" key={o.id}>
                    {state[o.state]} · {money(o.cents)} · {fmt(o.points)} 点
                    <div className="select-all break-all text-ink-muted">
                      {o.id}
                    </div>
                  </div>
                ))}
                <form
                  className="border-t border-line pt-4 space-y-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act(
                      "redeem",
                      { code: new FormData(e.currentTarget).get("code") },
                      "兑换完成",
                    );
                  }}
                >
                  <label>
                    已有兑换码
                    <input
                      name="code"
                      className={field}
                      placeholder="输入兑换码"
                      autoComplete="off"
                      required
                      maxLength={80}
                    />
                  </label>
                  <Button
                    type="submit"
                    className="w-full"
                    disabled={busy || !b.verified}
                  >
                    <CheckCircle size={16} />
                    确认兑换
                  </Button>
                </form>
                {alert}
              </div>
            </Dialog>
          </>
        )}
      </main>
    </div>
  );
}

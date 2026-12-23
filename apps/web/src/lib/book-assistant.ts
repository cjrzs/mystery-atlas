import { API_BASE, ApiError, AUTH_REQUIRED_EVENT } from "./api";

export type TurnUsage = {
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  estimated_cny: number | null;
  estimated: boolean;
  elapsed_ms: number;
  calls: { stage: string; model: string; prompt_tokens: number; completion_tokens: number;
    measured: boolean; cost_units: number | null; tariff: string; elapsed_ms: number }[];
  retrieval: { mode: string; intent: string; input_limit: number; total_limit: number;
    selected?: number; bm25?: number; dense?: number; graph?: number; reranked?: number;
    cache_hit?: boolean; supplement?: boolean };
};

export type Citation = { chapter: number; block: number; text: string };
export type AnswerPart = {
  text: string;
  sources: Citation[];
  section?: string;
  basis?: string;
  report_used?: boolean;
  report_title?: string;
  complete_text?: boolean;
};
export type ReadingScope = {
  slug: string;
  edition_id: string;
  item_id: string | null;
  through_chapter: number;
  truth_mode: boolean;
};

export async function streamAnswer(
  input: ReadingScope & { question: string; grant?: string; conversation?: string },
  signal: AbortSignal,
  append: (part: AnswerPart) => void,
): Promise<{ conversation: string; id: string; turn_id: string; usage?: TurnUsage }> {
  const response = await fetch(`${API_BASE}/assistant`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event(AUTH_REQUIRED_EVENT));
    const payload = await response.json().catch(() => null);
    throw new ApiError(typeof payload?.detail === "string" ? payload.detail : "提问失败，请重试", response.status);
  }
  if (!response.body) throw new Error("没有收到回答，请重试");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let started = false;
  let received = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error("回答中断，请重试");
      buffer += value;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === "error") throw new Error(event.message);
        if (event.type === "start" && event.through_chapter === input.through_chapter && event.truth_mode === input.truth_mode) {
          started = true;
        } else if (started && event.type === "delta" && typeof event.text === "string"
          && Array.isArray(event.sources) && event.sources.every((s: Citation) =>
            Number.isInteger(s.chapter) && s.chapter >= 1 && s.chapter <= input.through_chapter &&
            Number.isInteger(s.block) && s.block > 0 && typeof s.text === "string" && s.text.length > 0)) {
          if (!input.truth_mode && (event.section || event.report_used)) throw new Error("回答模式不匹配");
          append({ text: event.text, sources: event.sources, section: event.section,
            basis: event.basis, report_title: event.report_title, report_used: event.report_used, complete_text: event.complete_text });
          received = true;
        } else if (received && event.type === "done" && typeof event.conversation === "string"
          && typeof event.id === "string" && typeof event.turn_id === "string") {
          return event;
        } else {
          throw new Error("无法核对回答范围，请重试");
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

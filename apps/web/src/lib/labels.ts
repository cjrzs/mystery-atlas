export const WORK_STATUS_LABELS: Record<string, string> = {
  published: "可用",
  analyzing: "分析中",
  unavailable: "暂无版本",
  draft: "准备中",
};

export const ANALYSIS_STATUS_LABELS: Record<string, string> = {
  waiting_configuration: "等待 AI 配置",
  waiting_structure_review: "等待复核章节结构",
  queued: "排队等待分析",
  running: "正在深度分析",
  completed: "分析完成",
  failed: "分析中断",
  ready: "分析完成",
};

export const ANALYSIS_STAGE_LABELS: Record<string, string> = {
  waiting_for_ai_configuration: "等待 AI 配置",
  structure_review: "复核章节结构",
  source_validation: "校验正文完整性",
  segment_analysis: "逐章提取人物、事件与证据",
  chapter_synthesis: "合并章节分析",
  book_synthesis: "构建全书档案结构",
  evidence_verification: "核验原文证据位置",
  full_book_reconciliation: "复核全书推论与结论",
  persistence: "写入结构化档案",
  completed: "已完成",
  budget_blocked: "可重新试算",
  failed: "阶段失败",
  not_started: "尚未开始",
};

export const IMPORT_STAGE_LABELS: Record<string, string> = {
  waiting: "等待解析",
  extracting_text: "提取正文",
  detecting_chapters: "识别章节结构",
  detecting_metadata: "AI 预解析档案信息",
  detecting_tags: "AI 预解析档案信息",
  awaiting_confirmation: "待确认入库类型",
  structure_review_required: "需复核章节结构",
  ready_for_analysis: "已进入档案库",
  budget_blocked: "请重新上传试算",
  failed: "解析失败",
};

export const FEEDBACK_STATUS_LABELS: Record<string, string> = {
  open: "待处理",
  resolved: "已修正",
  closed: "已关闭",
  duplicate: "重复问题",
};

export const FEEDBACK_ENTITY_LABELS: Record<string, string> = {
  work: "作品档案",
  edition: "版本正文",
  person: "人物",
  relation: "人物关系",
  case: "案件",
  clue: "线索证据",
  inference: "推论",
  interface: "界面与交互",
};

export const FEEDBACK_CATEGORY_LABELS: Record<string, string> = {
  content: "内容纠错",
  version: "版本与正文",
  system: "界面与功能",
};

export const CHARACTER_GROUP_LABELS: Record<string, string> = {
  investigator: "侦探 / 调查方",
  victim: "被害人",
  family: "亲属 / 家族",
  staff: "工作人员 / 随从",
  outsider: "外部人物",
};

export function labelOf(
  map: Record<string, string>,
  key: string | null | undefined,
  fallback?: string,
): string {
  if (!key) return fallback ?? "未知";
  return map[key] ?? fallback ?? key;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatRelativeDate(value: string | null | undefined): string {
  if (!value) return "近期更新";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "近期更新";
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  return date.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

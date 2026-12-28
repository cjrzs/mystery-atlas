import type { ArchiveWork, ReaderBook, ReaderChapter, WorkbenchAnalysis } from './types'

// Original, deliberately small fixture; never substituted for a real book on API errors.
export const demoWork: ArchiveWork = {
  id: 'demo', slug: 'fogbound-post', title: '雾港来信', author: '谜案经纬 · 原创演示',
  region: '', year: 2026, tags: ['本格', '密室'], cases: 1, people: 3, clues: 3,
  analysis_progress: 100, status: 'ready', visibility: 'public', edition_count: 1,
  unresolved_feedback_count: 0, maintainer_name: '演示档案', updated_at: null,
}
const passages = [
  ['最后一班渡轮', '傍晚六点，雾遮住了港口另一端的灯塔。沈砚下船时，邮差递来一封没有署名的信。信封干燥，邮差的外套却湿透了。', '“有人让我在最后一班渡轮到港时交给你。”邮差说。他没有走进候船室，而是站在屋檐之外，反复看着墙上的挂钟。', '沈砚拆开信封，里面只有一句话：请在七点前，到旧邮局取回昨天。', '街对面的钟表铺还亮着灯。修表师顾青禾正把一枚铜色钥匙放进抽屉。她抬头望向港口，随后拉上了窗帘。'],
  ['无人投递', '旧邮局的门从里面闩着。管理员老林隔着玻璃挥了挥手，指向门旁的投信口。沈砚蹲下来，看到一小片还没有干透的蓝色墨迹。', '“今天没人来过。”老林打开门说。屋内的地板上却有两行湿脚印。一行朝着门口，一行停在已经停用的邮袋架前。', '顾青禾随后赶到，拿出那枚铜钥匙。钥匙打开了邮袋架底部的柜子，里面放着一只走得很快的怀表。', '沈砚没有碰怀表。他把自己的手表放在旁边，记下了两个时间：六点四十，六点五十二。'],
  ['相差十二分钟', '沈砚再次走回港口。候船室的挂钟也快了十二分钟。原来他到港时看到的“六点”，并不是渡轮真实的抵达时间。', '顾青禾解释，前一天检修停电时，她按港口的挂钟校准过怀表。老林一直等着的那位来客，可能早已离开。', '沈砚在信封的背面发现了淡淡的蓝色指印。颜色和投信口的墨迹相同，但信纸仍是干燥的。', '三个人围在邮局桌旁。沈砚把怀表、信封与渡轮时刻表摆在一起：“先别猜是谁。我们先确认，这封信究竟何时离开了邮局。”'],
]
export const demoBook: ReaderBook = {
  work_id: 'demo', work_slug: demoWork.slug, work_title: demoWork.title, author: demoWork.author,
  edition_id: 'demo-edition', edition_title: '原创体验版', language: 'zh', visibility: 'public',
  chapters: passages.map(([title, ...text], i) => ({ number: i + 1, title, characters: text.join('').length, structural_path: [], content_type: 'chapter' })),
  structure_version: '1', structure_source: 'demo', structure_confidence: 'high', structure_warnings: [], structure_requires_review: false,
}
export function demoChapter(number: number): ReaderChapter {
  const [title, ...text] = passages[number - 1]
  return { number, title, text: text.join('\n\n'), characters: text.join('').length,
    blocks: text.map(text => ({ type: 'paragraph', text })), structural_path: [], content_type: 'chapter', source_locator: {}, structure_version: '1', structure_confidence: 'high', structure_warnings: [] }
}
export const demoAnalysis = {
  work_id: 'demo', work_slug: demoWork.slug, through_chapter: 3, status: 'completed', stage: 'complete', progress: 100,
  graph: { work_slug: demoWork.slug, through_chapter: 3,
    nodes: [
      { id: 'shen', name: '沈砚', role: '来访记者', group: 'investigator', first_chapter: 1, description: '乘最后一班渡轮抵达雾港，收到一封没有署名的信。' },
      { id: 'gu', name: '顾青禾', role: '钟表修复师', group: 'outsider', first_chapter: 1, description: '在港口经营钟表铺，保管着一枚铜色钥匙。' },
      { id: 'lin', name: '老林', role: '邮局管理员', group: 'staff', first_chapter: 2, description: '在旧邮局值守，称当天没有访客。' },
    ],
    edges: [
      { id: 'e1', source: 'shen', target: 'lin', label: '询问来信', kind: 'testimony', status: 'confirmed', first_chapter: 2, evidence: '沈砚在旧邮局与老林见面。' },
      { id: 'e2', source: 'gu', target: 'lin', label: '协助开柜', kind: 'action', status: 'confirmed', first_chapter: 2, evidence: '顾青禾用铜钥匙打开了邮袋架底部的柜子。' },
    ],
  },
  evidence: [
    { id: 'c1', title: '干燥的信封', summary: '邮差外套湿透，信封却保持干燥。', source_type: 'narration', status: 'confirmed', first_chapter: 1, excerpt: '信封干燥，邮差的外套却湿透了。' },
    { id: 'c2', title: '两行湿脚印', summary: '地板有两行方向不同的脚印，与管理员的说法有待核对。', source_type: 'narration', status: 'disputed', first_chapter: 2, excerpt: '一行朝着门口，一行停在已经停用的邮袋架前。' },
    { id: 'c3', title: '快了十二分钟', summary: '怀表与候船室挂钟有相同的时间偏差。', source_type: 'narration', status: 'confirmed', first_chapter: 3, excerpt: '候船室的挂钟也快了十二分钟。' },
  ],
  timeline: [], chapters: [],
} as unknown as WorkbenchAnalysis

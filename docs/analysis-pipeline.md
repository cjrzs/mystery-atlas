# 整书 AI 分析流水线

任务入口、配置和恢复机制见下文。[分析引擎 2.0 实测记录](analysis-v2.md) 介绍案件复核、知识图谱和三篇小说的验证结果。

## 代码入口

- 深模块接口：`workers/analyzer/src/mystery_atlas_analyzer/pipeline.py::analyze_book`
- 输入输出契约：`workers/analyzer/src/mystery_atlas_analyzer/contracts.py`
- OpenAI-compatible 模型适配器：`workers/analyzer/src/mystery_atlas_analyzer/model_adapters.py`
- 数据库适配器：`workers/analyzer/src/mystery_atlas_analyzer/repository.py`
- 单任务运行器：`workers/analyzer/src/mystery_atlas_analyzer/runner.py::run_analysis_job`
- Celery 入口：`workers/analyzer/src/mystery_atlas_analyzer/tasks.py`
- API 自动派发：`apps/api/src/mystery_atlas_api/analysis_dispatch.py`

外部调用者只需要提供 `job_id`：

```python
from mystery_atlas_analyzer.runner import run_analysis_job

result = run_analysis_job(job_id)
```

## 执行阶段

1. `source_validation`：检查章节非空、章节号唯一。
2. `segment_analysis`：按语义边界切分超长章节，保留重叠上下文；逐段提取人物、关系、事件、证据和观点。
3. `chapter_synthesis`：合并同一章节的多个分段结果，去重并保留原文引文。
4. `book_synthesis`：先按连续章节生成部分综合，并保存逐批检查点。
5. `evidence_verification`：在全书结论形成前，把章节与部分综合中的每条引文重新定位到原文；记录字符区间，PDF 同时记录页码。无法定位的引文不会进入全书事实层。
6. `full_book_reconciliation`：基于已验证证据分批合并观点；时间线由程序确定性合并；编辑型 AI 只生成结构、主题、人物弧线、谜题、矛盾和伏笔；最后对观点执行一次分批证据审计。
7. DeepSeek 2.0 流程在全书复核阶段重新阅读原文，生成案件图谱，核实引用并独立审查。存在争议的条目会扩大原文范围再核查。
8. `persistence`：保存完整报告和结构化人物、关系、证据、观点、章节快照。

## 正文与章节边界

- 章节边界只来自 EPUB 导航、spine 和标题，或 TXT/PDF 中的源文标题标记；AI 不负责切分章节。
- 封面、目录、推荐、作者介绍、年表、序言、前言、献词、楔子、后记等非正文部分不进入分析。
- 源文已有明确标题时原样保留；只有序号的章节由 AI 补充简短副标题，并保留原章节序号。

## 分层策略

- 默认单段上限为 12,000 字符，重叠 500 字符。
- 章节超过上限时先做段级分析，再做章节合并。
- 默认每 6 章形成一个部分综合。
- 全书观点合并与最终观点审计按请求字符数自适应二分，并可在同一本书内并发执行；默认每批输入上限为 40,000 字符。
- 时间线只合并已验证事件，不再交给 AI 重写；编辑任务不接收原始证据正文，不能新增事实。
- 编辑任务被服务端截断或持续无内容时，会拆成结构、解读、谜题三个独立任务。
- 参数可通过环境变量调整。

## 证据与原文回溯

模型必须为事实性结果提供短原文引文。程序随后执行确定性验证：

- 精确匹配优先。
- 精确匹配失败时，忽略空白字符再次匹配。
- 匹配成功后写入章节内 `start_char`、`end_char`。
- PDF 解析阶段保留页边界，因此可以写入 `page`。
- EPUB 保存资源路径；TXT 保存全书字符范围。
- 未匹配引文会进入 `audit.warnings`，不会伪装为有效证据。

完整审计信息位于：

```text
AnalysisJob.result_summary.audit
```

## 自动触发

用户确认书籍入库后，API 自动创建 `track=full` 的分析任务。

- `MYSTERY_ATLAS_ANALYSIS_EXECUTION=inline`：HTTP 响应结束后在 API 进程执行，适合本地开发。
- `MYSTERY_ATLAS_ANALYSIS_EXECUTION=celery`：派发到 Celery worker，适合部署环境。
- 未配置模型时，任务进入 `waiting_configuration`，不会伪造分析结果。

上传者可以查询：

```text
GET /api/v1/imports/{import_id}/analysis
```

## 模型配置

```dotenv
MYSTERY_ATLAS_AI_PROVIDER=openai-compatible
MYSTERY_ATLAS_AI_BASE_URL=https://api.deepseek.com
MYSTERY_ATLAS_AI_API_KEY=...
MYSTERY_ATLAS_AI_READING_MODEL=deepseek-flash
MYSTERY_ATLAS_AI_TRUTH_MODEL=deepseek-flash
MYSTERY_ATLAS_AI_TIMEOUT_SECONDS=90
MYSTERY_ATLAS_AI_CONTENT_IDLE_TIMEOUT_SECONDS=180
MYSTERY_ATLAS_AI_MAX_CHUNK_CHARS=12000
MYSTERY_ATLAS_AI_CHUNK_OVERLAP_CHARS=500
MYSTERY_ATLAS_AI_CHAPTERS_PER_BATCH=6
MYSTERY_ATLAS_AI_MAX_CONCURRENCY=10
MYSTERY_ATLAS_AI_SYNTHESIS_BATCH_CHARS=40000
```

`AI_TRUTH_MODEL` 为空时，全书复核沿用 reading model。

元数据、标签和分段提取关闭 DeepSeek 思考模式。多段章节合并使用 low，分部综合、观点合并、全书编辑、原文回读及复核使用 high。Flash 请求的输出上限为 49,152 tokens。思考流刷新空闲计时器，最终 JSON 只解析正文。系统记录耗时和用量，丢弃思考内容。

分段提取遇到截断、持续空闲或格式修复失败时，按中点和重叠范围拆分。长度小于或等于 2,000 字符的分段遇到同类问题会停止并保留检查点。模型配置、原文或分析版本不一致时，从头开始，避免混用不同结果。

Moonshot 的中国站与国际站 Key 不互通：中国站 Key 使用
`https://api.moonshot.cn/v1`，国际站 Key 使用
`https://api.moonshot.ai/v1`。分析器使用流式 SSE 接收长响应，以避免等待完整
JSON 时触发读取超时；只有收到 `[DONE]` 才接受结果。

模型流连续 3 分钟没有产生有效内容时视为 content-idle。可拆分的大任务会立即缩小
批次，最小批次只原样重试一次。HTTP 429、服务端 5xx、网络错误和结构化响应修复由
模型适配器统一重试，任务运行器不再叠加第二层重试。

本地 `inline` 模式会在 HTTP 响应结束后启动独立分析进程。API 重启不会重复派发
已经处于 `running` 的任务；数据库原子认领保证同一任务只有一个进程执行。
任务内部错误只保留在后端，工作台接口返回经过归类的用户提示。

`AI_MAX_CONCURRENCY` 是单本书的并发上限，默认值为 10；它用于章节提取、分部汇总
以及预拆分的观点合并/审计批次。当前实现不设置跨书全局并发上限；如果供应商返回
429，可把该值降为 5 或更低。

流式请求每 15 秒写入安全心跳元数据（任务类型、调用 ID、已接收字符数、内容空闲
秒数），不记录 prompt、响应正文或 API Key。API 每分钟扫描一次运行任务；心跳超过
5 分钟未更新时只把任务标记为失败并保留检查点，不会自动重发 AI 请求。用户重试时
从最近的章节、分部、观点批次、编辑分段或审计批次继续。

## 持久化与人工内容保护

- 完整报告保存到 `analysis_jobs.result_summary`。
- 结构化结果写入 `people`、`person_relations`、`evidence`、`claims`、
  `claim_evidence` 和 `chapter_snapshots`。
- 完整重分析在一个事务中替换该作品旧的 AI 派生人物、别名、关系、证据、主张、案件和章节快照；任务失败时不会留下半套新旧混合数据。
- `works.synopsis` 只在原值为空时由全书概要填充。
- 真实作品的关系图接口读取持久化人物和关系，并继续遵守 `through_chapter` 防剧透边界。

## Truncation-safe synthesis and recovery

Multi-segment chapters no longer ask the model to return one unbounded
`ChapterAnalysis`. They run three bounded tasks instead:

1. people and relations;
2. events;
3. interpretation and claims.

Each task receives compact candidates plus stable evidence IDs. The model may
only reference those IDs; Python hydrates the verified citations and assembles
the final chapter deterministically. Uncertain entities are kept separate unless
the model can justify an exact merge from the supplied candidates.

`adaptive.run_adaptive_synthesis` owns the common recovery policy for chapter
groups, part synthesis, whole-book claim merging, editorial synthesis, and claim
audit. Provider-length and content-idle failures split according to the task's
policy. A minimum content-idle unit is retried once; a minimum length-truncated
unit fails the job. HTTP/network/rate-limit retries remain the model adapter's
responsibility, so retry layers do not multiply each other.

`AnalysisCheckpoint.chapter_work` stores temporary chapter state:

- source-fingerprinted segment analyses;
- completed people/relation subgroups;
- completed event subgroups;
- completed interpretation subgroups.

Every completed subgroup is persisted immediately. On retry, only missing
segments/subgroups run. Once a chapter succeeds, its temporary state is removed
and replaced by the compact final chapter checkpoint. Old checkpoint JSON stays
valid because the new field defaults to an empty mapping.

The workbench exposes only safe operational progress, such as completed chapter
counts and the active field group. Prompts, model responses, credentials, and
internal exception bodies are not included.

### Production rollout checklist

1. Back up PostgreSQL and copy the active environment/Compose configuration to
   a timestamped server backup directory.
2. Deploy the tested commit without recreating database volumes.
3. Run migrations with the same narrowly scoped database credentials used by
   the API and worker. If the migration container password has drifted, repair
   that credential mismatch before retrying the migration; never print the
   secret in logs.
4. Restart and health-check API, worker, and Web services.
5. Retry only the selected failed job from its saved checkpoint.
6. Verify the job reaches 100%, the worker queue drains, and the public analysis
   endpoint remains healthy.

## 验证

```powershell
.\.venv\Scripts\ruff.exe check workers\analyzer\src workers\analyzer\tests apps\api\src apps\api\tests
.\.venv\Scripts\pytest.exe -q workers\analyzer\tests apps\api\tests
```

测试覆盖分层综合、自适应拆分、证据成功与失败验证、统一重试、流式心跳、僵尸任务恢复、SQLite 实际落库，以及未配置 AI 时的上传任务状态。

## 单独整理人物身份

新书在章节引文定位后整理普通称呼，案件复核完成后再核对隐藏身份。已分析的书可以在工作台「人物图谱」中点击「整理人物身份」。作品所有者、维护者和管理员可以操作。详情和搜索只展示当前阅读进度内已确认的称呼。

后台接口为 `POST /api/v1/analysis-jobs/{job_id}/refresh-identities`。成功提交返回 202。读取工作台分析接口的 `identity_status` 可以查看 running、completed 或 failed。任务需要最新已完成的整书报告及其中的章节人物记录。缺少原始依据时拒绝覆盖。重复提交和旧任务会返回 409。整理期间旧图谱仍能使用。如果后台中断，一小时后可以再次提交。过期任务无法覆盖后一次提交的结果。

### 如何判断两种称呼指向同一人

1. 保留各章原始人物、称呼和引文。统一大小写、全半角、空格及英文撇号。在同一本书内按姓名组成部分找候选，兼顾复姓、译名中的间隔号和常用称谓。
2. 章节已记录别名、姓名结构相容、双方都有已定位的原文、指向唯一且没有冲突时，自动归并。多人共用的称呼和人物间已记录的互动会阻止合并。检查覆盖此前已经合并的全部成员，避免通过第三个名字间接合并两人。
3. 对证据可用且需要判断的候选，按可见章节分批，每批最多 8 对。只向已配置的模型提供相关人物资料、引文及必要的身份结论。复核可能计费。模型只能判断给定的候选，无法自行增加人物或提前揭露章节。判断不确定时保留独立人物。缺项、重复编号、模型请求失败均会中止写入。
4. 对已复核的身份结论，最早合并时间取两人首次出现和全部支撑引文中的最晚章节。原文无法定位的一般社交关系可能来自掩饰说法，仅已确认且经再次复核的身份结论可覆盖这类冲突。家庭关系和有原文依据的互动继续阻止合并。父亲、医生等称呼按章核对，多个解释并存时放弃自动归属。
5. 按阅读进度重建人物和关系快照。工作台、检索、线索关联、知识图谱共用这些身份判断。以前的章节保持当时的名字，回退阅读进度后也会回到当时的状态。保留剧情里的原话、原分析、时间线和推理结论。写入人物表、别名表、关系表、快照和完整知识图谱使用同一个事务。

### 处理开销

设 C 为章节数，N 为人物记录、别名、关系和引文总数，K 为候选生成、歧义检查、分组冲突检查及合并中实际比较的项数，L 为复核通过的关联数。将单条姓名及引文长度视为有界。单次按进度整理需要 O(C log C + N log N + L log L + K) 时间，主要额外空间为 O(N + L + K)。大量同姓或共用别名会增加 K，同一个桶有 m 个人名时就要比较至多 m(m−1)/2 对。旧书需要为 C 个阅读进度生成快照，总开销为各次整理之和，另加原有的全书知识图谱构建和数据库写入。模型请求数按每个可见章节的候选对数除以 8 向上取整后求和。普通阅读直接使用对应快照，无需调用模型。

### 2026 年 12 月 25 日验证

在本地数据库副本上，使用浏览器逐本提交整理，调用项目配置的 DeepSeek Flash。下表记录最后一次页面验证。人物数指工作台节点数，包括作品中被原分析标成人物的动物等对象。

| 作品 | 整理前 | 整理后 | 人物关系 | 已核对阅读进度 | 人物复核请求 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 银色马 | 21 | 15 | 30 | 5 | 1 |
| 红发会 | 17 | 12 | 24 | 5 | 2 |
| 莫格街凶杀案 | 35 | 28 | 39 | 8 | 4 |

18 个进度逐一比较了工作台、人物接口及知识图谱的人物与关系。检查了引用章节、重复节点、关系自环、线索关联及两处身份揭露边界。三本书均在浏览器中验证了末章搜索和退回第 1 章后的隐藏效果。《银色马》中福尔摩斯的 11 条人物关系归到同一个人物。《莫格街凶杀案》中同姓母女保持独立。原始章节、整书综合、案件、观点、证据、线索、时间线和原分析的模型调用记录与副本整理前一致。

这些测试覆盖三篇英文作品和构造的中文称呼场景。节点数量变化不能用作准确率。相同姓名的不同人物、译名差异很大且没有相互指认的别名，仍需要额外的原文依据。

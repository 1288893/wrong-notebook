# V3.0 升级实施报告

> 需求文档：《高中数学 AI 智能教学系统 V3.0》
> 审计与方案：见 `doc/V3_AUDIT.md`
> 阶段：P0/P1/P2 已实施并测试；P3/P4 部分实施或明确未完成

> 第三轮补充：按 `V3_EVAL_CASES.md` 用真实模型完成 14 类题型 × 双模式 + 7 项专项自动评测，见 `doc/V3_EVAL_REPORT.md` 与 `doc/v3-eval-digest.json`。评测发现 T14（条件不足题）擅自假设 a≠0，已修复并复测通过（`00361b88`）。

## 1. 交付摘要

> 第二轮补充（本次）：独立质量校验（按需按钮）、跨模式进度状态（卡点/失败尝试注入提示词）、题目歧义提示展示、修复打开面板时讲法被强制回弹导致无法切换的问题。

| 项 | 状态 |
|---|---|
| 现有系统审计 + 需求追踪矩阵 + 架构设计 + 分阶段计划 | ✅ `doc/V3_AUDIT.md` |
| 独立质量校验（V3 第八部分） | ✅ `/api/tutor/verify` + 面板「校验上一条解答」按钮；按需触发，不自动每题校验（成本考虑） |
| 跨模式进度：提示等级 + 卡点 + 失败尝试 | ✅ 本机持久化并注入提示词；`completedSteps` 暂未自动推断 |
| 题目条件不足/歧义提醒 | ✅ 分析结果的 `validation.risks` 在面板展示 |
| TSE 结构化教学分析（四维诊断、突破口、条件关联、候选策略、评分、路线、教学重点、自检风险） | ✅ 实现（接口 + 状态 + 缓存 + 注入） |
| 策略库（六类 33 条，含适用条件/前置/风险） | ✅ 代码数据 + 提示词引用 |
| 双模式升级：完整讲解按难度裁剪十环节；思路引导 L1~L5 + 回答分类处理 | ✅ 提示词 + 状态 |
| 跨模式进度：提示等级共享、TSE 分析共享 | ✅（提示等级 + 分析）；消息仍按讲法分开存储 |
| 教学深度 基础/适中/深入 | ✅ 面板选择 + 提示词 |
| 质量自检清单（定义域/参数/分类/等价/增根/验证/条件不足） | ✅ 提示词；独立二次验证 ❌ |
| 学生自主解法评价、认可更优方法 | ✅ 提示词 |
| 多路径比较 / 换解法 / 动态重新规划 | ✅ 提示词规则 + 快捷动作；行为验证见 §5 |
| 三种变式（基础/条件/综合） | ✅ 提示词 + 接口 + 练习页选择器 |
| 14 类题型评测用例与评分表 | ✅ `doc/V3_EVAL_CASES.md`，**已真实模型执行**：`doc/V3_EVAL_REPORT.md` |
| 自动化测试 | ✅ 单测 23 项通过（含新增 11 项） |
| 数学正确性/教学效果的实测验证 | 🟡 14 类题型 × 双模式已实测并通过（1 个缺陷修复后通过）；模式切换 UI 未在自动评测中覆盖 |
| 独立验证模型（二次校验） | 🟡 已实现按需校验接口与面板按钮；未默认自动调用，正确率未用真实模型评测 |
| 学习能力画像自适应 | ❌ 未实现 |
| 结构化状态持久化（服务端/全量） | 🟡 客户机 sessionStorage + IndexedDB 会话；未入库 |

## 2. 架构落地

```
TutorPanel
 ├─ /api/tutor/analyze（新增）→ analyzeTutorProblem → prompts/v3/tse.ts（JSON 分析）
 ├─ /api/tutor/chat（扩展）→ prompts/tutor.ts + prompts/v3/tutor-modules.ts
 │     ├─ 教学原则 / 质量自检 / 多路径 / 学生解法
 │     ├─ 难度指令、提示等级 L1~L5
 │     └─ TSE 分析与进度注入
 ├─ /api/tutor/suggest（复用）
 └─ /api/practice/generate（扩展 tier）
未新增数据库表；分析结果 / 提示等级在本机缓存，不破坏现有会话机制。
```

## 3. 修改与新增文件清单

新增：
- `src/lib/ai/tutor-analysis.ts`：分析类型、zod 校验、规范化、精简摘要
- `src/lib/ai/prompts/v3/tse.ts`：策略库 + TSE 分析提示词
- `src/lib/ai/prompts/v3/tutor-modules.ts`：教学原则/难度/提示等级/质量/多路径/分析注入
- `src/app/api/tutor/analyze/route.ts`：分析接口（失败返回 null，不阻塞讲解）
- `src/__tests__/unit/ai/tutor-v3.test.ts`：11 项单测
- `doc/V3_AUDIT.md`、`doc/V3_REPORT.md`、`doc/V3_EVAL_CASES.md`

修改：
- `src/lib/ai/prompts/tutor.ts`：V3 模块化组合、完整讲解十环节裁剪、模式支持选项
- `src/lib/ai/types.ts`：`TutorReplyInput` 增加 `tutorAnalysis/hintLevel/teachingDifficulty/progress`；新增 `TutorAnalysisInput` 与 `analyzeTutorProblem`
- `src/lib/ai/prompt-requests.ts`：`generateTutorRequest` 注入 V3 选项；新增 `generateTutorAnalysisRequest`；`generateSimilarQuestionRequest` 增加 tier
- `src/lib/ai/base-provider.ts`：`analyzeTutorProblem`（2 次重试后降级）、`generateSimilarQuestion(..., tier)`
- `src/lib/ai/minimax-code-provider.ts`、`src/lib/ai/index.ts`：代理与文本路由
- `src/app/api/tutor/chat/route.ts`：接收并校验分析、提示等级、教学难度、进度
- `src/components/tutor/tutor-panel.tsx`：分析拉取/缓存、提示等级持久化与升级、难度选择、V3 快捷动作
- `src/lib/ai/prompts/similar.ts`：三档变式规则
- `src/lib/schemas/practice.ts`、`src/app/api/practice/generate/route.ts`、`src/lib/hooks/use-practice-session.ts`、`src/app/practice/page.tsx`：变式层次选择与传递

## 4. 测试报告

执行：
- `npx tsc --noEmit` ✅
- `npm run lint` ✅
- `npm run build` ✅（Compiled successfully）
- `npx vitest run src/__tests__/unit/ai/tutor-v3.test.ts src/__tests__/unit/ai/tutor-prompt.test.ts src/__tests__/unit/ai/suggest-questions.test.ts src/__tests__/unit/translations.test.ts` → 4 文件 23 项通过

覆盖内容：
- 分析 JSON 规范化：越界分数/难度钳制、非法结构返回 null、摘要不含分数明细
- 提示词：教学原则、质量自检、多路径、学生解法、TSE 注入、L1/L3 等级映射、基础/深入难度、不要求内部 CoT
- 策略库：六类齐全、每条有适用条件/前置/风险
- 分析提示词：四维难度、权重、候选、路线、禁止输出内部推理
- 变式：三档指令与 `data.tier`，条件变式明确“不能只是更换数字”

未覆盖（明确未执行）：
- 真实模型下的 14 类题型 × 双模式行为与教学质量（需 API Key + 人工评分，见 `doc/V3_EVAL_CASES.md`）
- 连续两轮卡壳的提示升级（启发式规则单测未覆盖，代码路径简单；需线上观察）
- 动态重规划的模型表现（仅提示词约束，无法离线验证）

## 5. 已知问题与未完成事项

1. **教学效果已实测（2026-12-15）**：14 类题型 × 分析/完整讲解/思路引导 + 7 项专项全部通过；评分与证据见 `doc/V3_EVAL_REPORT.md`；T14 发现并修复了“擅自假设 a≠0”。仍为接口级评测，模式切换 UI 与“由人工独立评分”未覆盖。
2. **独立质量验证按需触发**：`/api/tutor/verify` 与面板按钮已实现；不会在每次回答后自动校验（成本/时延），正确率待真实模型评测。
3. **动态重新规划**：已把当前卡点与已失败尝试写入进度并注入提示词，但 `completedSteps` 仍需人工/模型推断，未做完整服务端状态机。
4. **学习画像自适应未实现**：教学深度与提示等级需学生手动/启发式调整。
5. **状态未入库**：分析、提示等级在浏览器本地缓存；换设备不同步；不写库以避免迁移风险。
6. **完整讲解与思路引导的对话消息仍分开存储**（按最近需求），仅共享分析与提示等级——这是对 V3“切换保留进度”与既有“讲法分离”冲突的折中，已记录在审计文档。
7. **图片题识别歧义确认**：沿用现有识图链路，未在老师讲解中新增确认流程。
8. **教学难度三档未做 i18n**：面板中为中文固定项（其它快捷动作同为中文）。
9. **TSE 提示词较长**：仅分析与讲解首轮携带，不会每轮重复；仍会增加首轮 token。
10. **跨设备/服务端状态**与 **Agent 工具调用**未实现（V3 未强制要求工具）。

## 6. 验收对照（V3 第十三部分）

| 验收项 | 结论 |
|---|---|
| A 数学分析能力 | 已实现 TSE 分析字段；真实识别质量未验证 |
| B 策略调度能力 | 策略库/候选/评分/路线/教学重点已实现；行为未验证 |
| C 教学能力 | 双模式、L1~L5、回答分类、跨模式提示等级已实现；自动判断“连续两次卡壳”为启发式 |
| D 质量保障 | 提示词自检清单已实现；独立验证与真实正确率未验证 |
| E 知识迁移 | 三档变式已实现；生成质量未验证 |
| F 工程质量 | 模块化、无新表、旧测试全绿、文档齐备 |

> 结论：**V3.0 的架构与提示词/状态骨架已落地，工程验收达标；教学效果验收需真实模型人工评测，尚未完成，不能宣称“V3.0 基本完成”。**

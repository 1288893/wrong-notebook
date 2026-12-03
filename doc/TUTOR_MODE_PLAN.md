# 讲题模式（Tutor Mode）考察与规划

> 目标：在 AI 智能错题本里增加一个对话式「讲题模式」，复用错题本的拍照/题目编辑能力，
> 并借鉴 OmniEdu 学伴的实时交互与语音体验。
>
> 本文只做考察与规划，不含实现。

## 一、OmniEdu 学伴 V2.02 考察结论

**形态**：本地 Flask 应用（默认 `127.0.0.1:5000`），前端是单个 `web/templates/index.html`（约 350KB，原生 JS + KaTeX），
数据全部存本地 `runtime/`，模型 Key 由用户自己填。

**值得借鉴的部分**

| 能力 | 实现方式 | 备注 |
|---|---|---|
| 流式回答 | 请求后 `resp.body.getReader()` 逐块读取，累积文本后**节流 80ms 重新渲染 Markdown/公式** | 避免半截 markdown 解析出错 |
| 语音朗读 | `POST /api/tts { text }` 返回音频 blob，`new Audio(URL.createObjectURL(blob))` 播放；按钮有「准备中 / 即将播放 / 停止」状态 | 服务端合成，前端只播 |
| 语音输入 | 浏览器 `SpeechRecognition` / `webkitSpeechRecognition`，实时把识别结果写进输入框；不支持时禁用按钮并提示 | 仅 Chrome/Edge 可用 |
| 题目输入 | 文字粘贴、上传图片、`Ctrl+V` 直接粘图；拍照后可先裁剪再发送 | 与错题本拍照导入同源 |
| 多轮上下文 | 前端维护 `history`，随请求带上；带 `session_id` | |
| 三种讲法 | 思路引导（只提示不给答案）/ 错题诊断（挑错给改法）/ 完整讲解（从头讲到尾） | 产品上已验证 |
| 讲完练习 | 「出三道同考点的题」、生成复盘 | 可后置 |

**不应照搬的部分**：OmniEdu 的题库、知识图谱、诊断算法与文案属于第三方产品内容，只借鉴交互形态，不复制代码、数据与提示词。

## 二、本仓库（wrong-notebook）现状与可复用件

**已经具备**

| 能力 | 位置 | 复用方式 |
|---|---|---|
| 云端 TTS（MiniMax / 千问 / 智谱 / 阶跃 / 火山 / OpenAI）+ 浏览器 TTS 兜底 | `src/lib/tts/*`、`POST /api/tts` | 直接复用：`{text, language}` → `{id, version}`，音频走 `GET /api/tts/:id?v=`；同文本自动缓存 |
| 多 provider AI 服务 + 视觉模型路由 | `src/lib/ai/*`（`getAIService({userId, kind})`） | 新增 `tutorChat()` 方法即可 |
| 题型专属讲解规范、年级范围约束 | `src/lib/ai/teaching-rules/*` | 讲题提示词直接复用，避免超纲 |
| 拍照 / 粘贴 / 裁剪 / 框选 | `src/lib/hooks/use-image-import-flow.ts`、`src/components/file-import/*`、`image-cropper`、`region-editor-dialog` | 讲题对话的图片入口 |
| 题目编辑（题干、答案、解析、错因） | `src/components/error-detail/*`（`markdown-field-card` 等） | 讲题中「改题」直接跳转/内嵌 |
| AI 配额、后台任务、可恢复响应 | `src/lib/ai-quota.ts`、`background-tasks.ts`、`recoverable-response.ts` | 对话每轮按 `reanswer` 通道计额，长回答可恢复 |

**尚缺**

1. 聊天界面（目前没有任何 chat/conversation 组件）
2. 流式输出（`completion.ts` 只有非流式 `run()`）
3. 语音输入（ASR）
4. 对话历史存储

## 三、方案设计

### 3.1 交互形态

- 入口：错题详情页右上角「讲题」按钮 + 练习/复习/试卷解析区「讲这道题」（后续再接）。
- 形态：右侧抽屉（移动端全屏）对话面板，**不离开当前题目**，左侧仍是原题与解析。
- 首屏自动带入：题干、答案（可折叠隐藏）、解析、知识点、年级、题目配图；拍照/裁剪按钮直接复用错题本的图片流程。
- 三种讲法（与 OmniEdu 对齐）：`思路引导`（默认，只提示不给答案）/ `错题诊断`（指出错因）/ `完整讲解`。

### 3.2 后端

新增 `POST /api/tutor/chat`：

```ts
body: {
  errorItemId?: string;          // 以错题为锚点，服务端读取题干/答案/知识点
  sessionId?: string;            // 多轮会话
  mode: 'hint' | 'diagnose' | 'full';
  message: string;               // 学生这一轮说的话
  images?: string[];             // data URL，复用拍照/裁剪结果
  history?: { role: 'user' | 'assistant'; content: string }[];  // 首版由前端带
}
→ { reply: string; sessionId: string; usage?: ... }
```

- 题目数据由服务端按 `errorItemId` 读取（与「重新生成解析」同一口径），避免题干/年级对不上。
- 提示词复用 `teaching-rules`，按 `mode` 切换约束；要求「一次只讲一步、先问再讲」，与错题本定位一致。
- 配额复用 `consumeAiQuota(user, 'reanswer')`，后台任务 target 用 `error-item:{id}:tutor`，防止并发重复调用。

### 3.3 前端

- `src/components/tutor/tutor-panel.tsx`：抽屉 + 消息列表 + 输入框（含图片附件、语音按钮、朗读按钮）。
- `src/hooks/use-speech-recognition.ts`：封装浏览器 ASR，不支持时返回 `supported: false`，按钮禁用并提示。
- 朗读：选中某条回答 → `POST /api/tts` → 播放；与现有 SVG 动画语音同一通道，可命中缓存。
- 首版**非流式**：收到完整回答后用打字机效果逐字显示（视觉上接近实时，实现成本低）。

### 3.4 数据

| 阶段 | 会话存储 |
|---|---|
| P0 | 前端内存 + `sessionStorage`，刷新丢历史，零迁移 |
| P1 | 新增 `TutorSession` / `TutorMessage` 两张表 + 迁移，支持历史回看与跨设备 |

## 四、分期与工作量

### P0 讲题对话 MVP（建议先做，约 2–3 天）

- [ ] `POST /api/tutor/chat`（非流式），复用 reanswer 通道与配额
- [ ] `tutorChat()` 提示词（三模式 + teaching-rules + 年级约束）
- [ ] 抽屉式对话面板，带入当前错题上下文
- [ ] 图片附件（拍照/裁剪复用现有流程）
- [ ] 朗读按钮（`/api/tts`）
- [ ] 浏览器语音输入（Chrome/Edge，降级隐藏）
- [ ] 单元测试：提示词模式约束、路由参数校验

### P1 体验增强（约 3–5 天）

- [ ] SSE 流式输出（路由改 `ReadableStream`，前端增量渲染 + 80ms 节流，同 OmniEdu）
- [ ] 会话落库（两张表 + 迁移），历史会话列表
- [ ] 连续语音对话（说完自动发送、回答自动朗读）
- [ ] 讲完出「同考点三道题」（复用 `generateSimilarQuestion`）

### P2 扩展（按需）

- [ ] 练习/复习/试卷解析区也挂「讲这道题」（以 `practice` / `exam` 为来源）
- [ ] 讲题生成思路导图 / 一页纸笔记（导出 PDF，复用现有打印能力）
- [ ] 家长视角：查看孩子最近讲题记录

## 五、风险与对策

| 风险 | 说明 | 对策 |
|---|---|---|
| ASR 兼容性 | 仅 Chrome/Edge 支持 `SpeechRecognition`；Firefox 不支持；部分浏览器需联网 | 检测能力后隐藏按钮 + 提示；后续可接云端 ASR |
| 流式复杂度 | Next.js 路由流式 + 代理超时 + 中途失败难恢复 | P0 非流式；P1 再上 SSE，并保留可恢复响应 |
| 成本 | 每轮一次 AI 调用，孩子可能连续问 | 复用每日配额；单会话轮数上限（如 30 轮）；超限提示 |
| 隐私 | 对话含题目图片，会发给用户自己配置的模型 | 沿用现有 AI 同意流程与提示；会话默认仅本机（P0） |
| 与错题数据一致性 | 对话里改了题，原错题是否同步 | 首版只读；需要改题时跳转原编辑页，避免双写 |

## 六、决策点（已确认）

1. **入口位置**：只挂错题详情 ✅
2. **是否要流式**：一步到位做 SSE ✅
3. **会话是否落库**：先存本机，不写库 ✅
4. **语音范围**：跟随统一设置（浏览器 / 云端），语音输入用浏览器识别 ✅
5. **讲法模式**：先做「完整讲解 + 思路引导」✅

## 七、实施记录（P0 已完成，2026-12-03）

按确认的决策落地：

1. 入口只挂错题详情（解析卡片的「讲题模式」按钮）
2. 走 SSE（`text/event-stream`），会话存本机 `sessionStorage`，不写库
3. 语音跟随统一设置（浏览器 / 云端），语音输入用浏览器识别
4. 先做「完整讲解 + 思路引导」两种讲法

**已实现**

| 项 | 位置 |
|---|---|
| 讲题提示词（两种讲法 + 多轮 + 年级约束） | `src/lib/ai/prompts/tutor.ts`、`prompt-requests.ts` |
| AI 方法 `tutorReply` | `src/lib/ai/{types,base-provider,minimax-code-provider}.ts` |
| SSE 接口 | `src/app/api/tutor/chat/route.ts` |
| 对话抽屉（模式切换、流式渲染、朗读、语音输入、本机会话） | `src/components/tutor/tutor-panel.tsx` |
| 语音输入 | `src/lib/hooks/use-speech-recognition.ts` |
| 朗读（跟随统一设置） | `src/lib/hooks/use-tutor-speech.ts` |

**已知限制**

- SSE 通道是真的，但 AI 服务层没有 token 级流式：回答整段生成后按 36 字 / 24ms 分块下发，首字等待时间等于整段生成时间。接入 provider 流式后仅需改路由，前端协议不变。
- 语音输入仅 Chrome / Edge 支持；Firefox 会隐藏麦克风按钮。
- 本机会话随标签页关闭丢失（sessionStorage），跨设备不共享。

**下一步（P1）**

- provider token 级流式（OpenAI 兼容路径优先）
- 会话落库或 IndexedDB
- 讲题时上传/裁剪新图片
- 讲完出同考点三道题

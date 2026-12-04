# Fork 改动记录

本文件记录本 fork（`1288893/wrong-notebook`）相对上游 `margrop/wrong-notebook` 的手动改动。
与由脚本自动生成的 `CHANGELOG.md` 分开维护，便于部署、回溯与向作者提 PR。

- 上游基线：`v2026.11.28`（`01e3aacd`）
- 部署分支：`main`
- 部署方式：`docker build -t wrong-notebook:local .` + `docker compose up -d`

## 2026-12-04

### 讲题语音输入（修复：只保留一条路 + 不再静默失败）

- 语音输入只保留一条路：录音（MediaRecorder）→ `/api/asr`（DeepSeek）→ 自动发送。删除浏览器自带 Web Speech 识别与 `src/lib/hooks/use-speech-recognition.ts`：iOS 第三方浏览器（Chrome）有 `webkitSpeechRecognition` 对象但不工作，旧逻辑只看构造函数在不在，于是麦克风按钮「变高亮但不出声」且永不降级到录音
- 修复状态卡死：识别请求 60 秒超时、回答流 60 秒无数据即中止；识别/回答期间不再允许发文字消息（旧逻辑用旧消息列表覆盖，会把语音气泡顶掉）
- 录音防重入：等待麦克风授权期间重复点击不再起第二个 recorder；面板关闭时若有等待中的 `stop()` 直接返回 null，不再永久挂起；`supported` 改为挂载后检测，避免水合不一致
- 上传前统一重采样到 24 kHz 单声道（DeepSeek 允许列表内，且在 Web Audio 规范保证支持的 22050~96000 区间），115 秒自动结束并发送，120 秒录音也不会超过 8 MiB
- `/api/asr` 不再把具体原因压成同一个错误：400/401/402/408/413/429/503/504 分别映射为 ASR_BAD_FORMAT / ASR_KEY_INVALID / ASR_NO_BALANCE / ASR_UPLOAD_TIMEOUT / AUDIO_TOO_LARGE / ASR_BUSY / ASR_UNAVAILABLE；原因放 `message`（前端优先读它），上游原文放 `details`，界面诊断行一并显示
- 语音消息按稳定 `id` 定位更新（不再依赖对象引用），识别中重开面板也不会卡在「正在识别…」
## 2026-12-03

### 讲题模式（P0，错题详情）

- 错题详情页新增「讲题模式」抽屉：完整讲解 / 思路引导两种讲法
- `POST /api/tutor/chat` 以 SSE 返回（status → delta… → done / error），题目按 `errorItemId` 由服务端读取，避免改题后讲错
- 会话保存在本机 IndexedDB（库 `wrong-notebook-tutor`，按错题区分），不写库、不迁移；防抖写入，关闭抽屉时补存一次
- 朗读跟随统一语音设置：云端走 `/api/tts`，浏览器用 Web Speech API；语音输入用浏览器识别，不支持时隐藏麦克风
- 语音输入不再静默失败：安全上下文（HTTPS/localhost）校验 + 错误码提示（权限被拒、语音服务不可用、无麦克风、国内网络无法访问浏览器语音服务等）
- 语音输入改为**点一下开始、再点一下结束**（iOS 长按会弹出浏览器菜单，按住说话不可用）；麦克风按钮加大到 48px，录音中不再改变图标尺寸
- 修复 iOS Safari / iPad 浏览器：朗读在点击同步阶段解锁音频并把 audio 元素挂到页面（`await` 之后 iOS 会拒绝播放）；ASR 在点击时同步激活 AudioContext（iOS 限制实例数量且要求在用户手势中激活）
- 「语音讲解」新增 DeepSeek 供应商：`/v1/tools/tts`，音色 stella（女声）/ tide（男声），24kHz PCM，Key 同样复用 DeepSeek 渠道
- 说明：讲题接口优先走 DeepSeek 的 OpenAI 兼容流式通道（`/chat/completions` + `stream: true`），逐 token 下发；未配置 DeepSeek Key 或流式失败时回退为「整段生成后分块下发」，前端协议不变

### 真题库页面调整

- 题库详情：搜索改为「点搜索按钮 / 回车」才生效，输入过程不再每次都请求（原来把输入值放进了请求依赖，逐字查询导致卡死）
- 题库详情：题目改为每页 10 道、带页码（最多显示前 10 个页码 + 总数），去掉「加载更多」
- 共享题库下载：默认折叠，标题栏新增「显示 / 隐藏」按钮（与刷新并列）；折叠时不请求索引
- 导入题库：压缩为一行，选择文件、文件名、命名、写入错题本与导入按钮同一行排列

## 2026-12-02

### 新增功能

**解析区「生成 3 种解题方法」**

- 错题详情、练习、复习、试卷的解析区域新增「生成3种解题方法」入口，不改变原有布局
- 点击后由服务端按来源读取题目、答案与知识范围：错题 / 练习 / 试卷按 id 取库内权威数据（含原错题的学科、年级、题型与知识点）；尚未入库的生成题可带原错题 id 对齐范围，避免答案对不上题目或知识超纲
- 三种方法固定标签：【重点推荐方法】【一般方法】【基本方法】；【重点推荐方法】同时满足「效率高」与「技巧高超」，【一般方法】为常规可行思路，【基本方法】为最基础通用的解法
- 每种方法的步骤按**高考阅卷标准**写全：必要的文字说明、每步依据、推导与计算过程、最终结论都不能省略；允许标注关键步骤，但不能只有关键步骤或跳步
- 结果覆盖原解析展示，可一键「返回原解析」；生成结果不写库，不影响已保存的解析
- 生成结果缓存在**本机 localStorage**：返回原解析后可再次「查看已生成的 3 种解法」，不必重复调用 AI；题目文字改动后缓存键变化，不会显示旧题解法
  - 单条上限 200KB（3 种方法的完整步骤通常 3~10KB，约 20~60 倍余量）；最多缓存 30 道题，超出淘汰最旧；配额写满时先淘汰旧条目再重试，避免静默失败

### 新增接口

- `POST /api/solutions`：复用「重新生成解答」的 AI 任务通道与配额，返回 `{ methods }`（Markdown）
- 请求体：`{ source: 'error-item'|'practice'|'exam'|'inline', id?, errorItemId?, questionText?, answerText?, analysis?, language? }`

## 2026-11-30

### 新增功能

**练习**

- 智能练习历史卡片按最后一次作答结果着色：作对绿色，作错与未作答黄色
- 状态筛选新增「作对 / 作错」：按最后一次作答结果判定，兼容历史记录 `result` 为 NULL、只存 `isCorrect` 的数据；过滤与分页下推到 SQL，避免 SQLite 参数数量上限
- 未提交任何答案前点「查看答案」不再展示答案，改为在按钮上方就地提示「请先提交任意答案（可以是错误答案）才能查看正确答案」，提示带「确定」按钮；提交过一次后答案与解析照常展示

**错题本**

- 列表卡片新增各难度练习进度（`简单 a/b`、`适中 c/d` …）：全对绿色、有对有错黄色、全错红色、未练习中性色
- 统计排除 `duplicate_import` 记录，未作答不计入作答次数

**导出**

- Word / JSON 导出支持题目配图（`figureSvg` / `figureImage` / `figureSource`）
- `includeFigures` 统一控制三种配图字段；JSON 作为数据交换格式始终保留配图，Excel 不写入图片
- 导出弹窗新增「包含题目配图」（默认开启）；「包含拍照原图」默认关闭

**家长防护**

- 设置 → 通用新增「显示删除按钮」开关（按账号同步）。关闭后隐藏：练习历史删除、复习记录删除、试卷删除、单条作答记录删除、错题本批量删除、错题详情删除
- 打开设置需输入当前账号密码。解锁状态为内存态、绑定账号、15 分钟有效；刷新页面、退出登录、切换账号都会重新验证
- 验证输入框改用普通文本框 + `-webkit-text-security: disc` 手动遮罩，避免浏览器密码管理器把登录页保存的密码自动填入

### 修复

- 「导入全部」遇到导出文件引用本实例不存在的用户时，返回 400 并说明原因（此前只会掷出外键错误）；前端展示后端返回的消息；补充对应集成测试
- pdfjs 资源拷贝脚本改为逐文件同步，规避 Windows 非 ASCII 路径下 `fs.rmSync` / `fs.cpSync` 的 EPERM / EIO（否则 `predev` 必挂）

### 测试与文档

- `error-items` 列表测试补充 `practiceRecord.groupBy` mock
- 交换格式 JSON Schema 文档补充 `figureImage` / `figureSource`
- 数据库迁移测试补充 `showDeleteButtons` 默认值预期
- Word 导出断言只统计数据文件，忽略 zip 目录条目

### 数据库

- 新增迁移 `20261130064322_add_show_delete_buttons`：`users.showDeleteButtons BOOLEAN DEFAULT true`

### 仓库与协作

- 合并上游 `v2026.11.28`（打印「关闭原题图片」开关、批量编辑来源与年级等 21 个提交）
- 按评审意见拆分 PR 分支：`feat/export-questions-figures`、`fix/pdfjs-assets-windows-path`、`fix/backup-import-unknown-users`、`feat/practice-result-tone`
- 移除根目录的 `install.sh` / `start.sh` / `LINUX.md`（上游已用 `packaging/` 与 `doc/` 维护安装包与部署文档）

### 已知限制

- 「显示删除按钮」与设置密码验证均为界面层防护，直接调用 API 仍可绕过
- 若孩子知道账号密码，设置验证无法阻止
- 验证只在打开设置弹窗时检查；弹窗保持打开不会中途锁定

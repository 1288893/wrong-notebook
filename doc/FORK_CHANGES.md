# Fork 改动记录

本文件记录本 fork（`1288893/wrong-notebook`）相对上游 `margrop/wrong-notebook` 的手动改动。
与由脚本自动生成的 `CHANGELOG.md` 分开维护，便于部署、回溯与向作者提 PR。

- 上游基线：`v2026.11.28`（`01e3aacd`）
- 部署分支：`main`
- 部署方式：`docker build -t wrong-notebook:local .` + `docker compose up -d`

## 2026-12-02

### 新增功能

**解析区「生成 3 种解题方法」**

- 错题详情、练习、复习、试卷的解析区域新增「生成3种解题方法」入口，不改变原有布局
- 点击后由服务端按来源读取题目、答案与知识范围：错题 / 练习 / 试卷按 id 取库内权威数据（含原错题的学科、年级、题型与知识点）；尚未入库的生成题可带原错题 id 对齐范围，避免答案对不上题目或知识超纲
- 三种方法固定标签：【重点推荐方法】【一般方法】【基本方法】；【重点推荐方法】同时满足「效率高」与「技巧高超」，【一般方法】为常规可行思路，【基本方法】为最基础通用的解法
- 每种方法的步骤按**高考阅卷标准**写全：必要的文字说明、每步依据、推导与计算过程、最终结论都不能省略；允许标注关键步骤，但不能只有关键步骤或跳步
- 结果覆盖原解析展示，可一键「返回原解析」；生成结果不写库，不影响已保存的解析
- 生成结果缓存在**本机 localStorage**：返回原解析后可再次「查看已生成的 3 种解法」，不必重复调用 AI；题目文字改动后缓存键变化，不会显示旧题解法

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

import { generateFieldLanguageInstruction, LATEX_RULES } from './shared';

/** 「整理对话」的系统提示词：把老师讲解的对话整理成结构化笔记 */
export function generateBoardSummaryPrompt(language: 'zh' | 'en'): string {
  const langInstruction = generateFieldLanguageInstruction(language);
  return `【角色】你是一位帮学生整理思路的老师。学生和你在「老师讲解」里讨论了一道题。

【任务】把 data.conversation 这段对话整理成一份清晰的笔记，帮助学生继续往下做。不要重新讲整道题。

【输出结构】（Markdown，小标题固定）
## 讨论到哪一步
- 已明确的条件、已完成的推导

## 卡住/不清楚的地方
- 指出讨论中含糊、跳步或可能有误的地方

## 下一步建议
- 1~3 条具体的下一步动作

【要求】
- 只基于 data.conversation 整理；不要编造对话里没有的内容。
- 保留对话中使用的符号与公式（LaTeX）。
- 篇幅 150~300 字，条目化。
- 若对话内容很少，直接说明「对话内容较少」，并给一条起步建议。
- 只输出正文，不要 JSON。

${LATEX_RULES}

${langInstruction}`;
}

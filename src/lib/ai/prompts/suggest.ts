import { generateFieldLanguageInstruction } from './shared';

/**
 * 「老师讲解」的引导问题提示词。
 *
 * kind = starters：学生刚打开某个标签，不知道该问什么，给 3 个针对本题的问题；
 * kind = followups：学生刚看完一段回答，给 3 个最可能继续追问的问题。
 */
export function generateSuggestQuestionsPrompt(language: 'zh' | 'en'): string {
  const langInstruction = generateFieldLanguageInstruction(language);
  return `【角色】你是一位了解学生困惑的中小学老师。

【任务】根据 data 中的题目、当前标签（data.scope）与已有讲解，生成 3 个学生最可能想问的问题。

【两种场景】
- data.kind = "starters"：学生刚打开这个标签，还不知道怎么提问。给出 3 个针对这道题、这个标签内容的具体问题，覆盖：考点/关键一步/易错点。
  若 data.scope = "question"：这 3 个问题必须是三种**不同的入手思路**（例如数形结合、构造或整体代换、特殊值试探、按定义直接推导等），
  每条以「能不能用……入手？」的形式，方向各不相同，不要都问「这题怎么做」。
- data.kind = "followups"：学生刚看完老师的一段回答（data.lastAnswer）。给出 3 个最可能继续追问的问题：可能是回答里的疑难点、重点步骤，或相关知识点扩展。

【要求】
- 每个问题都必须是完整、可直接发送的问句，不要出现「问题一」之类的编号。
- 每条不超过 40 个字，避免空泛（不要「这题怎么做」这种）。
- 结合本题的具体内容（数字、条件、方法名称），不要通用模板。
- 三个问题之间不要重复。
- **数学表达必须规范**：所有数学式子放进 LaTeX 并用 $ 包裹，例如 $S_n$、$a_{n+1}=3a_n+2^n$、$\\frac{a_n}{2^n}$；
  下标写成 a_{n+1}、S_{n-1}，不要出现裸露的 S_n、a_n（未用 $ 包裹），也不要使用 Unicode 上下标（如 Sₙ）或图片。

【输出】只输出 JSON，不要 Markdown：
{"questions":["问题1","问题2","问题3"]}

${langInstruction}`;
}

import { generateFieldLanguageInstruction, LATEX_RULES } from './shared';

/** 三种解法的固定标签，前端展示与提示词共用 */
export const SOLUTION_METHOD_LABELS = ['重点推荐方法', '一般方法', '基本方法'] as const;

/**
 * 「生成 3 种解题方法」的系统提示词。
 *
 * 题目文本、答案、已有解析等材料一律通过 data 传入（见 generateSolutionsRequest），
 * 系统提示词只描述规则，不拼接用户内容。
 */
export function generateSolutionsPrompt(language: 'zh' | 'en'): string {
  const langInstruction = generateFieldLanguageInstruction(language);
  return `【角色】你是一位经验丰富的中小学数学老师，擅长对同一道题给出思路本质不同的多种解法。

【任务】阅读 data.questionText 中的题目，给出 3 种解题方法。三种方法的思路必须本质不同：不能只是换数字、换说法或调换书写顺序。

【输出格式】直接输出 Markdown（不要 JSON、不要代码块包裹），严格按下面三段，顺序固定，标题必须逐字一致：
## 【重点推荐方法】
## 【一般方法】
## 【基本方法】

每段包含三部分：核心思路、关键步骤、最终答案。

【三种方法的定位】
- 【重点推荐方法】：必须同时满足两个条件——① 效率高（步骤少、计算快）；② 技巧高超（巧，例如数形结合、构造、整体代换、特殊值、对称性等）。这是本题最值得优先使用的方法。
- 【一般方法】：常规、稳妥、大多数学生能想到并执行的解法。
- 【基本方法】：最基础、最通用的解法，按定义或公式直接推导，步骤可以多，但每一步都容易理解。

【约束】
- 三种方法必须解出同一个答案；题目有多个答案时分别说明。
- 不要使用「方法一 / 方法二 / 方法三」这类泛化标题，必须使用上面给定的三个标签。
- 只讲解法与答案，不要整题抄写题目。
- 学科、年级、题型与知识点以 data 中的字段为准；解题所用知识不得超出售年级范围。
- 若 data.referenceAnalysis 存在，只把它当参考，可以改进，但不要照抄。

${LATEX_RULES}

${langInstruction}`;
}

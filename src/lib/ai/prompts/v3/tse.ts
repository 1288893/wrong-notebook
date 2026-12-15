/**
 * V3.0 策略库与 TSE 分析提示词。
 * 策略库以数据结构存在（可按学科/题型筛选），不把全部策略塞进每一轮讲解提示词。
 */

export interface StrategyDefinition {
    category: '基础分析' | '关系转化' | '函数方程' | '几何图形' | '逻辑推理' | '构造创新';
    name: string;
    /** 适用条件：满足才值得选 */
    appliesWhen: string;
    /** 前置知识 */
    prerequisites: string;
    /** 局限/风险 */
    risk: string;
}

export const STRATEGY_LIBRARY: StrategyDefinition[] = [
    // A. 基础分析
    { category: '基础分析', name: '公式应用', appliesWhen: '题目可直接套用定义或公式，条件与结论形式一致', prerequisites: '相关公式与定义', risk: '公式记错或忽略使用条件' },
    { category: '基础分析', name: '定义与性质分析', appliesWhen: '涉及概念辨析、充要条件或性质判断', prerequisites: '定义、充要条件', risk: '定义域/范围遗漏' },
    { category: '基础分析', name: '恒等变形', appliesWhen: '表达式结构复杂但可通过代数变形化简', prerequisites: '因式分解、配方、通分', risk: '变形不等价' },
    { category: '基础分析', name: '方程求解', appliesWhen: '条件可整理为方程(组)', prerequisites: '方程同解变形', risk: '增根/失根' },
    { category: '基础分析', name: '基本不等式', appliesWhen: '出现和积结构、最值问题且满足正/定/等号条件', prerequisites: '均值不等式及取等条件', risk: '取等条件不满足' },
    { category: '基础分析', name: '特殊值代入', appliesWhen: '选择/填空或需要快速排除、验证', prerequisites: '定义域内取值', risk: '以特例代替证明' },

    // B. 关系转化
    { category: '关系转化', name: '整体代换', appliesWhen: '若干项以整体形式反复出现', prerequisites: '换元范围', risk: '新变量范围未限制' },
    { category: '关系转化', name: '换元法', appliesWhen: '局部结构复杂、可统一为新变量', prerequisites: '等价替换、范围传递', risk: '换元后范围丢失' },
    { category: '关系转化', name: '消元法', appliesWhen: '多变量约束，目标只含部分变量', prerequisites: '变量代换与范围', risk: '消元后定义域变化' },
    { category: '关系转化', name: '参数分离', appliesWhen: '含参恒成立/有解问题', prerequisites: '函数最值或值域', risk: '分离时未讨论系数符号' },
    { category: '关系转化', name: '等价转化', appliesWhen: '原命题不易直接处理', prerequisites: '充要条件', risk: '只做了必要/充分一方' },
    { category: '关系转化', name: '降维处理', appliesWhen: '高次、多元或几何维度过高', prerequisites: '降维后信息保留', risk: '降维丢失约束' },

    // C. 函数与方程
    { category: '函数方程', name: '构造辅助函数', appliesWhen: '不等式/方程可化为函数值比较', prerequisites: '函数单调性、最值', risk: '构造的函数与目标不等价' },
    { category: '函数方程', name: '导数分析', appliesWhen: '函数单调性、极值、零点问题', prerequisites: '求导与符号判断', risk: '定义域/端点漏讨论' },
    { category: '函数方程', name: '单调性与最值', appliesWhen: '需要比较大小或求范围', prerequisites: '单调性判定', risk: '区间划分错误' },
    { category: '函数方程', name: '零点分析', appliesWhen: '方程根的个数/分布', prerequisites: '零点存在定理、图像', risk: '端点与重根遗漏' },
    { category: '函数方程', name: '参数与图像', appliesWhen: '含参问题需要直观判断', prerequisites: '函数图像变换', risk: '图像示意代替证明' },

    // D. 几何与图形
    { category: '几何图形', name: '数形结合', appliesWhen: '代数式有明显几何意义', prerequisites: '坐标/图形对应关系', risk: '图形特殊化导致漏解' },
    { category: '几何图形', name: '坐标化', appliesWhen: '几何关系复杂、适合解析计算', prerequisites: '坐标系与方程', risk: '计算量大' },
    { category: '几何图形', name: '向量化', appliesWhen: '平行/垂直/长度/夹角关系', prerequisites: '向量运算', risk: '方向与共线讨论' },
    { category: '几何图形', name: '几何性质转化', appliesWhen: '可利用定理直接建立关系', prerequisites: '平面/立体几何定理', risk: '辅助线不当' },
    { category: '几何图形', name: '对称与特殊位置', appliesWhen: '图形具备对称性、可先猜后证', prerequisites: '对称性质', risk: '把特殊情形当一般结论' },

    // E. 逻辑推理
    { category: '逻辑推理', name: '正向推导', appliesWhen: '条件充分、目标明确', prerequisites: '因果链完整', risk: '跳步' },
    { category: '逻辑推理', name: '目标反推', appliesWhen: '目标结构简单但正向无头绪', prerequisites: '必要/充分条件区分', risk: '反推当证明' },
    { category: '逻辑推理', name: '分类讨论', appliesWhen: '含参、绝对值、位置关系不确定', prerequisites: '分类标准互斥且完备', risk: '漏类/重复' },
    { category: '逻辑推理', name: '反证法', appliesWhen: '否定结论更易导出矛盾', prerequisites: '命题否定形式', risk: '否定写错' },
    { category: '逻辑推理', name: '归纳与猜想', appliesWhen: '数列、规律探索题', prerequisites: '数学归纳法', risk: '只猜不证' },

    // F. 构造与创新
    { category: '构造创新', name: '构造数列', appliesWhen: '递推关系可化为等差/等比', prerequisites: '递推变形', risk: '构造目标不明确' },
    { category: '构造创新', name: '构造不等式', appliesWhen: '需要放缩或比较', prerequisites: '不等式性质、取等条件', risk: '放缩过度' },
    { category: '构造创新', name: '构造几何模型', appliesWhen: '代数问题有几何解释', prerequisites: '几何定理', risk: '模型与原题不等价' },
    { category: '构造创新', name: '极端情况分析', appliesWhen: '需要先猜结论或检验', prerequisites: '极端取值合理性', risk: '极端值不合法' },
    { category: '构造创新', name: '特殊到一般', appliesWhen: '规律型、探索型问题', prerequisites: '推广与证明', risk: '以偏概全' },
];

const KNOWLEDGE_MODULES = '集合与逻辑、函数、导数、三角函数、解三角形、数列、平面向量、立体几何、解析几何、概率与统计、不等式、复数、综合应用与探究';

const STRATEGY_CATEGORIES = ['基础分析', '关系转化', '函数方程', '几何图形', '逻辑推理', '构造创新'] as const;

/** 把策略库压缩成提示词可用的清单：名称 + 适用条件 */
function strategyLibrarySummary(): string {
  return STRATEGY_CATEGORIES.map((category) =>
    `${category}：${STRATEGY_LIBRARY.filter((item) => item.category === category)
      .map((item) => `${item.name}（${item.appliesWhen}）`)
      .join('；')}`
  ).join('\n');
}

/** TSE 分析提示词：只输出结构化 JSON，不展示内部思维链 */
export function generateTutorAnalysisPrompt(language: 'zh' | 'en'): string {
  const lang = language === 'en'
    ? 'Write all explanatory text in English; keep formulas in LaTeX.'
    : '所有说明文字用中文，公式用 LaTeX（$...$）。';
  return `【角色】你是高中数学教研员，负责在讲题前做结构化教学分析（TSE）。

【任务】对 data.questionText 做分析，只输出一个 JSON 对象。不要输出 JSON 之外的文字，不要展示你的内部推理过程，只给出可解释的判断结论。

【知识模块】只能从以下选择：${KNOWLEDGE_MODULES}。

【策略库参考（按题目实际情况选择，不要生搬硬套；策略可组合）】
${strategyLibrarySummary()}

【分析要求】
1. problem：主要考点（1~4 个，不能只看关键词）、题型、最终目标、关键条件（不超过 8 条）、前置知识。
2. diagnosis：从知识、结构、思维、运算四个维度各给 1~5 难度；再指出真正的思维障碍（如：突破口识别困难/条件关联困难/策略选择困难/推理困难/计算困难/知识缺失），一道题可以知识难度低但思维难度高。
3. breakthrough：指出最有价值的一个条件，并解释为什么它能连接目标（必须解释原因，不能只说“用某公式”）。
4. conditionLinks：条件之间可以如何组合/转化（至少 1 条），并指出暂未用上的条件。
5. reverseAnalysis：从目标出发需要什么关系、还缺什么桥梁；区分必要/充分/等价（用文字说明）。
6. candidates：生成 2~4 个候选策略（不足 3 个不必凑数），每个必须说明：为什么考虑、利用哪些条件、能解决什么、前置要求、可能困难；category 取：基础分析/关系转化/函数方程/几何图形/逻辑推理/构造创新。
7. 给每个候选打分（0~100），参考权重：条件匹配 30%、推理严谨 25%、简洁 20%、计算量 15%、迁移价值 10%。数学正确性是硬门槛，错误方法直接淘汰（不要放进 candidates）。
8. selectedStrategy：推荐主解法、推荐理由、备选方法；如有不推荐的重要方法，写明原因。
9. route：把主解法组织成 2~8 步路线，每步写清：当前目标、所需条件、使用方法、中间结论。
10. teachingFocus：按实际障碍列出 1~4 个教学重点（例如“关键条件与目标的联系”“分类讨论的完备性”）。
11. validation：列出本题易错/需检查的点（定义域、参数范围、分类、等价性、增根等），以及如何验证最终答案。
12. transfer：本题可迁移的核心思想，以及可以怎样改动条件形成新题。

【结构】严格按以下 JSON：
{"problem":{"knowledgeModules":["..."],"problemType":"...","target":"...","conditions":["..."],"prerequisites":["..."]},"diagnosis":{"knowledge":1,"structure":1,"thinking":1,"calculation":1,"mainObstacle":"..."},"breakthrough":{"condition":"...","reason":"..."},"conditionLinks":["..."],"reverseAnalysis":{"goal":"...","needs":"...","bridge":"..."},"candidates":[{"name":"...","category":"基础分析","why":"...","uses":"...","requires":"...","risk":"...","score":85}],"selectedStrategy":{"name":"...","reason":"...","alternative":"...","rejected":"..."},"route":[{"step":1,"goal":"...","condition":"...","method":"...","conclusion":"..."}],"teachingFocus":["..."],"validation":{"risks":["..."],"answerCheck":"..."},"transfer":{"coreIdea":"...","conditionChange":"..."}}

【约束】
- 不编造题目条件；题目条件不足或存在歧义时，在 validation.risks 中明确指出。
- 抠准题面用词：写“函数 $f(x)=ax^2+bx+c$”不等于“二次函数”，不得擅自假设 $a\\ne 0$ 或补充顶点、对称轴、另一个点等未给条件；若题目只说“函数”，条件不足要在 risks 说明。
- 推理必须严谨；不要为了凑多解而推荐不可行的方法。
- 不要输出内部分析过程的逐字推理（不要 chain-of-thought），只要结论与依据。

${lang}`;
}

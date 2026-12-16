// Re-export the Zod-validated type from schema.ts
export type { ParsedQuestionFromSchema as ParsedQuestion } from './schema';
import type { ParsedQuestionFromSchema } from './schema';

// Import and re-export MistakeStatus from the single source of truth
import type { MistakeStatus } from '@/lib/question/mistake-status';
import type { CustomQuestionTypeInfo } from '@/lib/question/custom-question-type';
import type { NarrationSegment } from '../svg-animation';
import type { ThinkingLevel } from './thinking-level';
export type { MistakeStatus };

export type DifficultyLevel = 'easy' | 'medium' | 'hard' | 'harder';

/** 年级数字：1-6 小学，7-9 初中，10-12 高中 */
export type GradeLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;

export interface ReanswerQuestionResult {
    gradeSemester?: string | null;
    answerText: string;
    analysis: string;
    knowledgePoints: string[];
    wrongAnswerText: string;
    mistakeAnalysis: string;
    mistakeStatus: MistakeStatus;
    subject?: string; // AI 判断的学科，自定义模板未输出时为空
    difficultyStars?: number | null; // AI 评定的难度星级 1~5，未输出时为空
    questionType?: string | null; // AI 判断的题型（内置 key 或 custom_N），未输出或无法识别时为空
}

/** 重新解题时用于选择题型专属讲解规则的受控上下文。 */
export interface ReanswerContext {
    questionType?: string | null;
    knowledgePoints?: readonly string[];
    /** 用户自定义题型：匹配当前题型时使用其讲解说明 */
    customQuestionTypes?: readonly CustomQuestionTypeInfo[];
}

/** 「生成 3 种解题方法」的结果：一段 Markdown，含三个固定标签的小节 */
export interface SolutionsResult {
    methods: string;
}

/** 讲题模式的一轮输入：题目上下文 + 历史 + 学生这一轮的话 */
/** 老师讲解的范围：题目 / 参考答案 / 解析 / 三种解题方法 */
export type TutorScope = 'question' | 'answer' | 'analysis' | 'solutions';

import type { TutorAnalysis, TeachingDifficulty } from './tutor-analysis';
import type { TutorVerifyInput, TutorVerifyResult } from './tutor-verify';

export interface TutorReplyInput {
    /** 本轮讲解范围，决定提示词侧重 */
    scope: TutorScope;
    /** full = 完整讲解；hint = 只给提示不给答案 */
    mode: 'full' | 'hint';
    language: 'zh' | 'en';
    questionText: string;
    answerText?: string | null;
    analysis?: string | null;
    subject?: string | null;
    gradeSemester?: string | null;
    questionType?: string | null;
    knowledgePoints?: readonly string[];
    history?: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>;
    message: string;
    /** V3：结构化的教学分析（TSE），有则按分析组织讲解 */
    tutorAnalysis?: TutorAnalysis | null;
    /** V3：当前提示等级 1~5（苏格拉底模式） */
    hintLevel?: number;
    /** V3：教学深度 */
    teachingDifficulty?: TeachingDifficulty;
    /** V3：跨模式共享的教学进度 */
    progress?: { completedSteps: string[]; currentObstacle: string; failedAttempts?: string[] } | null;
}

/** V3：TSE 分析输入 */
export interface TutorAnalysisInput {
    language: 'zh' | 'en';
    questionText: string;
    answerText?: string | null;
    analysis?: string | null;
    gradeSemester?: string | null;
    subject?: string | null;
    questionType?: string | null;
    knowledgePoints?: readonly string[];
}

/** 「老师讲解」的引导问题输入 */
export interface TutorSuggestInput {
    scope: TutorScope;
    /** starters = 打开面板时的开场问题；followups = 回答后的追问 */
    kind: 'starters' | 'followups';
    language: 'zh' | 'en';
    questionText: string;
    answerText?: string | null;
    analysis?: string | null;
    /** followups 时：老师刚才那段回答 */
    lastAnswer?: string | null;
    subject?: string | null;
    gradeSemester?: string | null;
}

/** 「整理对话」输入：把当前老师讲解的对话整理成结构化笔记 */
export interface BoardSummaryInput {
    language: 'zh' | 'en';
    /** 对话全文（「学生：…」「老师：…」逐行） */
    conversation: string;
    questionText: string;
    scope: TutorScope;
    gradeSemester?: string | null;
}

/** 手写作答判分输入 */
export interface HandwritingGradeInput {
    language: 'zh' | 'en';
    questionText: string;
    answerText: string;
    analysis?: string | null;
    gradeSemester?: string | null;
    subject?: string | null;
    questionType?: string | null;
    /** 题目总分提示（题型默认分或家长设置）；为空时由 AI 估计 */
    maxScoreHint?: number | null;
    /** 手写图片（base64，不带 data: 前缀）；提供 transcriptOverride 时可为空 */
    imageBase64?: string;
    /** 学生编辑后的识别文字：提供时不再 OCR，直接按这段文字判分 */
    transcriptOverride?: string | null;
}

/** 手写白板转文字（老师讲解里手写提问） */
export interface HandwritingTranscribeInput {
    language: 'zh' | 'en';
    imageBase64: string;
}

/** 手写作答识别结果 */
export interface HandwritingResult {
    transcript: string;
    maxScore: number | null;
    score: number | null;
    steps: Array<{ index: number; content: string; score: number; maxScore: number; comment: string }>;
    summary: string | null;
    /** true = 只识别到文字，判分失败，需用户手动判定 */
    fallback: boolean;
}

/** 「针对选中的这一步详细讲」的输入：题目上下文 + 选中片段 */
export interface ExplainStepInput {
    language: 'zh' | 'en';
    questionText: string;
    answerText?: string | null;
    analysis?: string | null;
    /** 学生选中的那一小段（解析或讲解里的某一步） */
    selectedText: string;
    subject?: string | null;
    gradeSemester?: string | null;
    knowledgePoints?: readonly string[];
}

export type { FigureResult } from './schema';
export type { LatexFixInput, LatexFixResult } from './latex-fix';
export type { TextFixInput, TextFixResult } from './text-fix';
import type { LatexFixInput, LatexFixResult } from './latex-fix';
import type { FigureResult } from './schema';
export type { QuestionSplitInput, QuestionSplitResult, SplitQuestion } from './question-split';
import type { QuestionSplitInput, QuestionSplitResult } from './question-split';
import type { TextFixInput, TextFixResult } from './text-fix';

export interface GeogebraAnalysisResult {
    suitable: boolean;
    commands: string[];
    description: string;
}

export type PracticeResult = 'correct' | 'wrong' | 'not_attempted';

export interface MasteryHistoryEntry {
    date: string;            // ISO 时间
    difficulty: DifficultyLevel | string | null;
    result: PracticeResult;
    source: 'practice' | 'exam' | string;
}

export interface MasteryEvaluationInput {
    /** 本次评估的 UTC 时间；未提供时按请求时间评估。 */
    evaluatedAt?: string;
    questionText: string;
    knowledgePoints: string[];
    mistakeStatus?: string | null;
    history: MasteryHistoryEntry[];
    ruleProbability: number; // 0~1，规则公式的参考值
    language?: 'zh' | 'en';
}

export interface AnswerGradingInput {
    questionText: string;
    answerText: string;
    analysis?: string | null;
    userAnswer: string;
    language?: 'zh' | 'en';
}

export interface AnswerGradingResult {
    correct: boolean;
    /** 一句话说明判定依据 */
    reason: string;
}

/** 试卷逐题批改的判定结果 */
export type ExamGradingVerdict = 'correct' | 'partial' | 'wrong';

/** 多小问题目中的一个小问，index 从 1 开始 */
export interface ExamSubQuestionGradingInput {
    index: number;
    questionText: string;
    answerText: string;
    /** 学生在该小问上的作答文字（未 OCR 时为空，由作答图判定） */
    studentAnswerText?: string | null;
}

/** 试卷逐题批改输入：作答图或文字至少提供一项 */
export interface ExamAnswerGradingInput {
    questionText: string;
    answerText: string;
    analysis?: string | null;
    /** 题型名称（选择题/填空题/解答题等）；为空时按通用规则判定 */
    questionType?: string | null;
    /** 切出的作答区域图片（base64，不含 data URI 前缀） */
    imageBase64?: string | null;
    mimeType?: string;
    /** 已 OCR 或人工录入的作答文字 */
    studentAnswerText?: string | null;
    /** 多小问逐问作答；为空时按整题判定 */
    subQuestions?: readonly ExamSubQuestionGradingInput[] | null;
    language?: 'zh' | 'en';
}

export interface ExamSubQuestionGradingResult {
    index: number;
    verdict: ExamGradingVerdict;
    /** 该小问得分百分比 0~100 */
    score: number;
    comment: string;
}

export interface ExamAnswerGradingResult {
    verdict: ExamGradingVerdict;
    /** 整题得分百分比 0~100（多小问时为各问综合） */
    score: number;
    comment: string;
    /** 多小问逐问结果；单小问或整题判定时为空数组 */
    subResults: ExamSubQuestionGradingResult[];
}

export interface MasteryEvaluationResult {
    probability: number; // 0~1
    reason: string;
}

export interface TagSuggestionInput {
    questionText: string;
    answerText?: string | null;
    analysis?: string | null;         // 解答过程
    wrongAnswerText?: string | null;  // 学生作答
    mistakeAnalysis?: string | null;  // 错因分析
    subject: string;          // 中文学科名，如「数学」
    allowedTags: string[];    // 可选知识点（标签库中的精确名称）
    gradeSemester?: string | null;
    /** 该学段没有内置课程知识点：允许 AI 自行命名，allowedTags 仅供优先复用 */
    allowCustom?: boolean;
    /** 用户自定义题型：提示词会带上名称与说明，AI 可输出对应 key */
    customQuestionTypes?: readonly CustomQuestionTypeInfo[];
    /** 多小问题目：逐问选择知识点，整题 tags 仍作为汇总 */
    subQuestions?: readonly { index: number; stem: string; answer: string }[];
}

export type { TagSuggestionResult } from './schema';
import type { TagSuggestionResult } from './schema';

/** 交给 AI 的候选知识点：来自错题本的学段 + 学科，AI 只能从中选择 */
export interface CandidateTags {
    subjectName: string;   // 中文学科名，如「数学」
    tags: string[];
    /** 该学段没有内置课程知识点（如大学）：允许 AI 自行命名，tags 中的已有标签仅供优先复用 */
    allowCustom?: boolean;
}

export interface AIService {
    /** 只识别年级学期，用于直接录入或外部识别结果缺少年级的情况。 */
    recognizeGrade(questionText: string): Promise<string | null>;
    analyzeImage(imageBase64: string, mimeType?: string, language?: 'zh' | 'en', grade?: GradeLevel | null, subject?: string | null, gradeSemester?: string | null, candidateTags?: CandidateTags, referenceText?: string | null, customQuestionTypes?: readonly CustomQuestionTypeInfo[]): Promise<ParsedQuestionFromSchema>;
    /** originalFigureSvg：原题的 SVG 配图，新题需要配图时据此重新绘制；questionType：新题必须保持的题型；tier：V3 变式层次 */
    generateSimilarQuestion(originalQuestion: string, knowledgePoints: string[], language?: 'zh' | 'en', difficulty?: DifficultyLevel, gradeSemester?: string | null, originalFigureSvg?: string | null, questionType?: string | null, tier?: 'basic' | 'condition' | 'comprehensive'): Promise<ParsedQuestionFromSchema>;
    /** 根据题目图片单独重绘配图 */
    generateFigureSvg(imageBase64: string, mimeType: string, questionText?: string | null): Promise<FigureResult>;
    /** 为解析生成配图：解析无需用图说明时 figureSvg 为 null */
    generateAnalysisFigure(questionText: string, analysis: string, figureSvg?: string | null): Promise<FigureResult>;
    reanswerQuestion(questionText: string, language?: 'zh' | 'en', subject?: string | null, imageBase64?: string, gradeSemester?: string | null, candidateTags?: CandidateTags, context?: ReanswerContext): Promise<ReanswerQuestionResult>;
    /** 针对同一道题生成 3 种思路本质不同的解题方法（只输出内容，不写库） */
    solveWithThreeMethods(questionText: string, language?: 'zh' | 'en', subject?: string | null, imageBase64?: string, gradeSemester?: string | null, context?: ReanswerContext): Promise<SolutionsResult>;
    /** 讲题模式的一轮回答：带题目上下文与历史对话 */
    tutorReply(input: TutorReplyInput): Promise<string>;
    /** 只讲解答析里被选中的某一步（不重讲整题） */
    explainStep(input: ExplainStepInput): Promise<string>;
    /** 生成 3 个引导问题（开场或追问） */
    suggestTutorQuestions(input: TutorSuggestInput): Promise<string[]>;
    /** 把白板上的草稿整理成结构化笔记 */
    summarizeBoard(input: BoardSummaryInput): Promise<string>;
    /** 手写作答：识别步骤并按评分点判分（失败时回退为只识别文字） */
    gradeHandwriting(input: HandwritingGradeInput): Promise<HandwritingResult>;
    /** V3：讲题前的结构化教学分析（TSE），失败返回 null 由上层降级 */
    analyzeTutorProblem(input: TutorAnalysisInput): Promise<TutorAnalysis | null>;
    /** V3：独立校验一段讲解的数学正确性，失败返回 null */
    verifyTutorSolution(input: TutorVerifyInput): Promise<TutorVerifyResult | null>;
    /** 手写白板转文字（老师讲解里手写提问），失败返回 null */
    transcribeHandwriting(input: HandwritingTranscribeInput): Promise<string | null>;
    analyzeForGeogebra(questionText: string, answerText: string, analysis: string, previousErrors?: string): Promise<GeogebraAnalysisResult>;
    /** 只修复各字段中的 LaTeX 语法，返回 AI 修复后的字段内容 */
    fixLatex(input: LatexFixInput): Promise<LatexFixResult>;
    /** 生成 SVG 动画讲解（已净化），无有效 SVG 时返回 null；figureSvg 为题目配图，language 决定动画中文字的语言 */
    generateSvgAnimation(questionText: string, answerText: string, analysis: string, figureSvg?: string | null, language?: 'zh' | 'en'): Promise<string | null>;
    /** 为已有的 SVG 动画补写语音讲解稿（画面不变），无有效讲解稿时返回 null；language 决定讲解的语言 */
    generateSvgNarration(questionText: string, answerText: string, analysis: string, svgAnimation: string, language?: 'zh' | 'en'): Promise<NarrationSegment[] | null>;
    evaluateMastery(input: MasteryEvaluationInput): Promise<MasteryEvaluationResult>;
    /** 对照标准答案判定学生答案是否正确 */
    gradeAnswer(input: AnswerGradingInput): Promise<AnswerGradingResult>;
    /** 试卷逐题批改：按作答图/文字给出 correct/partial/wrong、得分建议与评语，多小问逐问判定 */
    gradeExamAnswer(input: ExamAnswerGradingInput): Promise<ExamAnswerGradingResult>;
    /** 从标签库中选知识点，并评定难度星级 */
    suggestKnowledgeTags(input: TagSuggestionInput): Promise<TagSuggestionResult>;
    /** 把多题文字（按行号）或一张多题图片分成独立的题目；图片分题必须把图片随请求发给模型 */
    splitQuestions(input: QuestionSplitInput): Promise<QuestionSplitResult>;
    /** 修正题目文字：删去混入的草稿、修正 OCR 错字，数字和算式保持原样 */
    fixQuestionText(input: TextFixInput): Promise<TextFixResult>;
}

export interface AIConfig {
    apiKey?: string;
    /** 以 Authorization: Bearer 发送的令牌（OAuth 登录的渠道），仅 Anthropic 兼容接口使用 */
    authToken?: string;
    baseUrl?: string;
    model?: string;
    /** 思考等级：按渠道接口格式发送；空表示沿用服务端默认行为 */
    thinkingLevel?: ThinkingLevel;
    /** 附加请求头（兼容接口要求客户端标识时使用，如 MiniMax Code） */
    headers?: Record<string, string>;
    // Azure OpenAI 特有字段
    azureDeployment?: string;   // Azure 部署名称
    azureApiVersion?: string;   // API 版本 (如 2024-02-15-preview)
}

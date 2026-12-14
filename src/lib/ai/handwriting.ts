import { z } from 'zod';

/** 分步判分里的一个评分点 */
export interface HandwritingStep {
    index: number;
    content: string;
    score: number;
    maxScore: number;
    comment: string;
}

export interface HandwritingGradeResult {
    transcript: string;
    maxScore: number | null;
    score: number | null;
    steps: HandwritingStep[];
    summary: string | null;
    /** true 表示重试 3 次仍无法判分，只拿到了识别文字，交由用户手动判分 */
    fallback: boolean;
}

const stepSchema = z.object({
    index: z.number().optional(),
    content: z.string().min(1),
    score: z.number(),
    maxScore: z.number(),
    comment: z.string().optional(),
});

const gradeSchema = z.object({
    transcript: z.string().min(1),
    maxScore: z.number(),
    score: z.number(),
    steps: z.array(stepSchema).min(1),
    summary: z.string().optional(),
});

/** 只识别文字（判分失败后的回退） */
const transcriptSchema = z.object({
    transcript: z.string().min(1),
});

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

const DOUBLE_ESCAPED_COMMAND = /(?<!\\)\\\\(?=(?:frac|dfrac|tfrac|sqrt|times|div|cdot|pm|eq|leq?|geq?|neq?|approx|equiv|in|notin|subset|subseteq|cup|cap|sum|prod|int|lim|log|ln|sin|cos|tan|text|mathrm|mathbf|vec|overrightarrow|overline|alpha|beta|gamma|delta|theta|lambda|mu|sigma|omega|pi|angle|triangle|because|therefore|ldots|cdots|left|right|begin|end)(?![a-zA-Z]))/g;

/**
 * 规范识别文字里的公式写法：
 * - \( ... \) → $...$，\[ ... \] → $$...$$
 * - 去掉模型偶发的二次转义 \\frac → \frac
 * 这样输入框预览与发给老师的内容都能按 LaTeX 渲染。
 */
export function normalizeTranscriptMath(text: string): string {
    return text
        .replace(/\\\[([\s\S]*?)\\\]/g, (_, inner: string) => `$$${inner.trim()}$$`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_, inner: string) => `$${inner.trim()}$`)
        .replace(DOUBLE_ESCAPED_COMMAND, '\\');
}

/** 规范分步得分：每步不超过上限，总分不超过满分 */
export function normalizeHandwritingGrade(raw: unknown): HandwritingGradeResult | null {
    const parsed = gradeSchema.safeParse(raw);
    if (!parsed.success) return null;
    const data = parsed.data;

    const steps: HandwritingStep[] = data.steps.map((step, index) => {
        const maxScore = clamp(Math.round(step.maxScore * 2) / 2, 0, 100);
        return {
            index: step.index ?? index + 1,
            content: step.content.trim(),
            maxScore,
            score: clamp(Math.round(step.score * 2) / 2, 0, maxScore),
            comment: step.comment?.trim() ?? '',
        };
    });

    const stepMax = steps.reduce((sum, step) => sum + step.maxScore, 0);
    const maxScore = clamp(Math.round(data.maxScore), 1, 100);
    // 评分点合计必须等于满分；差值并入最后一步，避免模型分数对不上
    if (steps.length > 0 && stepMax !== maxScore) {
        const last = steps[steps.length - 1];
        const adjust = maxScore - stepMax;
        last.maxScore = clamp(last.maxScore + adjust, 0, 100);
        last.score = clamp(last.score, 0, last.maxScore);
    }
    const total = clamp(
        Math.round(steps.reduce((sum, step) => sum + step.score, 0) * 2) / 2,
        0,
        maxScore,
    );

    return {
        transcript: normalizeTranscriptMath(data.transcript.trim()),
        maxScore,
        score: total,
        steps: steps.map((step) => ({ ...step, content: normalizeTranscriptMath(step.content), comment: normalizeTranscriptMath(step.comment) })),
        summary: data.summary?.trim() ?? null,
        fallback: false,
    };
}

/** 解析「只识别文字」的回退结果 */
export function normalizeTranscriptOnly(raw: unknown): HandwritingGradeResult | null {
    const parsed = transcriptSchema.safeParse(raw);
    if (!parsed.success) return null;
    return {
        transcript: normalizeTranscriptMath(parsed.data.transcript.trim()),
        maxScore: null,
        score: null,
        steps: [],
        summary: null,
        fallback: true,
    };
}

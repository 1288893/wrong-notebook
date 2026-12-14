import { z } from 'zod';

/** V3：独立质量校验输入 */
export interface TutorVerifyInput {
    language: 'zh' | 'en';
    questionText: string;
    answerText?: string | null;
    analysis?: string | null;
    /** 被校验的讲解/解答正文 */
    explanation: string;
    gradeSemester?: string | null;
}

/** V3：质量校验结果 */
export interface TutorVerifyResult {
    verdict: 'pass' | 'issues';
    issues: string[];
    suggestions: string[];
    summary: string;
}

const verifySchema = z.object({
    verdict: z.enum(['pass', 'issues']),
    issues: z.array(z.string().trim().min(1).max(500)).max(8).optional().default([]),
    suggestions: z.array(z.string().trim().min(1).max(500)).max(8).optional().default([]),
    summary: z.string().trim().max(600).optional().default(''),
});

/** 规范化校验结果；结构非法返回 null */
export function normalizeTutorVerify(raw: unknown): TutorVerifyResult | null {
    const parsed = verifySchema.safeParse(raw);
    if (!parsed.success) return null;
    const data = parsed.data;
    // verdict=pass 时不应带问题清单，避免自相矛盾
    if (data.verdict === 'pass' && data.issues.length > 0) {
        return {
            verdict: 'issues',
            issues: data.issues.slice(0, 8),
            suggestions: data.suggestions.slice(0, 8),
            summary: data.summary || '校验发现需要核对的地方。',
        };
    }
    return {
        verdict: data.verdict,
        issues: data.issues.slice(0, 8),
        suggestions: data.suggestions.slice(0, 8),
        summary: data.summary,
    };
}

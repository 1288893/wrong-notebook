import { z } from 'zod';
import type { TutorScope } from './types';

/**
 * V3.0 结构化教学分析（TSE）。
 * 生成一次、缓存复用；不含模型内部思维链，只保留可解释的判断依据。
 */
export interface TutorAnalysis {
    problem: {
        knowledgeModules: string[];
        problemType: string;
        target: string;
        conditions: string[];
        prerequisites: string[];
    };
    diagnosis: {
        /** 四维难度 1~5 */
        knowledge: number;
        structure: number;
        thinking: number;
        calculation: number;
        mainObstacle: string;
    };
    breakthrough: { condition: string; reason: string };
    conditionLinks: string[];
    reverseAnalysis: { goal: string; needs: string; bridge: string };
    candidates: Array<{
        name: string;
        category: string;
        why: string;
        uses: string;
        requires: string;
        risk: string;
        score: number;
    }>;
    selectedStrategy: { name: string; reason: string; alternative: string; rejected?: string };
    route: Array<{ step: number; goal: string; condition: string; method: string; conclusion: string }>;
    teachingFocus: string[];
    validation: { risks: string[]; answerCheck: string };
    transfer: { coreIdea: string; conditionChange: string };
}

const shortText = z.string().trim().min(1).max(600);
const textList = z.array(shortText).max(8);

const candidateSchema = z.object({
    name: shortText,
    category: z.enum(['基础分析', '关系转化', '函数方程', '几何图形', '逻辑推理', '构造创新']).or(z.string().max(20)),
    why: shortText,
    uses: shortText,
    requires: shortText,
    risk: z.string().trim().max(600).optional(),
    // 允许模型给出越界分数，规范化时再钳制，避免整份分析作废
    score: z.number(),
});

export const tutorAnalysisSchema = z.object({
    problem: z.object({
        knowledgeModules: textList.min(1),
        problemType: shortText,
        target: shortText,
        conditions: textList.min(1),
        prerequisites: textList.optional().default([]),
    }),
    diagnosis: z.object({
        knowledge: z.number(),
        structure: z.number(),
        thinking: z.number(),
        calculation: z.number(),
        mainObstacle: shortText,
    }),
    breakthrough: z.object({ condition: shortText, reason: shortText }),
    conditionLinks: textList.min(1),
    reverseAnalysis: z.object({ goal: shortText, needs: shortText, bridge: shortText }),
    candidates: z.array(candidateSchema).min(1).max(4),
    selectedStrategy: z.object({
        name: shortText,
        reason: shortText,
        alternative: shortText,
        rejected: z.string().trim().max(600).optional(),
    }),
    route: z.array(z.object({
        step: z.number().int().min(1).max(20),
        goal: shortText,
        condition: shortText,
        method: shortText,
        conclusion: shortText,
    })).min(1).max(12),
    teachingFocus: textList.min(1),
    validation: z.object({
        risks: z.array(z.string().trim().max(600)).max(6).default([]),
        answerCheck: z.string().trim().max(600).default(''),
    }),
    transfer: z.object({ coreIdea: shortText, conditionChange: shortText }),
});

function clampRound(value: number): number {
    return Math.min(5, Math.max(1, Math.round(value)));
}

/** 把模型输出规范化；结构不合法时返回 null（由上层重试或降级） */
export function normalizeTutorAnalysis(raw: unknown): TutorAnalysis | null {
    const parsed = tutorAnalysisSchema.safeParse(raw);
    if (!parsed.success) return null;
    const data = parsed.data;
    return {
        problem: {
            knowledgeModules: data.problem.knowledgeModules.slice(0, 6),
            problemType: data.problem.problemType,
            target: data.problem.target,
            conditions: data.problem.conditions.slice(0, 8),
            prerequisites: (data.problem.prerequisites ?? []).slice(0, 6),
        },
        diagnosis: {
            knowledge: clampRound(data.diagnosis.knowledge),
            structure: clampRound(data.diagnosis.structure),
            thinking: clampRound(data.diagnosis.thinking),
            calculation: clampRound(data.diagnosis.calculation),
            mainObstacle: data.diagnosis.mainObstacle,
        },
        breakthrough: data.breakthrough,
        conditionLinks: data.conditionLinks.slice(0, 6),
        reverseAnalysis: data.reverseAnalysis,
        candidates: data.candidates.slice(0, 4).map((candidate) => ({
            ...candidate,
            risk: candidate.risk ?? '',
            score: Math.min(100, Math.max(0, Math.round(candidate.score))),
        })),
        selectedStrategy: data.selectedStrategy,
        route: data.route
            .slice(0, 12)
            .map((step, index) => ({ ...step, step: index + 1 })),
        teachingFocus: data.teachingFocus.slice(0, 4),
        validation: data.validation,
        transfer: data.transfer,
    };
}

/** 注入提示词的精简摘要：只保留教学需要的字段，控制长度 */
export function compactTutorAnalysis(analysis: TutorAnalysis): Record<string, unknown> {
    return {
        knowledgeModules: analysis.problem.knowledgeModules,
        problemType: analysis.problem.problemType,
        target: analysis.problem.target,
        conditions: analysis.problem.conditions,
        diagnosis: analysis.diagnosis,
        breakthrough: analysis.breakthrough,
        conditionLinks: analysis.conditionLinks,
        selectedStrategy: analysis.selectedStrategy,
        route: analysis.route,
        teachingFocus: analysis.teachingFocus,
        validation: analysis.validation,
        transfer: analysis.transfer,
    };
}

/** 教学难度：控制讲解深度，不改变数学结论 */
export type TeachingDifficulty = 'basic' | 'medium' | 'advanced';

/** 每个入口的默认教学难度 */
export function defaultDifficultyForScope(scope: TutorScope): TeachingDifficulty {
    return scope === 'solutions' ? 'advanced' : 'medium';
}

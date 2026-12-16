import "server-only";

import type { LLMClient } from '../llm-client';
import type {
    SolutionsResult,
    TutorReplyInput,
    ExplainStepInput,
    TutorAnalysisInput,
    TutorSuggestInput,
    BoardSummaryInput,
    HandwritingGradeInput,
    HandwritingTranscribeInput,
    HandwritingResult,
} from '../types';
import type { TutorAnalysis } from '../tutor-analysis';
import type { TutorVerifyInput, TutorVerifyResult } from '../tutor-verify';
import {
    generateSolutionsRequest,
    generateTutorRequest,
    generateExplainStepRequest,
    generateTutorAnalysisRequest,
    generateHandwritingTranscribeRequest,
    generateHandwritingGradeRequest,
    generateBoardSummaryRequest,
    generateSuggestQuestionsRequest,
    generateTutorVerifyRequest,
} from '../prompt-requests';
import { normalizeHandwritingGrade, normalizeTranscriptOnly } from '../handwriting';
import { normalizeTutorAnalysis } from '../tutor-analysis';
import { normalizeTutorVerify } from '../tutor-verify';
import { extractJsonObject } from '../json';
import { createLogger } from '../../logger';

const logger = createLogger('ai:tutor');

/**
 * 本 fork 扩展的领域服务：老师讲解（含 V3 教学分析/校验）、三步解法、手写作答判分。
 * 复用上游 LLMClient 传输层（并发、超时、用量观察）与现有任务通道（reanswer / analyze）。
 */
export class TutorService {
    constructor(private readonly client: LLMClient) {}

    /** 针对同一道题生成 3 种思路本质不同的解题方法，只返回内容，不写库 */
    async solveWithThreeMethods(
        questionText: string,
        language: 'zh' | 'en' = 'zh',
        subject?: string | null,
        imageBase64?: string,
        gradeSemester?: string | null,
        context?: { questionType?: string | null; knowledgePoints?: readonly string[] } | null,
    ): Promise<SolutionsResult> {
        const prompt = generateSolutionsRequest(language, questionText, {
            subject,
            gradeSemester,
            questionType: context?.questionType ?? null,
            knowledgePoints: [...(context?.knowledgePoints ?? [])],
        });
        logger.info({
            provider: this.client.getProviderName(),
            questionLength: questionText.length,
            subject: subject || 'auto',
            hasImage: !!imageBase64,
        }, 'Solutions Request');

        try {
            const text = await this.client.run({
                task: 'reanswer',
                system: prompt.system,
                user: prompt.user,
                image: imageBase64 ? { base64: imageBase64 } : undefined,
            });
            const methods = text.trim();
            if (!methods) throw new Error('AI_EMPTY_SOLUTIONS');
            return { methods };
        } catch (error) {
            logger.error({ error, stack: error instanceof Error ? error.stack : undefined }, 'Error during solutions generation');
            this.client.normalizeError(error);
        }
    }

    /** 老师讲解的一轮回答：带题目上下文与历史对话，返回纯文本（Markdown） */
    async tutorReply(input: TutorReplyInput): Promise<string> {
        const prompt = generateTutorRequest(input);
        logger.info({
            provider: this.client.getProviderName(),
            mode: input.mode,
            questionLength: input.questionText.length,
            history: input.history?.length ?? 0,
        }, 'Tutor Request');

        try {
            const text = await this.client.run({ task: 'reanswer', system: prompt.system, user: prompt.user });
            const reply = text.trim();
            if (!reply) throw new Error('AI_EMPTY_TUTOR_REPLY');
            return reply;
        } catch (error) {
            logger.error({ error, stack: error instanceof Error ? error.stack : undefined }, 'Error during tutor reply');
            this.client.normalizeError(error);
        }
    }

    /** 只讲解答析里被选中的某一步 */
    async explainStep(input: ExplainStepInput): Promise<string> {
        const prompt = generateExplainStepRequest(input);
        logger.info({
            provider: this.client.getProviderName(),
            questionLength: input.questionText.length,
            selectedLength: input.selectedText.length,
        }, 'Explain Step Request');

        try {
            const text = await this.client.run({ task: 'reanswer', system: prompt.system, user: prompt.user });
            const reply = text.trim();
            if (!reply) throw new Error('AI_EMPTY_EXPLAIN');
            return reply;
        } catch (error) {
            logger.error({ error, stack: error instanceof Error ? error.stack : undefined }, 'Error during step explanation');
            this.client.normalizeError(error);
        }
    }

    /** V3：讲题前的结构化教学分析（TSE）。失败返回 null，讲解自动降级为原有提示词 */
    async analyzeTutorProblem(input: TutorAnalysisInput): Promise<TutorAnalysis | null> {
        const prompt = generateTutorAnalysisRequest(input);
        let lastError: unknown = null;
        for (let attempt = 1; attempt <= 2; attempt += 1) {
            try {
                const text = await this.client.run({ task: 'analyze', system: prompt.system, user: prompt.user });
                const analysis = normalizeTutorAnalysis(extractJsonObject(text));
                if (analysis) return analysis;
                lastError = new Error('AI_TUTOR_ANALYSIS_INVALID');
            } catch (error) {
                lastError = error;
            }
        }
        logger.warn({ error: lastError }, 'Tutor analysis unavailable, falling back to base prompt');
        return null;
    }

    /** 手写白板转文字（老师讲解里手写提问）。只识别、不判分；失败返回 null */
    async transcribeHandwriting(input: HandwritingTranscribeInput): Promise<string | null> {
        const prompt = generateHandwritingTranscribeRequest(input.language);
        for (let attempt = 1; attempt <= 2; attempt += 1) {
            try {
                const text = await this.client.run({
                    task: 'analyze',
                    system: prompt.system,
                    user: prompt.user,
                    image: { base64: input.imageBase64 },
                });
                const normalized = normalizeTranscriptOnly(extractJsonObject(text));
                if (normalized) return normalized.transcript;
            } catch {
                // 继续重试
            }
        }
        logger.warn('Handwriting transcription unavailable');
        return null;
    }

    /** V3：独立校验一段讲解的数学正确性。失败返回 null */
    async verifyTutorSolution(input: TutorVerifyInput): Promise<TutorVerifyResult | null> {
        const prompt = generateTutorVerifyRequest(input);
        for (let attempt = 1; attempt <= 2; attempt += 1) {
            try {
                const text = await this.client.run({ task: 'analyze', system: prompt.system, user: prompt.user });
                const result = normalizeTutorVerify(extractJsonObject(text));
                if (result) return result;
            } catch {
                // 继续重试
            }
        }
        logger.warn('Tutor verification unavailable');
        return null;
    }

    /** 手写作答判分：最多重试 3 次，仍失败则只识别文字 */
    async gradeHandwriting(input: HandwritingGradeInput): Promise<HandwritingResult> {
        const prompt = generateHandwritingGradeRequest(input);
        const image = input.transcriptOverride ? undefined : (input.imageBase64 ? { base64: input.imageBase64 } : undefined);
        let lastError: unknown = null;

        for (let attempt = 1; attempt <= 3; attempt += 1) {
            try {
                const text = await this.client.run({ task: 'analyze', system: prompt.system, user: prompt.user, image });
                const normalized = normalizeHandwritingGrade(extractJsonObject(text));
                if (normalized) return normalized;
                lastError = new Error('AI_HANDWRITING_INVALID');
            } catch (error) {
                lastError = error;
            }
        }

        if (image) {
            try {
                const transcribePrompt = generateHandwritingTranscribeRequest(input.language);
                const text = await this.client.run({ task: 'analyze', system: transcribePrompt.system, user: transcribePrompt.user, image });
                const normalized = normalizeTranscriptOnly(extractJsonObject(text));
                if (normalized) return normalized;
            } catch (error) {
                lastError = error;
            }
        }

        logger.error({ error: lastError }, 'Error during handwriting grading');
        this.client.normalizeError(lastError);
        throw lastError instanceof Error ? lastError : new Error('AI_HANDWRITING_FAILED');
    }

    /** 把白板上的对话整理成结构化笔记 */
    async summarizeBoard(input: BoardSummaryInput): Promise<string> {
        const prompt = generateBoardSummaryRequest(input);
        logger.info({ provider: this.client.getProviderName(), scope: input.scope, conversationLength: input.conversation.length }, 'Board Summary Request');
        try {
            const text = await this.client.run({ task: 'reanswer', system: prompt.system, user: prompt.user });
            const summary = text.trim();
            if (!summary) throw new Error('AI_EMPTY_BOARD_SUMMARY');
            return summary;
        } catch (error) {
            logger.error({ error, stack: error instanceof Error ? error.stack : undefined }, 'Error during board summary');
            this.client.normalizeError(error);
        }
    }

    /** 生成 3 个引导问题（开场或追问） */
    async suggestTutorQuestions(input: TutorSuggestInput): Promise<string[]> {
        const prompt = generateSuggestQuestionsRequest(input);
        logger.info({ provider: this.client.getProviderName(), scope: input.scope, kind: input.kind }, 'Suggest Questions Request');
        try {
            const text = await this.client.run({ task: 'reanswer', system: prompt.system, user: prompt.user });
            const parsed = extractJsonObject(text) as { questions?: unknown } | null;
            const questions = Array.isArray(parsed?.questions)
                ? parsed.questions
                    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
                    .map((item) => item.trim())
                    .slice(0, 3)
                : [];
            if (!questions.length) throw new Error('AI_EMPTY_SUGGESTIONS');
            return questions;
        } catch (error) {
            logger.error({ error, stack: error instanceof Error ? error.stack : undefined }, 'Error during question suggestion');
            this.client.normalizeError(error);
        }
    }
}

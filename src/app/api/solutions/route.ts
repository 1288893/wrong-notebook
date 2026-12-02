import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAIService } from "@/lib/ai";
import { badRequest, internalError, notFound } from "@/lib/api-errors";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { createLogger } from "@/lib/logger";
import { resolveNotebookScope, SUBJECT_DISPLAY_NAMES } from "@/lib/notebook-scope";
import { consumeAiQuota } from "@/lib/ai-quota";
import { withRecoverableResponse } from "@/lib/recoverable-response";

const logger = createLogger('api:solutions');

const bodySchema = z.object({
    // error-item / practice / exam 按 id 从库里取权威数据；inline 用于尚未入库的生成题
    source: z.enum(['error-item', 'practice', 'exam', 'inline']),
    id: z.string().min(1).optional(),
    /** inline 时可选：提供原错题，用于取学科、年级、题型与知识点 */
    errorItemId: z.string().min(1).optional(),
    questionText: z.string().trim().min(1).max(20000).optional(),
    answerText: z.string().max(20000).optional(),
    analysis: z.string().max(40000).optional(),
    language: z.enum(['zh', 'en']).optional(),
});

type RequestBody = z.infer<typeof bodySchema>;

interface QuestionMaterials {
    questionText: string;
    answerText?: string | null;
    analysis?: string | null;
    subject?: string | null;
    gradeSemester?: string | null;
    questionType?: string | null;
    knowledgePoints: string[];
    image?: string;
}

type SubjectRef = { name: string; stage?: string | null; subjectKey?: string | null } | null;

function displaySubject(subject: SubjectRef): string | null {
    if (!subject) return null;
    const scope = resolveNotebookScope(subject);
    return scope.subject ? SUBJECT_DISPLAY_NAMES[scope.subject] : null;
}

function imageOf(url: string | null | undefined): string | undefined {
    return url?.startsWith('data:') ? url : undefined;
}

const ERROR_ITEM_SCOPE_SELECT = {
    gradeSemester: true,
    questionType: true,
    tags: { select: { name: true } },
    subject: { select: { name: true, stage: true, subjectKey: true } },
} as const;

/** 按来源读取题目的权威数据；非本人数据一律视为不存在 */
async function loadMaterials(userId: string, body: RequestBody): Promise<QuestionMaterials | null> {
    if (body.source === 'error-item') {
        if (!body.id) return null;
        const item = await prisma.errorItem.findUnique({
            where: { id: body.id },
            select: {
                userId: true,
                questionText: true,
                answerText: true,
                analysis: true,
                originalImageUrl: true,
                ...ERROR_ITEM_SCOPE_SELECT,
            },
        });
        if (!item || item.userId !== userId || !item.questionText?.trim()) return null;
        return {
            questionText: item.questionText,
            answerText: item.answerText,
            analysis: item.analysis,
            subject: displaySubject(item.subject),
            gradeSemester: item.gradeSemester,
            questionType: item.questionType,
            knowledgePoints: item.tags.map((tag) => tag.name),
            image: imageOf(item.originalImageUrl),
        };
    }

    if (body.source === 'practice') {
        if (!body.id) return null;
        const question = await prisma.practiceQuestion.findUnique({
            where: { id: body.id },
            select: {
                userId: true,
                questionText: true,
                answerText: true,
                analysis: true,
                errorItem: { select: ERROR_ITEM_SCOPE_SELECT },
            },
        });
        if (!question || question.userId !== userId || !question.questionText?.trim()) return null;
        return {
            questionText: question.questionText,
            answerText: question.answerText,
            analysis: question.analysis,
            subject: displaySubject(question.errorItem?.subject ?? null),
            gradeSemester: question.errorItem?.gradeSemester ?? null,
            questionType: question.errorItem?.questionType ?? null,
            knowledgePoints: question.errorItem?.tags.map((tag) => tag.name) ?? [],
        };
    }

    if (body.source === 'exam') {
        if (!body.id) return null;
        const question = await prisma.examQuestion.findUnique({
            where: { id: body.id },
            select: {
                questionText: true,
                answerText: true,
                analysis: true,
                questionType: true,
                paper: { select: { userId: true } },
                errorItem: { select: ERROR_ITEM_SCOPE_SELECT },
            },
        });
        if (!question || question.paper.userId !== userId || !question.questionText?.trim()) return null;
        return {
            questionText: question.questionText,
            answerText: question.answerText,
            analysis: question.analysis,
            subject: displaySubject(question.errorItem?.subject ?? null),
            gradeSemester: question.errorItem?.gradeSemester ?? null,
            questionType: question.questionType ?? question.errorItem?.questionType ?? null,
            knowledgePoints: question.errorItem?.tags.map((tag) => tag.name) ?? [],
        };
    }

    // inline：题目尚未入库（例如刚生成的练习题），可带原错题补齐知识范围
    if (!body.questionText) return null;
    let scope: { subject: SubjectRef; gradeSemester: string | null; questionType: string | null; knowledgePoints: string[] } = {
        subject: null, gradeSemester: null, questionType: null, knowledgePoints: [],
    };
    if (body.errorItemId) {
        const item = await prisma.errorItem.findUnique({ where: { id: body.errorItemId }, select: { userId: true, ...ERROR_ITEM_SCOPE_SELECT } });
        if (item && item.userId === userId) {
            scope = {
                subject: item.subject,
                gradeSemester: item.gradeSemester,
                questionType: item.questionType,
                knowledgePoints: item.tags.map((tag) => tag.name),
            };
        }
    }
    return {
        questionText: body.questionText,
        answerText: body.answerText ?? null,
        analysis: body.analysis ?? null,
        subject: displaySubject(scope.subject),
        gradeSemester: scope.gradeSemester,
        questionType: scope.questionType,
        knowledgePoints: scope.knowledgePoints,
    };
}

/**
 * POST /api/solutions
 * 为一道题生成 3 种思路本质不同的解题方法。
 *
 * 题目、答案与知识范围按来源从数据库读取（inline 除外），与「重新生成解析」同一口径，
 * 避免答案对不上题目或所用知识超出当前年级；生成结果只返回给前端展示，不写库。
 */
async function handlePost(req: Request, { user }: AuthenticatedContext) {
    try {
        const parsed = bodySchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return badRequest("INVALID_SOLUTIONS_REQUEST");
        }
        const body = parsed.data;
        if (body.source !== 'inline' && !body.id) {
            return badRequest("INVALID_SOLUTIONS_REQUEST");
        }

        const materials = await loadMaterials(user.id, body);
        if (!materials) {
            return notFound("Question not found");
        }

        const limited = await consumeAiQuota(user, 'reanswer');
        if (limited) return limited;

        const language = body.language === 'en' ? 'en' : 'zh';
        const service = await getAIService({ userId: user.id, kind: 'reanswer' });
        const result = await service.solveWithThreeMethods(
            materials.questionText,
            language,
            materials.subject ?? null,
            materials.image,
            materials.gradeSemester ?? null,
            { questionType: materials.questionType ?? null, knowledgePoints: materials.knowledgePoints },
        );

        logger.info({ source: body.source, questionLength: materials.questionText.length, methodsLength: result.methods.length }, 'Solution methods generated');
        return NextResponse.json({ methods: result.methods });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error({ error: message }, 'Error generating solution methods');
        return internalError(message.startsWith('AI_') ? message.split(':')[0] : "Failed to generate solution methods");
    }
}

/** 耗时 AI 请求：浏览器中断连接后，前端可通过 /api/requests/:id 取回响应 */
export const POST = withRecoverableResponse(withUser(handlePost));

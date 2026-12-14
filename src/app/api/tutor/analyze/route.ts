import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAIService } from "@/lib/ai";
import { badRequest, notFound } from "@/lib/api-errors";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { createLogger } from "@/lib/logger";
import { consumeAiQuota } from "@/lib/ai-quota";
import { resolveNotebookScope, SUBJECT_DISPLAY_NAMES } from "@/lib/notebook-scope";

const logger = createLogger('api:tutor:analyze');

const bodySchema = z.object({
    errorItemId: z.string().min(1),
    scope: z.enum(['question', 'answer', 'analysis', 'solutions']).optional(),
    /** 智能练习等场景覆盖题目/答案/解析 */
    questionText: z.string().max(40000).optional(),
    answerText: z.string().max(40000).optional(),
    contextText: z.string().max(40000).optional(),
    language: z.enum(['zh', 'en']).optional(),
});

/**
 * POST /api/tutor/analyze
 * V3.0：讲题前的结构化教学分析（TSE）。失败时返回 analysis=null，前端按原提示词降级讲解。
 */
async function handlePost(req: Request, { user }: AuthenticatedContext) {
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
        return badRequest("INVALID_ANALYSIS_REQUEST");
    }
    const body = parsed.data;

    const item = await prisma.errorItem.findUnique({
        where: { id: body.errorItemId },
        select: {
            userId: true,
            questionText: true,
            answerText: true,
            analysis: true,
            gradeSemester: true,
            questionType: true,
            tags: { select: { name: true } },
            subject: { select: { name: true, subjectKey: true, stage: true } },
        },
    });
    if (!item || item.userId !== user.id) {
        return notFound("Question not found");
    }
    const questionText = body.questionText?.trim() || item.questionText;
    if (!questionText?.trim()) {
        return badRequest("NO_QUESTION_TEXT");
    }

    const limited = await consumeAiQuota(user, 'reanswer');
    if (limited) return limited;

    const scope = item.subject ? resolveNotebookScope(item.subject) : null;
    const subject = scope?.subject ? SUBJECT_DISPLAY_NAMES[scope.subject] : null;

    try {
        const service = await getAIService({ userId: user.id, kind: 'reanswer' });
        const analysis = await service.analyzeTutorProblem({
            language: body.language === 'en' ? 'en' : 'zh',
            questionText,
            answerText: body.answerText ?? item.answerText,
            analysis: body.contextText ?? item.analysis,
            gradeSemester: item.gradeSemester,
            subject,
            questionType: item.questionType,
            knowledgePoints: item.tags.map((tag) => tag.name),
        });
        logger.info({ errorItemId: body.errorItemId, scope: body.scope ?? 'question', ok: !!analysis }, 'Tutor analysis generated');
        return Response.json({ analysis });
    } catch (error) {
        logger.error({ error }, 'Tutor analysis failed');
        // 分析是增强项：失败不阻塞讲解
        return Response.json({ analysis: null });
    }
}

export const POST = withUser(handlePost);

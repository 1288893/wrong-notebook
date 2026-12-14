import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAIService } from "@/lib/ai";
import { badRequest, notFound } from "@/lib/api-errors";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { createLogger } from "@/lib/logger";
import { consumeAiQuota } from "@/lib/ai-quota";
import { resolveNotebookScope, SUBJECT_DISPLAY_NAMES } from "@/lib/notebook-scope";

const logger = createLogger('api:tutor:verify');

const bodySchema = z.object({
    errorItemId: z.string().min(1),
    questionText: z.string().max(40000).optional(),
    answerText: z.string().max(40000).optional(),
    contextText: z.string().max(40000).optional(),
    /** 被校验的讲解/解答正文 */
    explanation: z.string().trim().min(1).max(30000),
    language: z.enum(['zh', 'en']).optional(),
});

/**
 * POST /api/tutor/verify
 * V3.0 独立质量校验：核查一段讲解的数学正确性（公式条件、定义域、分类、等价、增根、结论）。
 * 校验失败返回 result=null，前端提示“暂时无法校验”，不影响已有讲解。
 */
async function handlePost(req: Request, { user }: AuthenticatedContext) {
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
        return badRequest("INVALID_VERIFY_REQUEST");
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
        const result = await service.verifyTutorSolution({
            language: body.language === 'en' ? 'en' : 'zh',
            questionText,
            answerText: body.answerText ?? item.answerText,
            analysis: body.contextText ?? item.analysis,
            explanation: body.explanation,
            gradeSemester: item.gradeSemester,
        });
        logger.info({ errorItemId: body.errorItemId, ok: !!result, verdict: result?.verdict ?? null, subject: subject ?? null }, 'Tutor verification finished');
        return Response.json({ result });
    } catch (error) {
        logger.error({ error }, 'Tutor verification failed');
        return Response.json({ result: null });
    }
}

export const POST = withUser(handlePost);

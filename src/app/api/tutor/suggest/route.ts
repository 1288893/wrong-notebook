import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAIService } from "@/lib/ai";
import { badRequest, notFound } from "@/lib/api-errors";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { createLogger } from "@/lib/logger";
import { consumeAiQuota } from "@/lib/ai-quota";

const logger = createLogger('api:tutor:suggest');

const bodySchema = z.object({
    errorItemId: z.string().min(1),
    scope: z.enum(['question', 'answer', 'analysis', 'solutions']),
    kind: z.enum(['starters', 'followups']),
    /** 当前标签正文（解析或三种解法），让问题贴合内容 */
    contextText: z.string().max(40000).optional(),
    /** 智能练习等场景覆盖题目与答案（默认用错题原文） */
    questionText: z.string().max(40000).optional(),
    answerText: z.string().max(40000).optional(),
    /** followups 时：老师刚才那段回答 */
    lastAnswer: z.string().max(40000).optional(),
    language: z.enum(['zh', 'en']).optional(),
});

/**
 * POST /api/tutor/suggest
 * 生成 3 个引导问题：打开面板时的开场问题（starters），或每条回答后的追问（followups）。
 */
async function handlePost(req: Request, { user }: AuthenticatedContext) {
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
        return badRequest("INVALID_SUGGEST_REQUEST");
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
            subject: { select: { name: true } },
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

    try {
        const service = await getAIService({ userId: user.id, kind: 'reanswer' });
        const questions = await service.suggestTutorQuestions({
            scope: body.scope,
            kind: body.kind,
            language: body.language === 'en' ? 'en' : 'zh',
            questionText,
            answerText: body.answerText ?? item.answerText,
            analysis: body.contextText ?? item.analysis,
            lastAnswer: body.lastAnswer ?? null,
            subject: item.subject?.name ?? null,
            gradeSemester: item.gradeSemester,
        });
        logger.info({ errorItemId: body.errorItemId, scope: body.scope, kind: body.kind, count: questions.length }, 'Suggestions generated');
        return Response.json({ questions });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error({ error: message }, 'Suggest questions failed');
        return badRequest(message.startsWith('AI_') ? message.split(':')[0] : "SUGGEST_FAILED");
    }
}

export const POST = withUser(handlePost);

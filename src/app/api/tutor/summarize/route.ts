import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAIService } from "@/lib/ai";
import { badRequest, notFound } from "@/lib/api-errors";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { createLogger } from "@/lib/logger";
import { consumeAiQuota } from "@/lib/ai-quota";

const logger = createLogger('api:tutor:summarize');

const bodySchema = z.object({
    errorItemId: z.string().min(1),
    scope: z.enum(['question', 'answer', 'analysis', 'solutions']),
    /** 当前老师讲解的对话全文（学生/老师逐行） */
    conversation: z.string().trim().min(1).max(40000),
    language: z.enum(['zh', 'en']).optional(),
});

/**
 * POST /api/tutor/summarize
 * 把当前「老师讲解」的对话整理成结构化笔记（讨论到哪一步 / 卡住的地方 / 下一步建议）。
 */
async function handlePost(req: Request, { user }: AuthenticatedContext) {
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
        return badRequest("INVALID_SUMMARIZE_REQUEST");
    }
    const body = parsed.data;

    const item = await prisma.errorItem.findUnique({
        where: { id: body.errorItemId },
        select: { userId: true, questionText: true, gradeSemester: true },
    });
    if (!item || item.userId !== user.id) {
        return notFound("Question not found");
    }
    if (!item.questionText?.trim()) {
        return badRequest("NO_QUESTION_TEXT");
    }

    const limited = await consumeAiQuota(user, 'reanswer');
    if (limited) return limited;

    try {
        const service = await getAIService({ userId: user.id, kind: 'reanswer' });
        const summary = await service.summarizeBoard({
            language: body.language === 'en' ? 'en' : 'zh',
            conversation: body.conversation,
            questionText: item.questionText,
            scope: body.scope,
            gradeSemester: item.gradeSemester,
        });
        logger.info({ errorItemId: body.errorItemId, conversationLength: body.conversation.length, summaryLength: summary.length }, 'Conversation summarized');
        return Response.json({ summary });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error({ error: message }, 'Conversation summary failed');
        return badRequest(message.startsWith('AI_') ? message.split(':')[0] : "SUMMARIZE_FAILED");
    }
}

export const POST = withUser(handlePost);

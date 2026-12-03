import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAIService } from "@/lib/ai";
import { badRequest, notFound } from "@/lib/api-errors";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { createLogger } from "@/lib/logger";
import { resolveNotebookScope, SUBJECT_DISPLAY_NAMES } from "@/lib/notebook-scope";
import { consumeAiQuota } from "@/lib/ai-quota";

const logger = createLogger('api:tutor:chat');

const historyItemSchema = z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string().max(8000),
});

const bodySchema = z.object({
    errorItemId: z.string().min(1),
    mode: z.enum(['full', 'hint']),
    message: z.string().trim().min(1).max(4000),
    history: z.array(historyItemSchema).max(40).optional(),
    language: z.enum(['zh', 'en']).optional(),
});

/** 每块回填的字数：控制前端渲染频率，避免一次塞太多 */
const DELTA_CHUNK = 36;
const DELTA_INTERVAL_MS = 24;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * POST /api/tutor/chat
 * 讲题模式的一轮对话，以 SSE 返回：status → delta… → done；出错时发 error 事件。
 *
 * 题目以 errorItemId 为准由服务端读取（与「重新生成解析」同一口径），
 * 避免学生改了题干后讲错题；会话历史由前端保存并随请求带来，不写库。
 */
async function handlePost(req: Request, { user }: AuthenticatedContext) {
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
        return badRequest("INVALID_TUTOR_REQUEST");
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
            subject: { select: { name: true, stage: true, subjectKey: true } },
        },
    });
    if (!item || item.userId !== user.id) {
        return notFound("Question not found");
    }
    const questionText = item.questionText;
    if (!questionText?.trim()) {
        return badRequest("NO_QUESTION_TEXT");
    }

    const limited = await consumeAiQuota(user, 'reanswer');
    if (limited) return limited;

    const language = body.language === 'en' ? 'en' : 'zh';
    const scope = item.subject ? resolveNotebookScope(item.subject) : null;
    const subject = scope?.subject ? SUBJECT_DISPLAY_NAMES[scope.subject] : null;

    const encoder = new TextEncoder();
    let closed = false;
    const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
            const send = (event: string, data: unknown) => {
                if (closed) return;
                controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
            };
            try {
                send('status', { stage: 'thinking' });
                const service = await getAIService({ userId: user.id, kind: 'reanswer' });
                const reply = await service.tutorReply({
                    mode: body.mode,
                    language,
                    questionText,
                    answerText: item.answerText,
                    analysis: item.analysis,
                    subject,
                    gradeSemester: item.gradeSemester,
                    questionType: item.questionType,
                    knowledgePoints: item.tags.map((tag) => tag.name),
                    history: body.history ?? [],
                    message: body.message,
                });
                send('status', { stage: 'replying' });
                for (let index = 0; index < reply.length; index += DELTA_CHUNK) {
                    if (closed) break;
                    send('delta', { text: reply.slice(index, index + DELTA_CHUNK) });
                    await sleep(DELTA_INTERVAL_MS);
                }
                send('done', { text: reply });
                logger.info({ errorItemId: body.errorItemId, mode: body.mode, replyLength: reply.length }, 'Tutor reply sent');
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                logger.error({ error: message }, 'Tutor chat failed');
                send('error', { code: message.startsWith('AI_') ? message.split(':')[0] : 'TUTOR_FAILED' });
            } finally {
                try {
                    controller.close();
                } catch {
                    // 客户端断开后控制器已关闭
                }
            }
        },
        cancel() {
            closed = true;
        },
    });

    return new Response(stream, {
        headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
        },
    });
}

export const POST = withUser(handlePost);

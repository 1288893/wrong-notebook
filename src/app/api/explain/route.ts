import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAIService } from "@/lib/ai";
import { generateExplainStepRequest } from "@/lib/ai/prompt-requests";
import { streamDeepSeek } from "@/lib/ai/deepseek-stream";
import { badRequest, notFound } from "@/lib/api-errors";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { createLogger } from "@/lib/logger";
import { resolveNotebookScope, SUBJECT_DISPLAY_NAMES } from "@/lib/notebook-scope";
import { consumeAiQuota } from "@/lib/ai-quota";
import type { ExplainStepInput } from "@/lib/ai/types";

const logger = createLogger('api:explain');

const bodySchema = z.object({
    /** 有错题 id 时以库内数据为准（题干、答案、解析、年级、知识点） */
    errorItemId: z.string().min(1).optional(),
    questionText: z.string().trim().min(1).max(20000).optional(),
    answerText: z.string().max(20000).optional(),
    analysis: z.string().max(40000).optional(),
    /** 学生选中的那一小段 */
    selectedText: z.string().trim().min(1).max(2000),
    language: z.enum(['zh', 'en']).optional(),
});

const DELTA_CHUNK = 36;
const DELTA_INTERVAL_MS = 24;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * POST /api/explain
 * 针对选中的某一步做详细讲解，SSE 返回：status → delta… → done / error。
 *
 * 上下文准确性：优先用 errorItemId 从库内读取题目与解析，避免前端文本与真实题目不一致；
 * 没有 id 时（练习/试卷等）使用调用方提供的题干与分析。
 */
async function handlePost(req: Request, { user }: AuthenticatedContext) {
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
        return badRequest("INVALID_EXPLAIN_REQUEST");
    }
    const body = parsed.data;

    let questionText = body.questionText ?? null;
    let answerText = body.answerText ?? null;
    let analysis = body.analysis ?? null;
    let subject: string | null = null;
    let gradeSemester: string | null = null;
    let knowledgePoints: string[] = [];

    if (body.errorItemId) {
        const item = await prisma.errorItem.findUnique({
            where: { id: body.errorItemId },
            select: {
                userId: true,
                questionText: true,
                answerText: true,
                analysis: true,
                gradeSemester: true,
                tags: { select: { name: true } },
                subject: { select: { name: true, stage: true, subjectKey: true } },
            },
        });
        if (!item || item.userId !== user.id) {
            return notFound("Question not found");
        }
        if (!item.questionText?.trim()) {
            return badRequest("NO_QUESTION_TEXT");
        }
        questionText = item.questionText;
        answerText = item.answerText;
        analysis = item.analysis;
        gradeSemester = item.gradeSemester;
        knowledgePoints = item.tags.map((tag) => tag.name);
        const scope = item.subject ? resolveNotebookScope(item.subject) : null;
        subject = scope?.subject ? SUBJECT_DISPLAY_NAMES[scope.subject] : null;
    }
    if (!questionText) {
        return badRequest("NO_QUESTION_TEXT");
    }

    const limited = await consumeAiQuota(user, 'reanswer');
    if (limited) return limited;

    const language: 'zh' | 'en' = body.language === 'en' ? 'en' : 'zh';
    const input: ExplainStepInput = {
        language,
        questionText,
        answerText,
        analysis,
        selectedText: body.selectedText,
        subject,
        gradeSemester,
        knowledgePoints,
    };
    const prompt = generateExplainStepRequest(input);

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
                let reply = await streamDeepSeek(prompt, (delta) => send('delta', { text: delta }));
                if (!reply) {
                    send('status', { stage: 'replying' });
                    const service = await getAIService({ userId: user.id, kind: 'reanswer' });
                    reply = await service.explainStep(input);
                    for (let index = 0; index < reply.length; index += DELTA_CHUNK) {
                        if (closed) break;
                        send('delta', { text: reply.slice(index, index + DELTA_CHUNK) });
                        await sleep(DELTA_INTERVAL_MS);
                    }
                }
                send('done', { text: reply });
                logger.info({ errorItemId: body.errorItemId ?? null, selectedLength: body.selectedText.length, replyLength: reply.length }, 'Step explained');
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                logger.error({ error: message }, 'Explain step failed');
                send('error', { code: message.startsWith('AI_') ? message.split(':')[0] : 'EXPLAIN_FAILED' });
            } finally {
                try {
                    controller.close();
                } catch {
                    // 客户端已断开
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

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAIService } from "@/lib/ai";
import { generateTutorRequest } from "@/lib/ai/prompt-requests";
import { badRequest, notFound } from "@/lib/api-errors";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { createLogger } from "@/lib/logger";
import { resolveNotebookScope, SUBJECT_DISPLAY_NAMES } from "@/lib/notebook-scope";
import { consumeAiQuota } from "@/lib/ai-quota";
import { getAppConfig } from "@/lib/config";
import { resolveVendorConfig } from "@/lib/ai/vendor-presets";
import type { TutorReplyInput } from "@/lib/ai/types";
import { normalizeTutorAnalysis } from "@/lib/ai/tutor-analysis";

const logger = createLogger('api:tutor:chat');

const historyItemSchema = z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string().max(8000),
});

const bodySchema = z.object({
    errorItemId: z.string().min(1),
    mode: z.enum(['full', 'hint']),
    /** 学生从哪个标签点进来：题目 / 参考答案 / 解析 / 三种解题方法 */
    scope: z.enum(['question', 'answer', 'analysis', 'solutions']).optional(),
    /** 当前标签的正文（解析或三种解法全文），用于让老师按这段内容讲 */
    contextText: z.string().max(40000).optional(),
    questionText: z.string().trim().min(1).max(40000).optional(),
    /** 智能练习等场景覆盖参考答案（默认用错题原答案） */
    answerText: z.string().max(40000).optional(),
    message: z.string().trim().min(1).max(4000),
    history: z.array(historyItemSchema).max(40).optional(),
    language: z.enum(['zh', 'en']).optional(),
    /** V3：TSE 分析结果（服务端会重新校验结构，非法则忽略） */
    analysis: z.unknown().optional(),
    /** V3：当前提示等级 1~5 */
    hintLevel: z.number().int().min(1).max(5).optional(),
    /** V3：教学深度 */
    teachingDifficulty: z.enum(['basic', 'medium', 'advanced']).optional(),
    /** V3：跨模式教学进度 */
    progress: z.object({
        completedSteps: z.array(z.string().max(500)).max(20),
        currentObstacle: z.string().max(500),
        failedAttempts: z.array(z.string().max(500)).max(10).optional(),
    }).optional(),
});

/** 每块回填的字数：控制前端渲染频率，避免一次塞太多 */
const DELTA_CHUNK = 36;
const DELTA_INTERVAL_MS = 24;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 优先走 DeepSeek 的 OpenAI 兼容流式接口，实现逐 token 下发。
 * 未配置 DeepSeek Key 或请求失败时返回 null，由调用方回退到非流式。
 */
async function streamFromDeepSeek(input: TutorReplyInput, onDelta: (text: string) => void): Promise<string | null> {
    const vendor = resolveVendorConfig('deepseek', getAppConfig().deepseek);
    if (!vendor.apiKey) return null;
    const prompt = generateTutorRequest(input);
    const base = (vendor.baseUrl || 'https://api.deepseek.com').replace(/\/+$/, '');
    try {
        const response = await fetch(`${base}/chat/completions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${vendor.apiKey}`,
            },
            body: JSON.stringify({
                model: vendor.model,
                stream: true,
                messages: [
                    { role: 'system', content: prompt.system },
                    { role: 'user', content: prompt.user },
                ],
            }),
        });
        if (!response.ok || !response.body) return null;

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let text = '';
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith('data:')) continue;
                const payload = trimmed.slice(5).trim();
                if (!payload || payload === '[DONE]') continue;
                try {
                    const json = JSON.parse(payload) as { choices?: { delta?: { content?: string } }[] };
                    const delta = json.choices?.[0]?.delta?.content;
                    if (delta) {
                        text += delta;
                        onDelta(delta);
                    }
                } catch {
                    // 忽略不是 JSON 的行（心跳等）
                }
            }
        }
        return text.trim() ? text : null;
    } catch (error) {
        logger.warn({ error: error instanceof Error ? error.message : String(error) }, 'DeepSeek streaming failed, fallback to non-streaming');
        return null;
    }
}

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
    const questionText = body.questionText?.trim() || item.questionText;
    const answerText = body.answerText ?? item.answerText;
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
                const input: TutorReplyInput = {
                    mode: body.mode,
                    scope: body.scope ?? 'question',
                    language,
                    questionText,
                    answerText,
                    analysis: body.contextText ?? item.analysis,
                    subject,
                    gradeSemester: item.gradeSemester,
                    questionType: item.questionType,
                    knowledgePoints: item.tags.map((tag) => tag.name),
                    history: body.history ?? [],
                    message: body.message,
                    ...(body.analysis ? { tutorAnalysis: normalizeTutorAnalysis(body.analysis) } : {}),
                    ...(body.hintLevel ? { hintLevel: body.hintLevel } : {}),
                    ...(body.teachingDifficulty ? { teachingDifficulty: body.teachingDifficulty } : {}),
                    ...(body.progress ? { progress: body.progress } : {}),
                };
                // 先尝试逐 token 流式；失败时回退到非流式后分块下发
                let reply = await streamFromDeepSeek(input, (delta) => send('delta', { text: delta }));
                if (!reply) {
                    const service = await getAIService({ userId: user.id, kind: 'reanswer' });
                    reply = await service.tutorReply(input);
                    send('status', { stage: 'replying' });
                    for (let index = 0; index < reply.length; index += DELTA_CHUNK) {
                        if (closed) break;
                        send('delta', { text: reply.slice(index, index + DELTA_CHUNK) });
                        await sleep(DELTA_INTERVAL_MS);
                    }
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

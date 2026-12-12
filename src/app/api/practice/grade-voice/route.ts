import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAIService } from "@/lib/ai";
import { badRequest, internalError, notFound } from "@/lib/api-errors";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { createLogger } from "@/lib/logger";
import { parseLastPractice } from "@/lib/last-practice";
import { consumeAiQuota } from "@/lib/ai-quota";
import { withRecoverableResponse } from "@/lib/recoverable-response";
import { transcribeWithDeepSeek, TranscribeError } from "@/lib/asr/deepseek";

const logger = createLogger('api:practice:grade-voice');
const MAX_BYTES = 8 * 1024 * 1024;

/**
 * POST /api/practice/grade-voice
 * 语音判题：接收学生的语音作答（multipart 的 file 字段），先转写再用同一套判题逻辑批改。
 * 返回批改结果，并附带 transcript 供界面显示学生说了什么。
 */
async function handlePost(req: Request, { user }: AuthenticatedContext) {
    try {
        const form = await req.formData().catch(() => null);
        if (!form) {
            return badRequest("INVALID_AUDIO");
        }
        const file = form.get("file");
        if (!(file instanceof File) || file.size === 0) {
            return badRequest("INVALID_AUDIO");
        }
        if (file.size > MAX_BYTES) {
            return badRequest("AUDIO_TOO_LARGE");
        }

        const errorItemId = typeof form.get("errorItemId") === "string" ? String(form.get("errorItemId")) : "";
        const practiceQuestionId = typeof form.get("practiceQuestionId") === "string" ? String(form.get("practiceQuestionId")) : "";
        const language = form.get("language") === "en" ? "en" : "zh";

        // 题目与标准答案取自服务端暂存，不信客户端传来的答案（与文字判题一致）
        let practice: { questionText: string; answerText: string; analysis: string } | null = null;
        if (practiceQuestionId) {
            const stored = await prisma.practiceQuestion.findUnique({
                where: { id: practiceQuestionId },
                select: { userId: true, questionText: true, answerText: true, analysis: true },
            });
            practice = stored && stored.userId === user.id
                ? { questionText: stored.questionText, answerText: stored.answerText, analysis: stored.analysis }
                : null;
        } else if (errorItemId) {
            const item = await prisma.errorItem.findUnique({
                where: { id: errorItemId },
                select: { userId: true, lastPractice: true },
            });
            practice = item && item.userId === user.id ? parseLastPractice(item.lastPractice) : null;
        }
        if (!practice) {
            return notFound("Practice question not found");
        }

        const limited = await consumeAiQuota(user, 'grade');
        if (limited) return limited;

        let transcript: string;
        try {
            transcript = await transcribeWithDeepSeek(file, file.name || "answer.wav");
        } catch (error) {
            if (error instanceof TranscribeError) {
                logger.warn({ code: error.code }, 'Voice answer transcription failed');
                return badRequest(error.code);
            }
            throw error;
        }

        const result = await (await getAIService({ userId: user.id, kind: 'grade' })).gradeAnswer({
            questionText: practice.questionText,
            answerText: practice.answerText,
            analysis: practice.analysis,
            userAnswer: transcript,
            language,
        });
        logger.info({ errorItemId: errorItemId || null, transcriptLength: transcript.length, correct: result.correct }, 'Voice answer graded');
        return NextResponse.json({ ...result, transcript });
    } catch (error) {
        logger.error({ error }, 'Error grading voice answer');
        return internalError(error instanceof Error ? error.message : "Failed to grade voice answer", { error, scope: "api:practice" });
    }
}

export const POST = withRecoverableResponse(withUser(handlePost));

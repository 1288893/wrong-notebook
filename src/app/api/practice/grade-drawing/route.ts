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

const logger = createLogger('api:practice:grade-drawing');
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/**
 * POST /api/practice/grade-drawing
 * 手写作答判分：接收画板图片（可选带学生编辑后的识别文字），按评分点分步给分。
 * 判分 3 次失败时返回 fallback=true 与识别文字，由前端引导用户手动判分。
 */
async function handlePost(req: Request, { user }: AuthenticatedContext) {
    try {
        const form = await req.formData().catch(() => null);
        if (!form) {
            return badRequest("INVALID_IMAGE");
        }
        const file = form.get("file");
        const transcriptRaw = typeof form.get("transcript") === "string" ? String(form.get("transcript")).trim() : "";
        const hasImage = file instanceof File && file.size > 0;
        if (!hasImage && !transcriptRaw) {
            return badRequest("INVALID_IMAGE");
        }
        if (hasImage && (file as File).size > MAX_IMAGE_BYTES) {
            return badRequest("IMAGE_TOO_LARGE");
        }

        const errorItemId = typeof form.get("errorItemId") === "string" ? String(form.get("errorItemId")) : "";
        const practiceQuestionId = typeof form.get("practiceQuestionId") === "string" ? String(form.get("practiceQuestionId")) : "";
        const language = form.get("language") === "en" ? "en" : "zh";

        let practice: { questionText: string; answerText: string; analysis: string; gradeSemester?: string | null } | null = null;
        if (practiceQuestionId) {
            const stored = await prisma.practiceQuestion.findUnique({
                where: { id: practiceQuestionId },
                select: { userId: true, questionText: true, answerText: true, analysis: true, errorItem: { select: { gradeSemester: true } } },
            });
            practice = stored && stored.userId === user.id
                ? { questionText: stored.questionText, answerText: stored.answerText, analysis: stored.analysis, gradeSemester: stored.errorItem?.gradeSemester ?? null }
                : null;
        } else if (errorItemId) {
            const item = await prisma.errorItem.findUnique({
                where: { id: errorItemId },
                select: { userId: true, lastPractice: true, gradeSemester: true },
            });
            const parsed = item && item.userId === user.id ? parseLastPractice(item.lastPractice) : null;
            practice = parsed ? { ...parsed, gradeSemester: item?.gradeSemester ?? null } : null;
        }
        if (!practice) {
            return notFound("Practice question not found");
        }

        const limited = await consumeAiQuota(user, 'grade');
        if (limited) return limited;

        const imageBase64 = hasImage
            ? Buffer.from(await (file as File).arrayBuffer()).toString('base64')
            : undefined;

        const result = await (await getAIService({ userId: user.id, kind: 'grade' })).gradeHandwriting({
            language,
            questionText: practice.questionText,
            answerText: practice.answerText,
            analysis: practice.analysis,
            gradeSemester: practice.gradeSemester ?? null,
            imageBase64,
            transcriptOverride: transcriptRaw || null,
        });
        logger.info({ errorItemId: errorItemId || null, fallback: result.fallback, score: result.score, maxScore: result.maxScore }, 'Handwriting graded');
        return NextResponse.json(result);
    } catch (error) {
        logger.error({ error }, 'Error grading handwriting');
        return internalError(error instanceof Error ? error.message : "Failed to grade handwriting", { error, scope: "api:practice" });
    }
}

export const POST = withRecoverableResponse(withUser(handlePost));

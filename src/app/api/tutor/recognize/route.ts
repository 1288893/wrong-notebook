import { getAIService } from "@/lib/ai";
import { badRequest } from "@/lib/api-errors";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { createLogger } from "@/lib/logger";
import { consumeAiQuota } from "@/lib/ai-quota";

const logger = createLogger('api:tutor:recognize');
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/**
 * POST /api/tutor/recognize
 * 老师讲解里手写提问：把手写白板图片转成文字，供学生发送给老师。
 * 只识别不判分；失败返回 RECOGNIZE_FAILED。
 */
async function handlePost(req: Request, { user }: AuthenticatedContext) {
    const form = await req.formData().catch(() => null);
    if (!form) {
        return badRequest("INVALID_IMAGE");
    }
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
        return badRequest("INVALID_IMAGE");
    }
    if (file.size > MAX_IMAGE_BYTES) {
        return badRequest("IMAGE_TOO_LARGE");
    }
    const language = form.get("language") === "en" ? "en" : "zh";

    const limited = await consumeAiQuota(user, 'reanswer');
    if (limited) return limited;

    try {
        const service = await getAIService({ userId: user.id, kind: 'reanswer' });
        const text = await service.transcribeHandwriting({
            language,
            imageBase64: Buffer.from(await file.arrayBuffer()).toString('base64'),
        });
        if (!text) {
            return badRequest("RECOGNIZE_FAILED");
        }
        logger.info({ length: text.length }, 'Tutor handwriting recognized');
        return Response.json({ text });
    } catch (error) {
        logger.error({ error }, 'Tutor handwriting recognition failed');
        return badRequest("RECOGNIZE_FAILED");
    }
}

export const POST = withUser(handlePost);

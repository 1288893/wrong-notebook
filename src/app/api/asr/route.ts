import { NextResponse } from "next/server";
import { badRequest, createErrorResponse } from "@/lib/api-errors";
import { withUser } from "@/lib/api-handler";
import { createLogger } from "@/lib/logger";
import { getAppConfig } from "@/lib/config";
import { resolveVendorConfig } from "@/lib/ai/vendor-presets";

const logger = createLogger('api:asr');

/** DeepSeek 语音识别：一次请求上传完整音频，返回整段文本 */
const ASR_ENDPOINT = 'https://api.deepseek.com/v1/tools/asr';
/** 官方限制：最大 8 MiB、最长 120 秒 */
const MAX_BYTES = 8 * 1024 * 1024;
/** 上游整段识别最长 120 秒，留出网络余量 */
const UPSTREAM_TIMEOUT_MS = 90_000;

/**
 * 把上游状态码映射成前端能区分的原因。
 *
 * 约定：本接口的所有失败原因都放在响应体的 `message` 字段里（上游原文放在 `details`），
 * `code` 保持 createErrorResponse 的通用错误码（如 BAD_REQUEST）。
 * 前端因此必须优先读 `message`；只读 `code` 会把所有失败压成同一句「识别失败」。
 */
function mapUpstreamStatus(status: number): { code: string; status: number } {
    switch (status) {
        case 400: return { code: 'ASR_BAD_FORMAT', status: 400 };
        case 401: return { code: 'ASR_KEY_INVALID', status: 502 };
        case 402: return { code: 'ASR_NO_BALANCE', status: 502 };
        case 408: return { code: 'ASR_UPLOAD_TIMEOUT', status: 504 };
        case 413: return { code: 'AUDIO_TOO_LARGE', status: 413 };
        case 429: return { code: 'ASR_BUSY', status: 429 };
        case 503:
        case 504: return { code: 'ASR_UNAVAILABLE', status: 503 };
        default: return { code: 'ASR_FAILED', status: 502 };
    }
}

/**
 * POST /api/asr
 * 接收录音（multipart/form-data 的 file 字段，WAV 16 位 PCM 或 Ogg Opus），
 * 转发给 DeepSeek ASR，返回 { text }。语音输入统一走这条通道。
 */
async function handlePost(req: Request) {
    const form = await req.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File) || file.size === 0) {
        return badRequest("INVALID_AUDIO");
    }
    if (file.size > MAX_BYTES) {
        return createErrorResponse("AUDIO_TOO_LARGE", 413);
    }

    // 复用「AI 设置」里 DeepSeek 渠道的 Key；没有配置时明确提示
    const vendor = resolveVendorConfig('deepseek', getAppConfig().deepseek);
    if (!vendor.apiKey) {
        return createErrorResponse("ASR_NOT_CONFIGURED", 400);
    }

    const upstream = new FormData();
    upstream.append('file', file, file.name || 'speech.wav');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    let response: Response;
    try {
        response = await fetch(ASR_ENDPOINT, {
            method: 'POST',
            headers: { Authorization: `Bearer ${vendor.apiKey}` },
            body: upstream,
            signal: controller.signal,
        });
    } catch (error) {
        const aborted = error instanceof Error && error.name === 'AbortError';
        logger.error({ aborted, message: error instanceof Error ? error.message : String(error) }, 'DeepSeek ASR request failed');
        return createErrorResponse(aborted ? 'ASR_TIMEOUT' : 'ASR_UNREACHABLE', 504);
    } finally {
        clearTimeout(timer);
    }

    const data = await response.json().catch(() => null) as {
        text?: string;
        duration_ms?: number;
        error?: { message?: string };
    } | null;

    if (!response.ok) {
        const mapped = mapUpstreamStatus(response.status);
        const upstreamMessage = data?.error?.message ?? null;
        logger.error({ status: response.status, code: mapped.code, upstreamMessage }, 'DeepSeek ASR failed');
        return createErrorResponse(mapped.code, mapped.status, undefined, { upstreamStatus: response.status, upstreamMessage });
    }
    const text = data?.text?.trim();
    if (!text) {
        return createErrorResponse("ASR_EMPTY", 502);
    }
    return NextResponse.json({ text, durationMs: data?.duration_ms ?? null });
}

export const POST = withUser(handlePost);

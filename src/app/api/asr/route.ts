import { NextResponse } from "next/server";
import { badRequest } from "@/lib/api-errors";
import { withUser } from "@/lib/api-handler";
import { createLogger } from "@/lib/logger";
import { getAppConfig } from "@/lib/config";
import { resolveVendorConfig } from "@/lib/ai/vendor-presets";

const logger = createLogger('api:asr');

/** DeepSeek 语音识别：一次请求上传完整音频，返回整段文本 */
const ASR_ENDPOINT = 'https://api.deepseek.com/v1/tools/asr';
/** 官方限制：最大 8 MiB、最长 120 秒 */
const MAX_BYTES = 8 * 1024 * 1024;

/**
 * POST /api/asr
 * 接收录音（multipart/form-data 的 file 字段，WAV 16 位 PCM 或 Ogg Opus），
 * 转发给 DeepSeek ASR，返回 { text }。语音输入在浏览器自带识别不可用时使用这条通道。
 */
async function handlePost(req: Request) {
    const form = await req.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File) || file.size === 0) {
        return badRequest("INVALID_AUDIO");
    }
    if (file.size > MAX_BYTES) {
        return badRequest("AUDIO_TOO_LARGE");
    }

    // 复用「AI 设置」里 DeepSeek 渠道的 Key；没有配置时明确提示
    const vendor = resolveVendorConfig('deepseek', getAppConfig().deepseek);
    if (!vendor.apiKey) {
        return badRequest("ASR_NOT_CONFIGURED");
    }

    const upstream = new FormData();
    upstream.append('file', file, file.name || 'speech.wav');
    const response = await fetch(ASR_ENDPOINT, {
        method: 'POST',
        headers: { Authorization: `Bearer ${vendor.apiKey}` },
        body: upstream,
    });
    const data = await response.json().catch(() => null) as {
        text?: string;
        duration_ms?: number;
        error?: { message?: string };
    } | null;

    if (!response.ok) {
        logger.error({ status: response.status, message: data?.error?.message }, 'DeepSeek ASR failed');
        return badRequest(response.status === 429 ? "ASR_BUSY" : "ASR_FAILED");
    }
    const text = data?.text?.trim();
    if (!text) {
        return badRequest("ASR_EMPTY");
    }
    return NextResponse.json({ text, durationMs: data?.duration_ms ?? null });
}

export const POST = withUser(handlePost);

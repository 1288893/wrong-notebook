import "server-only";

import { getAppConfig } from "@/lib/config";
import { resolveVendorConfig } from "@/lib/ai/vendor-presets";

/** DeepSeek 语音识别：一次请求上传完整音频，返回整段文本 */
const ASR_ENDPOINT = 'https://api.deepseek.com/v1/tools/asr';

export type TranscribeErrorCode =
    | 'ASR_NOT_CONFIGURED'
    | 'ASR_BAD_FORMAT'
    | 'ASR_KEY_INVALID'
    | 'ASR_BUSY'
    | 'ASR_EMPTY'
    | 'ASR_UNREACHABLE'
    | 'ASR_FAILED';

export class TranscribeError extends Error {
    constructor(public code: TranscribeErrorCode) {
        super(code);
    }
}

/** 把音频文件转写为文字；失败时抛出带 code 的 TranscribeError */
export async function transcribeWithDeepSeek(file: File | Blob, filename = 'answer.wav'): Promise<string> {
    const vendor = resolveVendorConfig('deepseek', getAppConfig().deepseek);
    if (!vendor.apiKey) throw new TranscribeError('ASR_NOT_CONFIGURED');

    const upstream = new FormData();
    upstream.append('file', file, filename);

    let response: Response;
    try {
        response = await fetch(ASR_ENDPOINT, {
            method: 'POST',
            headers: { Authorization: `Bearer ${vendor.apiKey}` },
            body: upstream,
            signal: AbortSignal.timeout(90_000),
        });
    } catch {
        throw new TranscribeError('ASR_UNREACHABLE');
    }

    const data = await response.json().catch(() => null) as { text?: string } | null;
    if (!response.ok) {
        if (response.status === 400) throw new TranscribeError('ASR_BAD_FORMAT');
        if (response.status === 401) throw new TranscribeError('ASR_KEY_INVALID');
        if (response.status === 429) throw new TranscribeError('ASR_BUSY');
        throw new TranscribeError('ASR_FAILED');
    }
    const text = data?.text?.trim();
    if (!text) throw new TranscribeError('ASR_EMPTY');
    return text;
}

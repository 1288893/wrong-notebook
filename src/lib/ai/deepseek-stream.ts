import "server-only";

import { getAppConfig } from "@/lib/config";
import { resolveVendorConfig } from "@/lib/ai/vendor-presets";
import type { PromptRequest } from "@/lib/ai/prompts";

/**
 * 直连 DeepSeek 的 OpenAI 兼容接口做逐 token 流式输出。
 *
 * 返回 null 表示不可用（未配置 Key、网络失败、非 2xx），调用方应回退到非流式服务。
 */
export async function streamDeepSeek(
    prompt: PromptRequest,
    onDelta: (text: string) => void,
): Promise<string | null> {
    const vendor = resolveVendorConfig('deepseek', getAppConfig().deepseek);
    if (!vendor.apiKey) return null;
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
                    // 心跳或非 JSON 行
                }
            }
        }
        return text.trim() ? text : null;
    } catch {
        return null;
    }
}

// @vitest-environment node
/**
 * /api/asr：失败原因必须放在响应体的 message 里（前端据此区分未配置 Key、格式错误、
 * 额度不足、服务繁忙等），不能全部压成同一句「识别失败」。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    user: { findUnique: vi.fn() },
    session: { user: { email: 'user@example.com' }, expires: '2099-01-01' } as { user: { email: string }; expires: string } | null,
    config: {} as Record<string, unknown>,
    fetch: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({ prisma: { user: mocks.user } }));
vi.mock('next-auth', () => ({ getServerSession: vi.fn(() => Promise.resolve(mocks.session)) }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@/lib/config', () => ({ getAppConfig: () => mocks.config }));
vi.mock('@/lib/eula/server', () => ({ isEulaPending: () => Promise.resolve(false) }));
vi.mock('@/lib/logger', () => ({
    createLogger: vi.fn(() => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() })),
}));

import { POST } from '@/app/api/asr/route';

function wavFile(): File {
    // 16 位 PCM WAV 的文件头 + 少量静音数据即可，接口不解析内容
    return new File([new Uint8Array(256)], 'speech.wav', { type: 'audio/wav' });
}

function asrRequest(file?: File): Request {
    const form = new FormData();
    if (file) form.append('file', file, file.name);
    return new Request('http://localhost/api/asr', { method: 'POST', body: form });
}

function upstream(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

async function body(res: Response): Promise<{ message?: string; code?: string; details?: { upstreamStatus?: number } }> {
    return await res.json() as { message?: string; code?: string; details?: { upstreamStatus?: number } };
}

describe('/api/asr 错误原因', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.session = { user: { email: 'user@example.com' }, expires: '2099-01-01' };
        mocks.user.findUnique.mockResolvedValue({ id: 'u1', email: 'user@example.com', role: 'user', isActive: true });
        mocks.config = { deepseek: { apiKey: 'sk-test' } };
        vi.stubGlobal('fetch', mocks.fetch);
    });

    it('没有音频文件时返回 INVALID_AUDIO', async () => {
        const res = await POST(asrRequest());
        expect(res.status).toBe(400);
        expect((await body(res)).message).toBe('INVALID_AUDIO');
    });

    it('未配置 DeepSeek Key 时返回 ASR_NOT_CONFIGURED', async () => {
        mocks.config = {};
        const res = await POST(asrRequest(wavFile()));
        expect(res.status).toBe(400);
        expect((await body(res)).message).toBe('ASR_NOT_CONFIGURED');
    });

    it('上游 401 映射为 ASR_KEY_INVALID，并带上游状态码', async () => {
        mocks.fetch.mockResolvedValue(upstream(401, { error: { message: 'invalid api key' } }));
        const res = await POST(asrRequest(wavFile()));
        expect(res.status).toBe(502);
        const parsed = await body(res);
        expect(parsed.message).toBe('ASR_KEY_INVALID');
        expect(parsed.details?.upstreamStatus).toBe(401);
    });

    it('上游 400 映射为 ASR_BAD_FORMAT（音频格式问题）', async () => {
        mocks.fetch.mockResolvedValue(upstream(400, { error: { message: 'bad audio' } }));
        const res = await POST(asrRequest(wavFile()));
        expect(res.status).toBe(400);
        expect((await body(res)).message).toBe('ASR_BAD_FORMAT');
    });

    it('上游 429 映射为 ASR_BUSY，保留 429 状态', async () => {
        mocks.fetch.mockResolvedValue(upstream(429, {}));
        const res = await POST(asrRequest(wavFile()));
        expect(res.status).toBe(429);
        expect((await body(res)).message).toBe('ASR_BUSY');
    });

    it('成功时返回识别文本', async () => {
        mocks.fetch.mockResolvedValue(upstream(200, { text: '今天上海天气怎么样？', duration_ms: 1200 }));
        const res = await POST(asrRequest(wavFile()));
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ text: '今天上海天气怎么样？', durationMs: 1200 });
    });
});

// @vitest-environment jsdom
/**
 * postRaw 传 FormData 时不能默认设置 application/json，
 * 否则浏览器不会加 multipart boundary，服务端 formData() 解析失败（语音判题 400 的根因）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/lib/api-client';

describe('apiClient.postRaw', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('FormData 请求体不设置 Content-Type', async () => {
        const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
        }));
        vi.stubGlobal('fetch', fetchMock);

        const form = new FormData();
        form.append('file', new Blob([new Uint8Array([1, 2, 3])]), 'answer.wav');
        await apiClient.postRaw('/api/practice/grade-voice', form);

        const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
        const headers = new Headers(init?.headers);
        expect(headers.get('content-type')).toBeNull();
    });

    it('字符串请求体仍然使用 application/json', async () => {
        const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
        }));
        vi.stubGlobal('fetch', fetchMock);

        await apiClient.postRaw('/api/demo', JSON.stringify({ a: 1 }));

        const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
        const headers = new Headers(init?.headers);
        expect(headers.get('content-type')).toBe('application/json');
    });
});

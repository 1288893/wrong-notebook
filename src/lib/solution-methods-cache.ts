/**
 * 「生成 3 种解题方法」的本机缓存。
 *
 * 只存在 localStorage：同一台设备上生成过一次后，可以反复查看，
 * 不必每次都调用 AI。不写数据库，因此不会影响题目数据，也不需要迁移。
 */

const PREFIX = 'wrong-notebook:solution-methods:v1:';

/** 单条缓存上限：三种解法通常几 KB，超过这个量说明异常，直接不缓存 */
const MAX_CONTENT_LENGTH = 200_000;

/** 稳定的短哈希：题目文字变化后缓存自动失效，避免看到旧题的解法 */
function hashText(text: string): string {
    let hash = 5381;
    for (let index = 0; index < text.length; index += 1) {
        hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0;
    }
    return (hash >>> 0).toString(36);
}

export function solutionMethodsCacheKey(source: string, id?: string, questionText?: string | null): string {
    return `${PREFIX}${source}:${id ?? 'inline'}:${hashText(questionText ?? '')}`;
}

export function readSolutionMethods(key: string): string | null {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

export function writeSolutionMethods(key: string, methods: string): void {
    try {
        if (methods.length > MAX_CONTENT_LENGTH) return;
        localStorage.setItem(key, methods);
    } catch {
        // 隐私模式或存储已满：只在本次显示，不缓存
    }
}

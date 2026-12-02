/**
 * 「生成 3 种解题方法」的本机缓存。
 *
 * 只存在 localStorage：同一台设备上生成过一次后，可以反复查看，
 * 不必每次都调用 AI。不写数据库，因此不会影响题目数据，也不需要迁移。
 *
 * 容量说明：
 * - 浏览器给每个站点约 5MB（UTF-16，实际可存字符更少），远大于单条解法；
 * - 单条上限 200KB 是安全阀（3 种方法的完整步骤通常 3~10KB，约 20~60 倍余量），
 *   防止一次异常输出把整个站点配额吃光；
 * - 总数上限 30 条，超出后按写入时间淘汰最旧的；
 * - 配额写满时先淘汰旧条目再重试一次，避免「看起来生成了、实际没存上」。
 */

const PREFIX = 'wrong-notebook:solution-methods:v1:';

/** 单条缓存上限：三种解法通常几 KB，超过这个量说明输出异常，不缓存 */
const MAX_CONTENT_LENGTH = 200_000;

/** 最多缓存多少道题，超出后淘汰最旧的 */
const MAX_ENTRIES = 30;

interface CacheEntry {
    v: 1;
    at: number;
    methods: string;
}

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

/** 解析缓存值：兼容旧版本的纯文本格式 */
function parseEntry(raw: string | null): { methods: string; at: number } | null {
    if (!raw) return null;
    if (!raw.startsWith('{')) return { methods: raw, at: 0 };
    try {
        const parsed = JSON.parse(raw) as Partial<CacheEntry>;
        if (typeof parsed.methods === 'string') return { methods: parsed.methods, at: parsed.at ?? 0 };
    } catch {
        // 损坏的条目当作没有
    }
    return null;
}

function cacheKeys(): string[] {
    try {
        return Object.keys(localStorage).filter((key) => key.startsWith(PREFIX));
    } catch {
        return [];
    }
}

/** 按写入时间淘汰，直到不超过 MAX_ENTRIES；keepKey 永远保留 */
function trimEntries(keepKey: string): void {
    try {
        const entries = cacheKeys()
            .filter((key) => key !== keepKey)
            .map((key) => ({ key, at: parseEntry(localStorage.getItem(key))?.at ?? 0 }))
            .sort((left, right) => left.at - right.at);
        const overflow = entries.length - (MAX_ENTRIES - 1);
        for (let index = 0; index < overflow; index += 1) {
            localStorage.removeItem(entries[index].key);
        }
    } catch {
        // 存储不可用或删除失败：放弃淘汰，不影响本次写入的结果
    }
}

export function readSolutionMethods(key: string): string | null {
    try {
        return parseEntry(localStorage.getItem(key))?.methods ?? null;
    } catch {
        return null;
    }
}

export function writeSolutionMethods(key: string, methods: string): void {
    if (methods.length > MAX_CONTENT_LENGTH) return;
    const payload = JSON.stringify({ v: 1, at: Date.now(), methods } satisfies CacheEntry);
    try {
        localStorage.setItem(key, payload);
        trimEntries(key);
        return;
    } catch {
        // 配额写满：先淘汰旧条目再重试一次
    }
    try {
        trimEntries(key);
        localStorage.setItem(key, payload);
    } catch {
        // 隐私模式或仍然写不进去：只在本次显示，不缓存
    }
}

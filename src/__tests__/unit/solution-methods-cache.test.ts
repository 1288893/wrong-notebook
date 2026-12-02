import { beforeEach, describe, expect, it } from 'vitest';
import { readSolutionMethods, solutionMethodsCacheKey, writeSolutionMethods } from '@/lib/solution-methods-cache';

describe('solutionMethodsCacheKey', () => {
    it('来源与 id 不同则 key 不同', () => {
        expect(solutionMethodsCacheKey('error-item', 'a', '题目')).not.toBe(solutionMethodsCacheKey('practice', 'a', '题目'));
        expect(solutionMethodsCacheKey('error-item', 'a', '题目')).not.toBe(solutionMethodsCacheKey('error-item', 'b', '题目'));
    });

    it('题目文字变化会换 key，同一题目稳定', () => {
        const original = solutionMethodsCacheKey('error-item', 'a', '题目一');
        expect(solutionMethodsCacheKey('error-item', 'a', '题目一')).toBe(original);
        expect(solutionMethodsCacheKey('error-item', 'a', '题目二')).not.toBe(original);
    });
});

describe('solutionMethods 缓存读写', () => {
    beforeEach(() => localStorage.clear());

    it('写入后可读回，并兼容旧版纯文本', () => {
        const key = solutionMethodsCacheKey('error-item', 'a', '题目');
        writeSolutionMethods(key, '## 【重点推荐方法】\n解法内容');
        expect(readSolutionMethods(key)).toBe('## 【重点推荐方法】\n解法内容');

        const legacyKey = solutionMethodsCacheKey('error-item', 'b', '老缓存');
        localStorage.setItem(legacyKey, '旧版纯文本解法');
        expect(readSolutionMethods(legacyKey)).toBe('旧版纯文本解法');
    });

    it('超过单条上限的内容不缓存', () => {
        const key = solutionMethodsCacheKey('error-item', 'c', '超长');
        writeSolutionMethods(key, 'x'.repeat(200_001));
        expect(readSolutionMethods(key)).toBeNull();
    });

    it('条目过多时淘汰最旧的，总量不超过上限', () => {
        for (let index = 0; index < 35; index += 1) {
            writeSolutionMethods(solutionMethodsCacheKey('error-item', `q${index}`, `题目${index}`), `解法${index}`);
        }
        const stored = Object.keys(localStorage).filter((key) => key.includes('solution-methods'));
        expect(stored.length).toBeLessThanOrEqual(30);
    });
});

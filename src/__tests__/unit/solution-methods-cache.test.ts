import { describe, expect, it } from 'vitest';
import { solutionMethodsCacheKey } from '@/lib/solution-methods-cache';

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

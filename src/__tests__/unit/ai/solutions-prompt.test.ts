import { describe, expect, it } from 'vitest';
import { generateSolutionsRequest } from '@/lib/ai/prompt-requests';

const request = generateSolutionsRequest('zh', '求 1+2+3 的值', {
    subject: '数学',
    gradeSemester: '初一上',
    questionType: 'calculation',
    knowledgePoints: ['整数加法'],
});

describe('generateSolutionsRequest', () => {
    const payload = JSON.parse(request.user) as { data: Record<string, unknown> };

    it('系统提示词包含三个固定标签与「思路本质不同」的约束', () => {
        expect(request.system).toContain('## 【重点推荐方法】');
        expect(request.system).toContain('## 【一般方法】');
        expect(request.system).toContain('## 【基本方法】');
        expect(request.system).toContain('本质不同');
        // 重点推荐方法必须同时满足效率与技巧两个条件
        expect(request.system).toContain('效率高');
        expect(request.system).toContain('技巧高超');
    });

    it('题目与知识范围通过 data 传入，不出现在系统提示词里', () => {
        expect(request.system).not.toContain('求 1+2+3 的值');
        expect(payload.data.questionText).toBe('求 1+2+3 的值');
        expect(payload.data.knowledgePoints).toEqual(['整数加法']);
        expect(payload.data.subject).toBe('数学');
        expect(payload.data.questionType).toBe('calculation');
    });
});

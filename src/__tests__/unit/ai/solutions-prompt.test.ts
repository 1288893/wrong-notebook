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

    it('解题步骤要求按高考阅卷标准写全，不能只给关键步骤', () => {
        expect(request.system).toContain('高考阅卷');
        expect(request.system).toContain('不能只写关键步骤');
        // 允许标注关键步骤，但必须在完整步骤之上
        expect(request.system).toContain('关键步骤');
        expect(request.system).toContain('不能以标注代替完整过程');
    });

    it('先自动评级学段，并按对应学段标准写步骤', () => {
        expect(request.system).toContain('【题目评级】');
        expect(request.system).toContain('小学');
        expect(request.system).toContain('初中');
        expect(request.system).toContain('高中');
        // 评级放在最前面，且只输出一次
        expect(request.system).toContain('放在最前面');
        expect(request.system).toContain('不要再重复评级');
    });

    it('题目与知识范围通过 data 传入，不出现在系统提示词里', () => {
        expect(request.system).not.toContain('求 1+2+3 的值');
        expect(payload.data.questionText).toBe('求 1+2+3 的值');
        expect(payload.data.knowledgePoints).toEqual(['整数加法']);
        expect(payload.data.subject).toBe('数学');
        expect(payload.data.questionType).toBe('calculation');
    });
});

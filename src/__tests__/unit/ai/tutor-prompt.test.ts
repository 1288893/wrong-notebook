import { describe, expect, it } from 'vitest';
import { generateTutorRequest } from '@/lib/ai/prompt-requests';

const request = generateTutorRequest({
    mode: 'hint',
    scope: 'analysis',
    language: 'zh',
    questionText: '求 2x+1=5 的解',
    answerText: 'x=2',
    gradeSemester: '初一上',
    subject: '数学',
    knowledgePoints: ['一元一次方程'],
    history: [
        { role: 'user', content: '不会做' },
        { role: 'assistant', content: '先想想怎么把 1 移走' },
    ],
    message: '下一步呢',
});

const payload = JSON.parse(request.user) as { data: Record<string, unknown> };

describe('generateTutorRequest', () => {
    it('两种讲法的规则都写在系统提示词里', () => {
        expect(request.system).toContain('完整讲解');
        expect(request.system).toContain('思路引导');
        // 思路引导必须明确不给答案
        expect(request.system).toContain('绝对不要给出最终答案');
    });

    it('思路引导包含三种思路的定义（重点推荐/一般/基本）', () => {
        expect(request.system).toContain('重点推荐思路引导');
        expect(request.system).toContain('一般思路引导');
        expect(request.system).toContain('基本思路引导');
    });

    it('scope 决定讲解范围：解析范围要求逐步讲前因后果', () => {
        expect(request.system).toContain('本轮讲解范围：解析');
        expect(request.system).toContain('前因后果');
    });

    it('题目、历史与学生的话通过 data 传入，不出现在系统提示词里', () => {
        expect(request.system).not.toContain('求 2x+1=5 的解');
        expect(payload.data.questionText).toBe('求 2x+1=5 的解');
        expect(payload.data.mode).toBe('hint');
        expect(payload.data.scope).toBe('analysis');
        expect(payload.data.message).toBe('下一步呢');
        expect(payload.data.history).toHaveLength(2);
        expect(payload.data.subject).toBe('数学');
    });
});

import { describe, expect, it } from 'vitest';
import { generateBoardSummaryRequest } from '@/lib/ai/prompt-requests';

const request = generateBoardSummaryRequest({
    language: 'zh',
    conversation: '学生：这一步为什么移项？\n老师：因为两边同时减 1。',
    questionText: '解方程 2x+1=5',
    scope: 'analysis',
    gradeSemester: '初一上',
});

const payload = JSON.parse(request.user) as { data: Record<string, unknown> };

describe('generateBoardSummaryRequest', () => {
    it('要求按固定结构整理对话', () => {
        expect(request.system).toContain('讨论到哪一步');
        expect(request.system).toContain('卡住/不清楚的地方');
        expect(request.system).toContain('下一步建议');
    });

    it('对话与题目通过 data 传入', () => {
        expect(payload.data.conversation).toContain('为什么移项');
        expect(payload.data.questionText).toBe('解方程 2x+1=5');
        expect(payload.data.scope).toBe('analysis');
    });
});

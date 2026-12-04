import { describe, expect, it } from 'vitest';
import { generateExplainStepRequest } from '@/lib/ai/prompt-requests';

const request = generateExplainStepRequest({
    language: 'zh',
    questionText: '已知 a1=1，q=2，求第 n 项',
    answerText: 'an = 2^{n-1}',
    analysis: '由等比数列通项公式可得 an = a1·q^{n-1}',
    selectedText: 'an = a1·q^{n-1}',
    gradeSemester: '高一上',
    subject: '数学',
    knowledgePoints: ['等比数列'],
});

const payload = JSON.parse(request.user) as { data: Record<string, unknown> };

describe('generateExplainStepRequest', () => {
    it('系统提示词要求只讲选中片段，并覆盖作用、依据与误区', () => {
        expect(request.system).toContain('只讲清楚');
        expect(request.system).toContain('依据');
        expect(request.system).toContain('常见误区');
        expect(request.system).not.toContain('已知 a1=1');
    });

    it('题目、解析与选中片段通过 data 传入', () => {
        expect(payload.data.questionText).toBe('已知 a1=1，q=2，求第 n 项');
        expect(payload.data.referenceAnalysis).toContain('等比数列通项公式');
        expect(payload.data.selectedText).toBe('an = a1·q^{n-1}');
        expect(payload.data.subject).toBe('数学');
    });
});

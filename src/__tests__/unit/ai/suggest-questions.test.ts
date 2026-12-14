import { describe, expect, it } from 'vitest';
import { generateSuggestQuestionsRequest } from '@/lib/ai/prompt-requests';

const request = generateSuggestQuestionsRequest({
    scope: 'solutions',
    kind: 'starters',
    language: 'zh',
    questionText: '已知 a1=1，q=2，求前 n 项和',
    analysis: '【重点推荐方法】…【一般方法】…【基本方法】…',
    gradeSemester: '高一上',
    subject: '数学',
});

const payload = JSON.parse(request.user) as { data: Record<string, unknown> };

describe('generateSuggestQuestionsRequest', () => {
    it('区分开场问题与追问，并要求输出 3 个 JSON 问题', () => {
        expect(request.system).toContain('starters');
        expect(request.system).toContain('followups');
        expect(request.system).toContain('{"questions"');
        expect(request.system).toContain('3 个');
        expect(request.system).toContain('LaTeX');
        expect(request.system).toContain('$');
    });

    it('范围、类型与题目内容通过 data 传入', () => {
        expect(payload.data.scope).toBe('solutions');
        expect(payload.data.kind).toBe('starters');
        expect(payload.data.questionText).toContain('a1=1');
        expect(payload.data.referenceAnalysis).toContain('重点推荐方法');
    });
});

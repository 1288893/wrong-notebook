import { describe, expect, it } from 'vitest';
import { normalizeHandwritingGrade, normalizeTranscriptOnly, normalizeTranscriptMath } from '@/lib/ai/handwriting';
import { generateHandwritingGradeRequest, generateHandwritingTranscribeRequest } from '@/lib/ai/prompt-requests';

describe('normalizeHandwritingGrade', () => {
    it('把评分点满分对齐到题目总分，并按步求和', () => {
        const result = normalizeHandwritingGrade({
            transcript: '解：……',
            maxScore: 12,
            score: 9,
            steps: [
                { index: 1, content: '写出条件', score: 2, maxScore: 2, comment: '完整' },
                { index: 2, content: '列方程', score: 3, maxScore: 5, comment: '漏定义域' },
                { index: 3, content: '求解', score: 4, maxScore: 5, comment: '' },
            ],
            summary: '思路正确',
        });

        expect(result).not.toBeNull();
        expect(result!.fallback).toBe(false);
        expect(result!.steps.reduce((sum, step) => sum + step.maxScore, 0)).toBe(result!.maxScore);
        expect(result!.steps.reduce((sum, step) => sum + step.score, 0)).toBe(result!.score);
    });

    it('单步得分不超过该步满分', () => {
        const result = normalizeHandwritingGrade({
            transcript: 'x',
            maxScore: 5,
            score: 99,
            steps: [{ index: 1, content: '步骤', score: 99, maxScore: 5, comment: '' }],
        });
        expect(result!.steps[0].score).toBe(5);
        expect(result!.score).toBe(5);
    });

    it('识别失败时返回 null（触发重试）', () => {
        expect(normalizeHandwritingGrade({ transcript: '', maxScore: 5, score: 1, steps: [] })).toBeNull();
        expect(normalizeHandwritingGrade('not json')).toBeNull();
    });

    it('只识别文字的回退结果标记 fallback', () => {
        const result = normalizeTranscriptOnly({ transcript: '学生写的步骤' });
        expect(result).toEqual({
            transcript: '学生写的步骤', maxScore: null, score: null, steps: [], summary: null, fallback: true,
        });
    });

    it('识别文字里的 \\( \\) 与 \\[ \\] 统一成 $...$ 格式', () => {
        const result = normalizeTranscriptOnly({
            transcript: '由 \\(a_{n+1}=3a_n+2^{n+1}\\) 得 \\[b_n=\\frac{a_n}{2^n}\\] 且 \\\\frac{1}{2}',
        });
        expect(result!.transcript).toBe('由 $a_{n+1}=3a_n+2^{n+1}$ 得 $$b_n=\\frac{a_n}{2^n}$$ 且 \\frac{1}{2}');
    });

    it('转写提示词强制公式使用 $...$ 并给出正反示例', () => {
        const request = generateHandwritingTranscribeRequest('zh');
        expect(request.system).toContain('所有数学式子必须用 $ ... $ 包裹');
        expect(request.system).toContain('禁止裸写');
        expect(request.system).toContain('正确示例');
        expect(request.system).toContain('错误示例');
    });

    it('normalizeTranscriptMath 单独转换函数', () => {
        expect(normalizeTranscriptMath('x \\in (0,1)')).toBe('x \\in (0,1)');
        expect(normalizeTranscriptMath('\\(x^2\\)')).toBe('$x^2$');
    });
});

describe('handwriting prompts', () => {
    it('判分提示词要求评分点、总分与 JSON 输出', () => {
        const request = generateHandwritingGradeRequest({
            language: 'zh',
            questionText: '解方程 2x+1=5',
            answerText: 'x=2',
            transcriptOverride: null,
        });
        expect(request.system).toContain('评分点');
        expect(request.system).toContain('"transcript"');
        expect(request.system).toContain('0.5');
    });

    it('回退提示词只要求转写文字', () => {
        const request = generateHandwritingTranscribeRequest('zh');
        expect(request.system).toContain('{"transcript"');
        expect(request.system).not.toContain('"steps"');
    });
});

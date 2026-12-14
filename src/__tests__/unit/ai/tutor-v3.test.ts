import { describe, expect, it } from 'vitest';
import { normalizeTutorAnalysis, compactTutorAnalysis } from '@/lib/ai/tutor-analysis';
import type { TutorAnalysis } from '@/lib/ai/tutor-analysis';
import { generateTutorRequest, generateTutorAnalysisRequest, generateSimilarQuestionRequest } from '@/lib/ai/prompt-requests';
import { STRATEGY_LIBRARY } from '@/lib/ai/prompts/v3/tse';
import { generateTutorAnalysisPrompt } from '@/lib/ai/prompts/v3/tse';

const analysisRaw = {
    problem: {
        knowledgeModules: ['函数', '导数'],
        problemType: '导数压轴题',
        target: '求参数取值范围',
        conditions: ['f(x) 在 (0, +∞) 单调递增', 'f(1)=0'],
        prerequisites: ['导数与单调性', '分离参数'],
    },
    diagnosis: { knowledge: 4, structure: 5, thinking: 5, calculation: 3, mainObstacle: '突破口识别困难' },
    breakthrough: { condition: 'f(1)=0', reason: '把端点条件代入可先定参数范围，再验证充分性' },
    conditionLinks: ['f(1)=0 与单调性结合可确定参数下界'],
    reverseAnalysis: { goal: 'f\'(x)≥0 恒成立', needs: '分离参数后求最值', bridge: '作差/换元构造新函数' },
    candidates: [
        { name: '分离参数法', category: '关系转化', why: '参数与变量可分离', uses: '单调性', requires: '分母不为零', risk: '讨论符号', score: 88 },
        { name: '构造函数法', category: '构造创新', why: '结构像导数定义', uses: '端点条件', requires: '构造目标明确', risk: '不易想到', score: 76 },
    ],
    selectedStrategy: { name: '分离参数法', reason: '计算量小且条件匹配', alternative: '构造函数法', rejected: '直接求导分类过多' },
    route: [
        { step: 1, goal: '分离参数', condition: 'x>0', method: '恒等变形', conclusion: 'a ≥ g(x)' },
        { step: 2, goal: '求 g(x) 最大值', condition: '导数', method: '求导', conclusion: '最大值为 2' },
    ],
    teachingFocus: ['条件与目标的联系', '分类讨论完备性'],
    validation: { risks: ['分母符号', '取等条件'], answerCheck: '代回检验端点' },
    transfer: { coreIdea: '端点条件先定范围再证充分', conditionChange: '把单调递增改为恒成立' },
};

describe('V3: TutorAnalysis 规范化', () => {
    it('合法分析被规范化，分数与难度钳制在范围内', () => {
        const raw = JSON.parse(JSON.stringify(analysisRaw)) as typeof analysisRaw;
        raw.diagnosis.thinking = 9;
        raw.candidates[0].score = 200;
        const result = normalizeTutorAnalysis(raw);
        expect(result).not.toBeNull();
        expect(result!.diagnosis.thinking).toBe(5);
        expect(result!.candidates[0].score).toBe(100);
        expect(result!.candidates).toHaveLength(2);
    });

    it('缺少候选或字段时返回 null（触发重试/降级）', () => {
        expect(normalizeTutorAnalysis({ ...analysisRaw, candidates: [] })).toBeNull();
        expect(normalizeTutorAnalysis({ ...analysisRaw, diagnosis: { knowledge: 1 } })).toBeNull();
    });

    it('精简摘要保留教学必需字段且不含候选评分明细以外内容', () => {
        const analysis = normalizeTutorAnalysis(analysisRaw) as TutorAnalysis;
        const compact = compactTutorAnalysis(analysis);
        expect(compact).toMatchObject({
            selectedStrategy: expect.objectContaining({ name: '分离参数法' }),
            teachingFocus: expect.arrayContaining(['条件与目标的联系']),
        });
        expect(JSON.stringify(compact)).not.toContain('"score":88');
    });
});

describe('V3: 讲题提示词模块化', () => {
    const analysis = normalizeTutorAnalysis(analysisRaw) as TutorAnalysis;
    const request = generateTutorRequest({
        scope: 'question',
        mode: 'hint',
        language: 'zh',
        questionText: '已知函数 f(x)…',
        message: '我不会',
        hintLevel: 3,
        teachingDifficulty: 'advanced',
        tutorAnalysis: analysis,
    });

    it('注入教学原则、质量自检、多路径与学生解法模块', () => {
        expect(request.system).toContain('数学正确性高于教学形式');
        expect(request.system).toContain('数学质量自检');
        expect(request.system).toContain('多路径与动态调整');
        expect(request.system).toContain('学生自主解法');
    });

    it('注入 TSE 分析（突破口、策略、教学重点）', () => {
        expect(request.system).toContain('教学分析（TSE');
        expect(request.system).toContain('分离参数法');
        expect(request.system).toContain('条件与目标的联系');
    });

    it('提示等级映射到 L1~L5，教学难度映射到基础/适中/深入', () => {
        expect(request.system).toContain('L3 知识启发');
        expect(request.system).toContain('教学深度：深入');
        const basic = generateTutorRequest({
            scope: 'question', mode: 'hint', language: 'zh', questionText: 'q', message: 'm',
            hintLevel: 1, teachingDifficulty: 'basic',
        });
        expect(basic.system).toContain('L1 观察启发');
        expect(basic.system).toContain('教学深度：基础');
    });

    it('不要求在输出中暴露内部思维链，只要求可解释依据', () => {
        expect(request.system).toContain('不要输出内部思考过程');
        expect(request.system).not.toContain('chain-of-thought 步骤');
    });

    it('data 中带有 hintLevel 与教学难度', () => {
        const payload = JSON.parse(request.user) as { data: Record<string, unknown> };
        expect(payload.data.hintLevel).toBe(3);
        expect(payload.data.teachingDifficulty).toBe('advanced');
    });
});

describe('V3: TSE 分析提示词与策略库', () => {
    it('策略库覆盖六类策略且每类都有适用条件/前置/风险', () => {
        const categories = new Set(STRATEGY_LIBRARY.map((item) => item.category));
        expect([...categories].sort()).toEqual(['关系转化', '函数方程', '基础分析', '几何图形', '逻辑推理', '构造创新'].sort());
        for (const item of STRATEGY_LIBRARY) {
            expect(item.appliesWhen.length).toBeGreaterThan(0);
            expect(item.prerequisites.length).toBeGreaterThan(0);
            expect(item.risk.length).toBeGreaterThan(0);
        }
    });

    it('分析提示词要求四维难度、候选策略、评分权重与路线', () => {
        const prompt = generateTutorAnalysisPrompt('zh');
        expect(prompt).toContain('知识、结构、思维、运算');
        expect(prompt).toContain('条件匹配 30%');
        expect(prompt).toContain('候选策略');
        expect(prompt).toContain('route');
        expect(prompt).toContain('不要展示你的内部推理过程');
    });

    it('分析请求通过 data 传题目与参考答案', () => {
        const request = generateTutorAnalysisRequest({
            language: 'zh',
            questionText: '已知函数 f(x)…',
            answerText: 'a≥2',
            analysis: '解析内容',
            gradeSemester: '高三',
            subject: '数学',
        });
        const payload = JSON.parse(request.user) as { data: Record<string, unknown> };
        expect(payload.data.questionText).toContain('f(x)');
        expect(payload.data.referenceAnswer).toBe('a≥2');
        expect(request.system).toContain('只输出一个 JSON');
    });
});

describe('V3: 举一反三三个层次', () => {
    it('条件变式要求改变关键条件，不能只换数字', () => {
        const request = generateSimilarQuestionRequest('zh', '原题', ['导数'], 'medium', {}, '高三', 'condition');
        expect(request.system).toContain('条件变式');
        expect(request.system).toContain('不能只是更换数字');
        const payload = JSON.parse(request.user) as { data: Record<string, unknown> };
        expect(payload.data.tier).toBe('condition');
    });

    it('综合变式要求跨模块结合', () => {
        const request = generateSimilarQuestionRequest('zh', '原题', ['导数'], 'medium', {}, '高三', 'comprehensive');
        expect(request.system).toContain('综合变式');
        expect(request.system).toContain('其他知识模块');
    });

    it('默认是基础变式', () => {
        const request = generateSimilarQuestionRequest('zh', '原题', ['导数'], 'medium', {}, '高三');
        expect(request.system).toContain('基础变式');
        expect(JSON.parse(request.user).data.tier).toBe('basic');
    });
});

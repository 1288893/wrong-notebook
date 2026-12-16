import "server-only";

import type { AIService } from '../types';
import type { LLMClient } from '../llm-client';
import { FigureService } from './figure-service';
import { QuestionService } from './question-service';
import { GradingService } from './grading-service';
import { VisualAidService } from './visual-aid-service';
import { ContentProcessingService } from './content-processing-service';
import { TutorService } from './tutor-service';

export { FigureService, MIN_FIGURE_REDRAW_MS } from './figure-service';
export type { FigureOptions } from './figure-service';
export { QuestionService } from './question-service';
export { GradingService } from './grading-service';
export { VisualAidService } from './visual-aid-service';
export { ContentProcessingService } from './content-processing-service';
export { TutorService } from './tutor-service';

export interface AIDomainServices {
    readonly figure: FigureService;
    readonly question: QuestionService;
    readonly grading: GradingService;
    readonly visualAid: VisualAidService;
    readonly content: ContentProcessingService;
    /** 本 fork 扩展：老师讲解 / 手写判分 / 三种解法 */
    readonly tutor: TutorService;
}

/** 通过组合方式为任意 LLMClient 构建独立的领域 Service */
export function createDomainServices(client: LLMClient): AIDomainServices {
    const figure = new FigureService(client);
    const question = new QuestionService(client, figure);
    const grading = new GradingService(client);
    const visualAid = new VisualAidService(client);
    const content = new ContentProcessingService(client);
    const tutor = new TutorService(client);
    return { figure, question, grading, visualAid, content, tutor };
}

/** 将领域 Service 组合为统一的 AIService 门面 */
export function createAIService(client: LLMClient, services: AIDomainServices = createDomainServices(client)): AIService {
    return {
        analyzeImage: (...args) => services.question.analyzeImage(...args),
        recognizeGrade: (...args) => services.question.recognizeGrade(...args),
        generateSimilarQuestion: (...args) => services.question.generateSimilarQuestion(...args),
        reanswerQuestion: (...args) => services.question.reanswerQuestion(...args),
        suggestKnowledgeTags: (...args) => services.question.suggestKnowledgeTags(...args),
        generateFigureSvg: (...args) => services.figure.generateFigureSvg(...args),
        generateAnalysisFigure: (...args) => services.figure.generateAnalysisFigure(...args),
        evaluateMastery: (...args) => services.grading.evaluateMastery(...args),
        gradeAnswer: (...args) => services.grading.gradeAnswer(...args),
        gradeExamAnswer: (...args) => services.grading.gradeExamAnswer(...args),
        analyzeForGeogebra: (...args) => services.visualAid.analyzeForGeogebra(...args),
        generateSvgAnimation: (...args) => services.visualAid.generateSvgAnimation(...args),
        generateSvgNarration: (...args) => services.visualAid.generateSvgNarration(...args),
        fixLatex: (...args) => services.content.fixLatex(...args),
        splitQuestions: (...args) => services.content.splitQuestions(...args),
        fixQuestionText: (...args) => services.content.fixQuestionText(...args),
        solveWithThreeMethods: (...args) => services.tutor.solveWithThreeMethods(...args),
        tutorReply: (...args) => services.tutor.tutorReply(...args),
        explainStep: (...args) => services.tutor.explainStep(...args),
        suggestTutorQuestions: (...args) => services.tutor.suggestTutorQuestions(...args),
        summarizeBoard: (...args) => services.tutor.summarizeBoard(...args),
        gradeHandwriting: (...args) => services.tutor.gradeHandwriting(...args),
        analyzeTutorProblem: (...args) => services.tutor.analyzeTutorProblem(...args),
        verifyTutorSolution: (...args) => services.tutor.verifyTutorSolution(...args),
        transcribeHandwriting: (...args) => services.tutor.transcribeHandwriting(...args),
    };
}

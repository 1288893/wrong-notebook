"use client";

import { apiClient } from "@/lib/api-client";

export interface HandwritingStep {
    index: number;
    content: string;
    score: number;
    maxScore: number;
    comment: string;
}

export interface HandwritingGradeResponse {
    transcript: string;
    maxScore: number | null;
    score: number | null;
    steps: HandwritingStep[];
    summary: string | null;
    fallback: boolean;
}

interface RequestParams {
    /** 手写图片；使用编辑后的文字重新判分时可省略 */
    file?: Blob | null;
    /** 学生编辑后的识别文字；提供时服务端不再 OCR */
    transcript?: string;
    errorItemId?: string | null;
    practiceQuestionId?: string | null;
    language: "zh" | "en";
}

/** 手写作答判分请求 */
export function requestHandwritingGrade(params: RequestParams): Promise<HandwritingGradeResponse> {
    const form = new FormData();
    if (params.file) form.append("file", params.file, "answer.png");
    if (params.transcript?.trim()) form.append("transcript", params.transcript.trim());
    if (params.errorItemId) form.append("errorItemId", params.errorItemId);
    if (params.practiceQuestionId) form.append("practiceQuestionId", params.practiceQuestionId);
    form.append("language", params.language);

    return apiClient.postRaw<HandwritingGradeResponse>("/api/practice/grade-drawing", form, {
        timeout: 180_000,
        recoverable: true,
    });
}

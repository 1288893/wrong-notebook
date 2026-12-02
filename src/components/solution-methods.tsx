"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MarkdownRenderer } from "@/components/markdown-renderer";
import { useLanguage } from "@/contexts/LanguageContext";
import { ApiError, apiClient } from "@/lib/api-client";
import { getApiErrorMessage } from "@/lib/error-message";
import { toast } from "@/lib/feedback";

/** 三种解法较长，等待上限与「重新生成解答」一致 */
const SOLUTIONS_TIMEOUT_MS = 10 * 60 * 1000;

export type SolutionSource = 'error-item' | 'practice' | 'exam' | 'inline';

interface SolutionMethodsProps {
    source: SolutionSource;
    /** error-item / practice / exam 的题目 id */
    id?: string;
    /** inline 时可选：原错题 id，用于对齐学科、年级与知识点 */
    errorItemId?: string;
    questionText?: string | null;
    answerText?: string | null;
    analysis?: string | null;
    /** 原有解析内容；生成三种解法后由结果覆盖显示 */
    children: ReactNode;
}

/**
 * 解析区下方的「生成3种解题方法」入口。
 *
 * 点击后按来源让服务端重新读取题目与知识范围，生成三种思路不同的解法；
 * 结果直接覆盖原解析展示，可一键返回原解析。
 */
export function SolutionMethods({ source, id, errorItemId, questionText, answerText, analysis, children }: SolutionMethodsProps) {
    const { t, language } = useLanguage();
    const [methods, setMethods] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    const generate = async () => {
        setLoading(true);
        try {
            const data = await apiClient.post<{ methods: string }>('/api/solutions', {
                source,
                ...(id ? { id } : {}),
                ...(errorItemId ? { errorItemId } : {}),
                ...(questionText ? { questionText } : {}),
                ...(answerText ? { answerText } : {}),
                ...(analysis ? { analysis } : {}),
                language,
            }, { timeout: SOLUTIONS_TIMEOUT_MS, recoverable: true });
            setMethods(data.methods);
        } catch (error) {
            const detail = error instanceof ApiError ? getApiErrorMessage(error) : undefined;
            toast.error(detail || t.solutionMethods.failed);
        } finally {
            setLoading(false);
        }
    };

    if (methods) {
        return (
            <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold">{t.solutionMethods.title}</h4>
                    <Button variant="ghost" size="sm" onClick={() => setMethods(null)}>{t.solutionMethods.back}</Button>
                </div>
                <MarkdownRenderer content={methods} />
            </div>
        );
    }

    return (
        <div className="space-y-2">
            {children}
            <Button variant="outline" size="sm" onClick={() => void generate()} disabled={loading}>
                {loading ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1 h-4 w-4" />}
                {loading ? t.solutionMethods.running : t.solutionMethods.button}
            </Button>
        </div>
    );
}

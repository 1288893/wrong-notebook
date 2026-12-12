"use client";

import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MarkdownRenderer } from "@/components/markdown-renderer";
import { Explainable } from "@/components/explain/explainable";
import { useLanguage } from "@/contexts/LanguageContext";
import { ApiError, apiClient } from "@/lib/api-client";
import { getApiErrorMessage } from "@/lib/error-message";
import { toast } from "@/lib/feedback";
import { readSolutionMethods, solutionMethodsCacheKey, writeSolutionMethods } from "@/lib/solution-methods-cache";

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
    /** 提供时在解法上方显示「老师讲解」，把当前解法全文交给讲解面板 */
    onTeacherExplain?: (methods: string) => void;
}

/**
 * 解析区下方的「生成3种解题方法」入口。
 *
 * 点击后按来源让服务端重新读取题目与知识范围，生成三种思路不同的解法；
 * 结果直接覆盖原解析展示，可一键返回原解析。
 * 生成结果缓存在本机：返回后可以再次打开查看，不会重复调用 AI。
 */
export function SolutionMethods({ source, id, errorItemId, questionText, answerText, analysis, children, onTeacherExplain }: SolutionMethodsProps) {
    const { t, language } = useLanguage();
    // 当前展示的解法；null 表示显示原解析
    const [methods, setMethods] = useState<string | null>(null);
    // 本机已缓存的解法（可能是之前生成过的）
    const [cached, setCached] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    // 题目文字参与缓存键：题目改过之后不会看到旧题的解法
    const cacheKey = useMemo(
        () => solutionMethodsCacheKey(source, id, questionText ?? analysis ?? ''),
        [source, id, questionText, analysis],
    );

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- 读取本机缓存，恢复之前生成过的解法
        setCached(readSolutionMethods(cacheKey));
        setMethods(null);
    }, [cacheKey]);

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
            setCached(data.methods);
            writeSolutionMethods(cacheKey, data.methods);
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
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold">{t.solutionMethods.title}</h4>
                    <div className="flex items-center gap-1">
                        {onTeacherExplain && (
                            <Button variant="ghost" size="sm" onClick={() => onTeacherExplain(methods)}>
                                {t.tutor.title}
                            </Button>
                        )}
                        <Button variant="ghost" size="sm" onClick={() => void generate()} disabled={loading}>
                            {loading ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
                            {loading ? t.solutionMethods.running : t.solutionMethods.regenerate}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setMethods(null)}>{t.solutionMethods.back}</Button>
                    </div>
                </div>
                <Explainable context={{ questionText: questionText ?? undefined, analysis: analysis ?? undefined }}>
                    <MarkdownRenderer content={methods} />
                </Explainable>
            </div>
        );
    }

    return (
        <div className="space-y-2">
            {children}
            <div className="flex flex-wrap items-center gap-2">
                {cached && (
                    <Button variant="outline" size="sm" onClick={() => setMethods(cached)}>
                        <Sparkles className="mr-1 h-4 w-4" />
                        {t.solutionMethods.viewSaved}
                    </Button>
                )}
                <Button variant={cached ? 'ghost' : 'outline'} size="sm" onClick={() => void generate()} disabled={loading}>
                    {loading ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1 h-4 w-4" />}
                    {loading ? t.solutionMethods.running : cached ? t.solutionMethods.regenerate : t.solutionMethods.button}
                </Button>
            </div>
        </div>
    );
}

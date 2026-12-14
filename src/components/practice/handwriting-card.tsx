"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MarkdownRenderer } from "@/components/markdown-renderer";
import { useLanguage } from "@/contexts/LanguageContext";
import type { HandwritingGradeResponse } from "@/lib/practice/handwriting-client";

interface HandwritingCardProps {
    result: HandwritingGradeResponse;
    busy?: boolean;
    onRegrade: (transcript: string) => void;
}

/** 手写作答的判分结果：总分、分步得分、识别文字（可改后重判） */
export function HandwritingCard({ result, busy, onRegrade }: HandwritingCardProps) {
    const { t } = useLanguage();
    const [edited, setEdited] = useState<string | null>(null);
    const transcript = edited ?? result.transcript;

    const ratio = result.score !== null && result.maxScore ? result.score / result.maxScore : null;

    return (
        <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">{t.practice.handwritingResult ?? t.practice.handwriting}</p>
                {result.score !== null && result.maxScore !== null && (
                    <span className={`rounded-full px-3 py-1 text-sm font-semibold ${
                        ratio !== null && ratio >= 0.6
                            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                            : "bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
                    }`}>
                        {t.practice.handwritingScore}: {result.score}/{result.maxScore}
                    </span>
                )}
            </div>

            {result.fallback && (
                <p className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                    {t.practice.handwritingFallback}
                </p>
            )}

            {result.steps.length > 0 && (
                <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-medium">{t.practice.handwritingSteps}</p>
                        {result.score !== null && result.maxScore !== null && (
                            <span className="text-sm font-semibold">
                                {t.practice.handwritingScore}: {result.score}/{result.maxScore}
                            </span>
                        )}
                    </div>
                    <ul className="space-y-1">
                        {result.steps.map((step) => (
                            <li key={step.index} className="flex items-start justify-between gap-2 rounded border bg-background px-2 py-1.5 text-sm">
                                <div className="min-w-0 space-y-0.5">
                                    <MarkdownRenderer content={step.content} />
                                    {step.comment && (
                                        <MarkdownRenderer content={step.comment} className="text-xs text-muted-foreground" />
                                    )}
                                </div>
                                <span className="shrink-0 font-mono text-xs">{step.score}/{step.maxScore}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {result.summary && (
                <div className="text-sm">
                    <p className="mb-1 font-medium">{t.practice.handwritingSummary}</p>
                    <MarkdownRenderer content={result.summary} />
                </div>
            )}

            <div className="space-y-1.5">
                <p className="text-sm font-medium">{t.practice.handwritingTranscript}</p>
                <textarea
                    value={transcript}
                    onChange={(event) => setEdited(event.target.value)}
                    rows={5}
                    className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                />
                <div className="rounded-md border bg-background px-3 py-2">
                    <p className="mb-1 text-xs text-muted-foreground">{t.practice.handwritingPreview}</p>
                    <MarkdownRenderer content={transcript} />
                </div>
                <div className="flex justify-end">
                    <Button type="button" size="sm" variant="outline" onClick={() => onRegrade(transcript)} disabled={busy || !transcript.trim()}>
                        {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                        {t.practice.handwritingRegrade}
                    </Button>
                </div>
            </div>
        </div>
    );
}

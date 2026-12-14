"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "@/contexts/LanguageContext";
import { apiClient } from "@/lib/api-client";
import { matchAnswer } from "@/lib/answer-match";
import { getApiErrorMessage } from "@/lib/error-message";
import { frontendLogger } from "@/lib/frontend-logger";
import { toast } from "@/lib/feedback";
import type { ParsedQuestion } from "@/lib/ai/types";
import type { PracticeQuestionDetail, PracticeResult } from "@/types/api";

const DEFAULT_TIMEOUT = 180000;

const SUBJECTS = ["数学", "科学", "物理", "化学", "生物", "英语", "语文", "历史", "地理", "政治", "其他"] as const;


/**
 * 历史练习题的重复作答状态：读取已生成的题目与作答记录，判题与保存均不重新调用生成接口。
 */
export function usePracticeQuestionSession(questionId: string) {
    const { t, language } = useLanguage();
    const [detail, setDetail] = useState<PracticeQuestionDetail | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [showAnswer, setShowAnswer] = useState(false);
    const [userAnswer, setUserAnswer] = useState("");
    /** 语音作答：有录音时提交走语音判题接口 */
    const [voiceBlob, setVoiceBlob] = useState<Blob | null>(null);
    const [notes, setNotes] = useState("");
    const [isSubmitted, setIsSubmitted] = useState(false);
    const [isCorrect, setIsCorrect] = useState<boolean | null>(null);
    const [grading, setGrading] = useState(false);
    const [gradeReason, setGradeReason] = useState<string | null>(null);
    const [gradeFailed, setGradeFailed] = useState(false);
    /** 判题失败时的具体原因（如 ASR_BAD_FORMAT），便于排查 */
    const [gradeFailReason, setGradeFailReason] = useState<string | null>(null);

    const reload = async () => {
        try {
            const data = await apiClient.get<PracticeQuestionDetail>(`/api/practice/questions/${encodeURIComponent(questionId)}`);
            setDetail(data);
        } catch (err) {
            setError(getApiErrorMessage(err) || t.practice.errors?.default || "Failed to load");
        }
    };

    useEffect(() => {
        let cancelled = false;
        apiClient.get<PracticeQuestionDetail>(`/api/practice/questions/${encodeURIComponent(questionId)}`)
            .then((data) => { if (!cancelled) setDetail(data); })
            .catch((err) => { if (!cancelled) setError(getApiErrorMessage(err) || t.practice.errors?.default || "Failed to load"); })
            .finally(() => { if (!cancelled) setLoading(false); });
        return () => { cancelled = true; };
    }, [questionId, t.practice.errors?.default]);

    const question: ParsedQuestion | null = detail ? {
        questionText: detail.questionText,
        answerText: detail.answerText,
        analysis: detail.analysis,
        subject: (SUBJECTS as readonly string[]).includes(detail.subject ?? "") ? detail.subject as ParsedQuestion["subject"] : "其他",
        knowledgePoints: [],
        wrongAnswerText: "",
        mistakeAnalysis: "",
        mistakeStatus: "unknown",
        requiresImage: false,
        figureSvg: detail.figureSvg,
    } : null;

    const submitAnswer = async () => {
        const hasVoice = !!voiceBlob;
        if ((!userAnswer.trim() && !hasVoice) || !question || !detail) return;

        setIsSubmitted(true);
        if (!hasVoice && matchAnswer(userAnswer, question.answerText, question.questionText)) {
            setIsCorrect(true);
            setShowAnswer(true);
            return;
        }

        setGrading(true);
        setGradeFailReason(null);
        try {
            if (hasVoice && voiceBlob) {
                const form = new FormData();
                form.append("practiceQuestionId", detail.id);
                if (detail.errorItem?.id) form.append("errorItemId", detail.errorItem.id);
                form.append("language", language);
                form.append("file", voiceBlob, "answer.wav");
                const graded = await apiClient.postRaw<{ correct: boolean; reason: string; transcript?: string }>(
                    "/api/practice/grade-voice",
                    form,
                    { timeout: DEFAULT_TIMEOUT, recoverable: true },
                );
                if (graded.transcript) setUserAnswer(graded.transcript);
                setVoiceBlob(null);
                setIsCorrect(graded.correct);
                setGradeReason(graded.reason);
            } else {
                const graded = await apiClient.post<{ correct: boolean; reason: string }>("/api/practice/grade", {
                    practiceQuestionId: detail.id,
                    errorItemId: detail.errorItem?.id,
                    userAnswer,
                    language,
                }, { timeout: DEFAULT_TIMEOUT, recoverable: true });
                setIsCorrect(graded.correct);
                setGradeReason(graded.reason);
            }
        } catch (err) {
            frontendLogger.warn('[Practice]', 'Failed to grade history question', { error: err });
            setIsCorrect(null);
            setGradeFailed(true);
            setGradeFailReason(getApiErrorMessage(err) || (err instanceof Error ? err.message : null));
        } finally {
            setGrading(false);
            setShowAnswer(true);
        }
    };

    const revealAnswer = () => {
        setIsSubmitted(true);
        setIsCorrect(null);
        setShowAnswer(true);
    };

    const suggestedResult: PracticeResult | null = isCorrect === null ? null : isCorrect ? "correct" : "wrong";

    return {
        detail, question, loading, error,
        userAnswer, setUserAnswer, notes, setNotes,
        voiceBlob, setVoiceBlob,
        isSubmitted, isCorrect, grading, gradeReason, gradeFailed, gradeFailReason, showAnswer, suggestedResult,
        submitAnswer, revealAnswer, reload,
        onSaved: async () => { toast.success(t.mastery.resultSaved); await reload(); },
    };
}

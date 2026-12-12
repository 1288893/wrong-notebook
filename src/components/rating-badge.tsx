"use client";

import { useLanguage } from "@/contexts/LanguageContext";
import { GRADE_NAMES, parseGradeSemester } from "@/lib/grade-options";
import { cn } from "@/lib/utils";

type StageKey = "primary" | "juniorHigh" | "seniorHigh" | "university";
type DifficultyKey = "easy" | "medium" | "hard" | "harder";

/** 从年级学期推出学段；无法判断时返回 null */
export function stageFromGradeSemester(gradeSemester?: string | null): StageKey | null {
    if (!gradeSemester) return null;
    const parsed = parseGradeSemester(gradeSemester);
    if (!parsed) return null;
    const index = (GRADE_NAMES as readonly string[]).indexOf(parsed.grade);
    if (index < 0) return null;
    if (index < 6) return "primary";
    if (index < 9) return "juniorHigh";
    if (index < 12) return "seniorHigh";
    return "university";
}

/** 1~5 星映射到举一反三的四档难度：1-2 简单、3 适中、4 困难、5 挑战 */
export function difficultyFromStars(stars?: number | null): DifficultyKey | null {
    if (!stars) return null;
    if (stars <= 2) return "easy";
    if (stars === 3) return "medium";
    if (stars === 4) return "hard";
    return "harder";
}

const DIFFICULTY_TONE: Record<DifficultyKey, string> = {
    easy: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300",
    medium: "bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300",
    hard: "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300",
    harder: "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300",
};

interface RatingBadgeProps {
    /** 年级学期（如「初一上」），用于推出学段 */
    gradeSemester?: string | null;
    /** 难度星级 1~5；与 difficulty 二选一 */
    stars?: number | null;
    /** 举一反三的难度 key */
    difficulty?: DifficultyKey | string | null;
    /** 是否显示「N★」 */
    showStars?: boolean;
    className?: string;
}

/**
 * 题目评级徽标：学段（小学/初中/高中/大学）+ 难度（简单/适中/困难/挑战）。
 * 学段来自年级学期；难度优先用显式 difficulty，否则由星级换算。
 */
export function RatingBadge({ gradeSemester, stars, difficulty, showStars = true, className }: RatingBadgeProps) {
    const { t } = useLanguage();
    const stage = stageFromGradeSemester(gradeSemester);
    const level = (difficulty as DifficultyKey | null | undefined) ?? difficultyFromStars(stars);
    const validLevel = level && level in DIFFICULTY_TONE ? level : null;

    if (!stage && !validLevel) return null;

    return (
        <span className={cn("inline-flex flex-wrap items-center gap-1.5", className)}>
            {stage && (
                <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
                    {t.banks.stageNames[stage]}
                </span>
            )}
            {validLevel && (
                <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", DIFFICULTY_TONE[validLevel])}>
                    {t.practice.difficulty[validLevel]}
                </span>
            )}
            {showStars && !!stars && (
                <span className="text-xs text-muted-foreground" title={t.difficulty.starsLabel.replace("{n}", String(stars))}>
                    {stars}★
                </span>
            )}
        </span>
    );
}

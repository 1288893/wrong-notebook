"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Pencil, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLanguage } from "@/contexts/LanguageContext";
import { apiClient } from "@/lib/api-client";
import { confirmDialog, toast } from "@/lib/feedback";
import { getApiErrorMessage } from "@/lib/error-message";
import { frontendLogger } from "@/lib/frontend-logger";
import { GRADE_NAMES } from "@/lib/grade-options";
import { BankQuestionCard } from "@/components/banks/bank-question-card";
import type { QuestionBankDetail } from "@/lib/question-bank/types";
import type { Notebook } from "@/types/api";

interface BankDetailProps {
    bankId: string;
    notebooks: Notebook[];
    onChanged: () => void;
    onDeleted: () => void;
    /** 管理员可重命名、删除题库与题目；普通账号只可选题和加入错题本 */
    canManage: boolean;
}

/** 每页题目数 */
const PAGE_SIZE = 10;
/** 页码区最多显示多少个具体页码 */
const MAX_PAGE_BUTTONS = 10;

interface AppliedFilters {
    q: string;
    tag: string;
    grade: string;
}

const EMPTY_FILTERS: AppliedFilters = { q: "", tag: "", grade: "" };

/** 真题库详情：重命名、删除、按年级/知识点检索题目，单题加入错题或删除 */
export function BankDetail({ bankId, notebooks, onChanged, onDeleted, canManage }: BankDetailProps) {
    const { t } = useLanguage();
    const [detail, setDetail] = useState<QuestionBankDetail | null>(null);
    const [loading, setLoading] = useState(true);
    // 输入框里的值（草稿），只有点搜索或回车才生效
    const [qDraft, setQDraft] = useState("");
    const [tagDraft, setTagDraft] = useState("");
    const [gradeDraft, setGradeDraft] = useState("");
    // 已生效的筛选条件与页码
    const [filters, setFilters] = useState<AppliedFilters>(EMPTY_FILTERS);
    const [page, setPage] = useState(1);
    const [renaming, setRenaming] = useState(false);
    const [name, setName] = useState("");

    const fetchPage = useCallback(async (targetPage: number, applied: AppliedFilters) => {
        setLoading(true);
        try {
            const params = new URLSearchParams({ page: String(targetPage), pageSize: String(PAGE_SIZE) });
            if (applied.q) params.set("q", applied.q);
            if (applied.tag) params.set("tag", applied.tag);
            if (applied.grade) params.set("grade", applied.grade);
            const data = await apiClient.get<QuestionBankDetail>(`/api/question-banks/${bankId}?${params.toString()}`);
            setDetail(data);
            setName(data.name);
        } catch (err) {
            frontendLogger.error('[Banks]', 'Failed to load bank detail', { error: err });
            toast.error(getApiErrorMessage(err) || t.banks.sharedFailed);
        } finally {
            setLoading(false);
        }
    }, [bankId, t.banks.sharedFailed]);

    // 只在题库、已生效的筛选或页码变化时请求；输入过程不会触发
    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- 数据请求：筛选或页码变化时读取对应页
        void fetchPage(page, filters);
    }, [fetchPage, page, filters]);

    // 切换题库时重置搜索条件与页码
    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- 切换题库后回到第一页与空筛选
        setFilters(EMPTY_FILTERS);
        setQDraft("");
        setTagDraft("");
        setGradeDraft("");
        setPage(1);
    }, [bankId]);

    const grades = (() => {
        try {
            const parsed: unknown = JSON.parse(detail?.gradeRange || "[]");
            return Array.isArray(parsed) ? parsed.filter((value): value is number => typeof value === "number" && value >= 1 && value <= 12) : [];
        } catch {
            return [];
        }
    })();

    const handleSearch = () => {
        setFilters({ q: qDraft.trim(), tag: tagDraft.trim(), grade: gradeDraft });
        setPage(1);
    };

    const handleRename = async () => {
        if (!name.trim()) return;
        try {
            await apiClient.patch(`/api/question-banks/${bankId}`, { name: name.trim() });
            setRenaming(false);
            toast.success(t.banks.renameDialog.rename);
            await fetchPage(page, filters);
            onChanged();
        } catch (err) {
            toast.error(getApiErrorMessage(err) || t.banks.renameDialog.renaming);
        }
    };

    const handleDeleteBank = async () => {
        if (!await confirmDialog(t.banks.deleteBankConfirm)) return;
        try {
            await apiClient.delete(`/api/question-banks/${bankId}`);
            onDeleted();
            onChanged();
        } catch (err) {
            toast.error(getApiErrorMessage(err) || t.banks.deleteBank);
        }
    };

    if (loading && !detail) {
        return (
            <div className="flex justify-center py-6">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
        );
    }
    if (!detail) return null;

    const totalPages = Math.max(1, Math.ceil(detail.total / PAGE_SIZE));
    const currentPage = Math.min(page, totalPages);
    const pageNumbers = Array.from({ length: Math.min(MAX_PAGE_BUTTONS, totalPages) }, (_, index) => index + 1);

    return (
        <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
                <div className="min-w-0 space-y-1">
                    <CardTitle className="truncate">{detail.name}</CardTitle>
                    <p className="text-sm text-muted-foreground">
                        {t.banks.questions}: {detail.questionCount} · {detail.license ?? ""}
                        {detail.source ? ` · ${detail.source}` : ""}
                    </p>
                </div>
                {canManage && (
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <Button type="button" size="sm" variant="outline" onClick={() => setRenaming((value) => !value)}>
                            <Pencil className="mr-1 h-4 w-4" />
                            {t.banks.renameBank}
                        </Button>
                        <Button type="button" size="sm" variant="ghost" onClick={handleDeleteBank}>
                            <Trash2 className="mr-1 h-4 w-4" />
                            {t.banks.deleteBank}
                        </Button>
                    </div>
                )}
            </CardHeader>
            <CardContent className="space-y-4">
                {renaming && (
                    <div className="flex flex-wrap items-end gap-2">
                        <label className="min-w-0 flex-1 space-y-1 text-sm">
                            <span className="font-medium">{t.banks.renameDialog.nameLabel}</span>
                            <input
                                value={name}
                                onChange={(event) => setName(event.target.value)}
                                placeholder={t.banks.renameDialog.placeholder}
                                maxLength={200}
                                className="w-full rounded-md border border-border bg-background px-3 py-2"
                            />
                        </label>
                        <Button type="button" size="sm" onClick={handleRename}>{t.banks.renameDialog.rename}</Button>
                    </div>
                )}

                <div className="flex flex-wrap items-end gap-2">
                    <label className="min-w-0 flex-1 space-y-1 text-sm">
                        <span className="font-medium">{t.banks.searchPlaceholder}</span>
                        <input
                            value={qDraft}
                            onChange={(event) => setQDraft(event.target.value)}
                            onKeyDown={(event) => { if (event.key === "Enter") handleSearch(); }}
                            placeholder={t.banks.searchPlaceholder}
                            className="w-full rounded-md border border-border bg-background px-3 py-2"
                        />
                    </label>
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">{t.banks.tagPlaceholder}</span>
                        <input
                            value={tagDraft}
                            onChange={(event) => setTagDraft(event.target.value)}
                            onKeyDown={(event) => { if (event.key === "Enter") handleSearch(); }}
                            placeholder={t.banks.tagPlaceholder}
                            className="rounded-md border border-border bg-background px-3 py-2"
                        />
                    </label>
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">{t.banks.gradeLabel}</span>
                        <select
                            value={gradeDraft}
                            onChange={(event) => setGradeDraft(event.target.value)}
                            className="rounded-md border border-border bg-background px-3 py-2"
                        >
                            <option value="">{t.banks.allGrades}</option>
                            {grades.map((value) => (
                                <option key={value} value={value}>{GRADE_NAMES[value - 1]}</option>
                            ))}
                        </select>
                    </label>
                    <Button type="button" size="sm" onClick={handleSearch} disabled={loading}>
                        <Search className="mr-1 h-4 w-4" />
                        {t.banks.searchButton || "搜索"}
                    </Button>
                </div>

                {detail.questions.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t.banks.noQuestions}</p>
                ) : (
                    <div className="space-y-3">
                        {detail.questions.map((question) => (
                            <BankQuestionCard
                                key={question.id}
                                bankId={detail.id}
                                question={question}
                                canManage={canManage}
                                notebooks={notebooks}
                                onChanged={() => { void fetchPage(currentPage, filters); onChanged(); }}
                            />
                        ))}
                    </div>
                )}

                {totalPages > 1 && (
                    <div className="flex flex-wrap items-center justify-center gap-1 pt-2">
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setPage(Math.max(1, currentPage - 1))}
                            disabled={loading || currentPage <= 1}
                        >
                            {t.banks.prevPage || "上一页"}
                        </Button>
                        {pageNumbers.map((pageNumber) => (
                            <Button
                                key={pageNumber}
                                type="button"
                                size="sm"
                                variant={pageNumber === currentPage ? "default" : "outline"}
                                onClick={() => setPage(pageNumber)}
                                disabled={loading}
                            >
                                {pageNumber}
                            </Button>
                        ))}
                        {totalPages > MAX_PAGE_BUTTONS && (
                            <span className="px-1 text-sm text-muted-foreground">… {totalPages}</span>
                        )}
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
                            disabled={loading || currentPage >= totalPages}
                        >
                            {t.banks.nextPage || "下一页"}
                        </Button>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}

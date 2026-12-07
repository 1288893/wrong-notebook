"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { MarkdownRenderer } from "@/components/markdown-renderer";
import { findExplainContext } from "@/components/explain/explainable";
import type { ExplainContext } from "@/components/explain/explainable";
import { useLanguage } from "@/contexts/LanguageContext";

const MIN_SELECTION = 2;
const MAX_SELECTION = 600;
const SSE_STALL_MS = 60_000;

interface MenuState {
    x: number;
    y: number;
    text: string;
    context: ExplainContext;
}

interface DialogState {
    selectedText: string;
    context: ExplainContext;
    reply: string;
    loading: boolean;
    error: string | null;
}

/** 从 SSE 文本缓冲里取出完整事件 */
function parseSse(buffer: string): { rest: string; events: { event: string; data: string }[] } {
    const blocks = buffer.split("\n\n");
    const rest = blocks.pop() ?? "";
    const events: { event: string; data: string }[] = [];
    for (const block of blocks) {
        const lines = block.split("\n");
        const eventLine = lines.find((line) => line.startsWith("event:"));
        const dataLine = lines.find((line) => line.startsWith("data:"));
        if (!eventLine || !dataLine) continue;
        events.push({ event: eventLine.slice(6).trim(), data: dataLine.slice(5).trim() });
    }
    return { rest, events };
}

/**
 * 选中题目相关文字后的「详细讲这一步」弹层。
 *
 * 全局只挂一次：监听选区 → 找到最近的可讲解区域 → 浮出按钮 → 点击后用 SSE 请求
 * /api/explain（带上题目上下文与选中片段），流式展示讲解。
 */
export function SelectionExplainHost() {
    const { t, language } = useLanguage();
    const [menu, setMenu] = useState<MenuState | null>(null);
    const [dialog, setDialog] = useState<DialogState | null>(null);
    const [viewport, setViewport] = useState({ width: 0, height: 0 });
    const abortRef = useRef<AbortController | null>(null);

    useEffect(() => {
        const update = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
        update();
        window.addEventListener("resize", update);
        return () => window.removeEventListener("resize", update);
    }, []);

    const detect = useCallback(() => {
        // 已打开讲解弹层时不再响应选区
        if (dialog) return;
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
            setMenu(null);
            return;
        }
        const text = selection.toString().replace(/\s+/g, " ").trim();
        if (text.length < MIN_SELECTION || text.length > MAX_SELECTION) {
            setMenu(null);
            return;
        }
        const context = findExplainContext(selection.anchorNode);
        if (!context) {
            setMenu(null);
            return;
        }
        const rect = selection.getRangeAt(0).getBoundingClientRect();
        if (!rect.width && !rect.height) {
            setMenu(null);
            return;
        }
        setMenu({ x: rect.left + rect.width / 2, y: rect.top, text, context });
    }, [dialog]);

    useEffect(() => {
        let timer: number | null = null;
        const onSelectionChange = () => {
            if (timer) window.clearTimeout(timer);
            timer = window.setTimeout(detect, 250);
        };
        const onPointerUp = () => window.setTimeout(detect, 10);
        const onScroll = () => setMenu(null);

        document.addEventListener("selectionchange", onSelectionChange);
        document.addEventListener("mouseup", onPointerUp);
        document.addEventListener("touchend", onPointerUp);
        window.addEventListener("scroll", onScroll, true);
        return () => {
            if (timer) window.clearTimeout(timer);
            document.removeEventListener("selectionchange", onSelectionChange);
            document.removeEventListener("mouseup", onPointerUp);
            document.removeEventListener("touchend", onPointerUp);
            window.removeEventListener("scroll", onScroll, true);
        };
    }, [detect]);

    useEffect(() => () => abortRef.current?.abort(), []);

    const explain = useCallback(async (state: MenuState) => {
        setMenu(null);
        window.getSelection()?.removeAllRanges();
        setDialog({ selectedText: state.text, context: state.context, reply: "", loading: true, error: null });

        const controller = new AbortController();
        abortRef.current = controller;
        let stall = window.setTimeout(() => controller.abort(), SSE_STALL_MS);

        try {
            const response = await fetch("/api/explain", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    ...state.context,
                    selectedText: state.text,
                    language,
                }),
                signal: controller.signal,
            });
            if (!response.ok || !response.body) {
                const data = await response.json().catch(() => null) as { message?: string; code?: string } | null;
                throw new Error(data?.message || data?.code || `HTTP ${response.status}`);
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";
            let reply = "";
            let failure: string | null = null;
            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                window.clearTimeout(stall);
                stall = window.setTimeout(() => controller.abort(), SSE_STALL_MS);
                buffer += decoder.decode(value, { stream: true });
                const parsed = parseSse(buffer);
                buffer = parsed.rest;
                for (const { event, data } of parsed.events) {
                    if (event === "delta") {
                        const payload = JSON.parse(data) as { text?: string };
                        if (!payload.text) continue;
                        reply += payload.text;
                        setDialog((current) => (current ? { ...current, reply } : current));
                    } else if (event === "error") {
                        failure = (JSON.parse(data) as { code?: string }).code ?? "EXPLAIN_FAILED";
                    }
                }
            }
            if (failure) throw new Error(failure);
            if (!reply.trim()) throw new Error("EMPTY_REPLY");
            setDialog((current) => (current ? { ...current, loading: false } : current));
        } catch (err) {
            setDialog((current) => (current
                ? { ...current, loading: false, error: err instanceof Error && err.name === "AbortError" ? "TIMEOUT" : t.explain.failed }
                : current));
        } finally {
            window.clearTimeout(stall);
            abortRef.current = null;
        }
    }, [language, t.explain.failed]);

    const closeDialog = () => {
        abortRef.current?.abort();
        setDialog(null);
    };

    const menuLeft = Math.max(110, Math.min(menu?.x ?? 0, viewport.width - 110));
    const menuTop = Math.max(8, Math.min(menu?.y ?? 0, viewport.height - 70) - 58);

    return (
        <>
            {menu && (
                <button
                    type="button"
                    className="fixed z-[60] min-h-[44px] -translate-x-1/2 rounded-full bg-primary px-5 py-3 text-base font-medium text-primary-foreground shadow-lg"
                    style={{ left: menuLeft, top: menuTop }}
                    onMouseDown={(event) => event.preventDefault()}
                    onTouchStart={(event) => event.preventDefault()}
                    onClick={() => void explain(menu)}
                >
                    {t.explain.action}
                </button>
            )}

            {dialog && (
                <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/30 sm:items-center" onClick={closeDialog}>
                    <div
                        className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-t-2xl bg-background shadow-xl sm:rounded-2xl"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
                            <div className="min-w-0">
                                <p className="text-base font-semibold">{t.explain.title}</p>
                                <p className="truncate text-sm text-muted-foreground">「{dialog.selectedText}」</p>
                            </div>
                            <button type="button" className="text-muted-foreground hover:text-foreground" onClick={closeDialog} aria-label={t.explain.close}>
                                <X className="h-5 w-5" />
                            </button>
                        </div>
                        <div className="flex-1 overflow-y-auto px-4 py-3 text-base">
                            {dialog.reply ? (
                                <MarkdownRenderer content={dialog.reply} />
                            ) : dialog.loading ? (
                                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                    {t.explain.loading}
                                </p>
                            ) : null}
                            {dialog.loading && dialog.reply && (
                                <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                    {t.explain.loading}
                                </p>
                            )}
                            {dialog.error && <p className="mt-2 text-sm text-destructive">{dialog.error}</p>}
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { Eraser, Loader2, Maximize2, Pen, RotateCcw, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";

interface Point {
    x: number;
    y: number;
}

interface Stroke {
    points: Point[];
    erase: boolean;
    width: number;
}

interface WhiteboardProps {
    /** 弹层模式：为 true 时全屏显示 */
    open?: boolean;
    /** 内嵌模式：直接占用所在容器，不显示遮罩 */
    inline?: boolean;
    busy?: boolean;
    disabled?: boolean;
    /** 提交按钮文案（老师讲解里手写是“识别并发送”，练习里是“识别并判分”） */
    submitLabel?: string;
    onClose?: () => void;
    /** 传入后把笔迹与高度保存到 sessionStorage，关闭重开不丢 */
    storageKey?: string;
    /** 提交：导出 PNG 并交给调用方判分 */
    onSubmit: (image: Blob) => void;
}

const DEFAULT_HEIGHT = 560;
const EXPAND_STEP = 320;

/** 把一条笔迹画到画布上（橡皮用 destination-out 擦除） */
function paintStroke(context: CanvasRenderingContext2D, stroke: Stroke) {
    if (stroke.points.length === 0) return;
    context.globalCompositeOperation = stroke.erase ? "destination-out" : "source-over";
    context.strokeStyle = "#111827";
    context.lineWidth = stroke.erase ? stroke.width * 3 : stroke.width;
    context.beginPath();
    const [first, ...rest] = stroke.points;
    context.moveTo(first.x, first.y);
    for (const point of rest) context.lineTo(point.x, point.y);
    context.stroke();
    context.globalCompositeOperation = "source-over";
}

/**
 * 手写作答画板（手机 / 平板手写笔）。
 * Pointer Events 同时支持手写笔与手指；多指触摸仅用主指针，避免手掌误触。
 * inline 模式下作为页面内的白板，可点「增加面积」向下扩展。
 */
export function Whiteboard({ open = false, inline = false, busy, disabled, submitLabel, onClose, storageKey, onSubmit }: WhiteboardProps) {
    const { t } = useLanguage();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const strokesRef = useRef<Stroke[]>([]);
    const currentRef = useRef<Stroke | null>(null);
    const pointerRef = useRef<number | null>(null);
    /** 本板是否出现过手写笔：出现后将忽略手指，避免手腕/手掌误触 */
    const penSeenRef = useRef(false);
    const [palmRejection, setPalmRejection] = useState(true);
    const [mode, setMode] = useState<"pen" | "eraser">("pen");
    const [hasInk, setHasInk] = useState(false);
    const [boardHeight, setBoardHeight] = useState(DEFAULT_HEIGHT);

    const redraw = useCallback(() => {
        const canvas = canvasRef.current;
        const context = canvas?.getContext("2d");
        if (!canvas || !context) return;
        const dpr = window.devicePixelRatio || 1;
        context.setTransform(dpr, 0, 0, dpr, 0, 0);
        context.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
        context.lineCap = "round";
        context.lineJoin = "round";
        for (const stroke of strokesRef.current) {
            paintStroke(context, stroke);
        }
        if (currentRef.current) paintStroke(context, currentRef.current);
    }, []);

    // 关闭重开保留笔迹与高度
    useEffect(() => {
        if (!storageKey) return;
        try {
            const raw = storageKey ? sessionStorage.getItem(storageKey) : null;
            if (!raw) {
                // 换了题目/会话或首次打开：从空白板开始
                strokesRef.current = [];
                currentRef.current = null;
                // eslint-disable-next-line react-hooks/set-state-in-effect -- 切换白板会话时清空笔迹
                setHasInk(false);
                redraw();
                return;
            }
            const parsed = JSON.parse(raw) as { strokes?: Stroke[]; height?: number };
            if (Array.isArray(parsed.strokes)) {
                setHasInk(parsed.strokes.length > 0);
                strokesRef.current = parsed.strokes;
            }
            if (typeof parsed.height === 'number' && parsed.height > 0) {
                setBoardHeight(parsed.height);
            }
            redraw();
        } catch {
            // 缓存损坏时从空白板开始
        }
    }, [storageKey, redraw]);

    /** 防误触：已使用手写笔后，忽略手掌/手指对工具栏与提交按钮的点击（防误触开关仍允许触摸） */
    const blockPalmTouch = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (!palmRejection || !penSeenRef.current || event.pointerType !== 'touch') return;
        const target = event.target as HTMLElement | null;
        if (target?.closest('[data-allow-touch]')) return;
        event.preventDefault();
        event.stopPropagation();
    };

    const persist = useCallback(() => {
        if (!storageKey) return;
        try {
            sessionStorage.setItem(storageKey, JSON.stringify({ strokes: strokesRef.current, height: boardHeight }));
        } catch {
            // 隐私模式写不进去时仅本次保留
        }
    }, [storageKey, boardHeight]);

    useEffect(() => {
        if (storageKey) persist();
    }, [boardHeight, storageKey, persist]);

    // 显示或改变高度时按容器尺寸重置画布尺寸，并保留已有笔迹
    useEffect(() => {
        if (!inline && !open) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        canvas.width = Math.max(1, Math.round(rect.width * dpr));
        canvas.height = Math.max(1, Math.round(rect.height * dpr));
        redraw();
    }, [inline, open, boardHeight, redraw]);

    if (!inline && !open) return null;

    const pointOf = (event: ReactPointerEvent<HTMLCanvasElement>): Point => {
        const rect = event.currentTarget.getBoundingClientRect();
        return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };

    const handleDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        if (disabled || busy || pointerRef.current !== null) return;
        // 防误触：已经用笔书写后，忽略手指/手掌；画布上出现手写笔即进入此模式
        if (event.pointerType === 'pen') {
            penSeenRef.current = true;
        } else if (palmRejection && penSeenRef.current && event.pointerType === 'touch') {
            return;
        }
        if (event.pointerType === 'pen') event.preventDefault();
        pointerRef.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        currentRef.current = {
            points: [pointOf(event)],
            erase: mode === "eraser",
            width: event.pointerType === "pen" && event.pressure > 0 ? 1.5 + event.pressure * 2.5 : 2.5,
        };
        setHasInk(true);
        redraw();
    };

    const handleMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        if (pointerRef.current !== event.pointerId || !currentRef.current) return;
        currentRef.current.points.push(pointOf(event));
        redraw();
    };

    const handleUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        if (pointerRef.current !== event.pointerId) return;
        pointerRef.current = null;
        if (currentRef.current) {
            strokesRef.current.push(currentRef.current);
            currentRef.current = null;
        }
        redraw();
        persist();
    };

    const undo = () => {
        strokesRef.current.pop();
        setHasInk(strokesRef.current.length > 0);
        redraw();
        persist();
    };

    const clear = () => {
        strokesRef.current = [];
        currentRef.current = null;
        setHasInk(false);
        redraw();
        persist();
    };

    const submit = () => {
        const canvas = canvasRef.current;
        if (!canvas || !hasInk || disabled || busy) return;
        canvas.toBlob((blob) => {
            if (blob) onSubmit(blob);
        }, "image/png");
    };

    const content = (
        <>
            <div
                className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2"
                onPointerDownCapture={blockPalmTouch}
            >
                <p className="font-semibold">{t.practice.handwriting}</p>
                <div className="flex flex-wrap items-center gap-1">
                    <Button type="button" size="sm" variant={mode === "pen" ? "default" : "outline"} onClick={() => setMode("pen")} disabled={disabled || busy}>
                        <Pen className="mr-1 h-4 w-4" />
                        {t.practice.handwritingPen}
                    </Button>
                    <Button type="button" size="sm" variant={mode === "eraser" ? "default" : "outline"} onClick={() => setMode("eraser")} disabled={disabled || busy}>
                        <Eraser className="mr-1 h-4 w-4" />
                        {t.practice.handwritingEraser}
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={undo} disabled={disabled || busy || !hasInk}>
                        <RotateCcw className="mr-1 h-4 w-4" />
                        {t.practice.handwritingUndo}
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={clear} disabled={disabled || busy || !hasInk}>
                        <Trash2 className="mr-1 h-4 w-4" />
                        {t.practice.handwritingClear}
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        variant={palmRejection ? "secondary" : "outline"}
                        onClick={() => setPalmRejection((value) => !value)}
                        data-allow-touch
                        title="开启后：用笔写过之后忽略手指/手掌触碰，避免误触"
                    >
                        {palmRejection ? t.practice.handwritingPalmOn : t.practice.handwritingPalmOff}
                    </Button>
                    {inline && (
                        <Button type="button" size="sm" variant="outline" onClick={() => setBoardHeight((height) => height + EXPAND_STEP)} disabled={disabled || busy}>
                            <Maximize2 className="mr-1 h-4 w-4" />
                            {t.practice.handwritingExpand}
                        </Button>
                    )}
                    {onClose && (
                        <Button type="button" size="sm" variant="ghost" onClick={onClose} aria-label={t.explain.close}>
                            <X className="h-4 w-4" />
                        </Button>
                    )}
                </div>
            </div>

            <canvas
                ref={canvasRef}
                style={{ height: boardHeight }}
                className={`w-full touch-none bg-white ${disabled ? "opacity-60" : ""}`}
                onPointerDown={handleDown}
                onPointerMove={handleMove}
                onPointerUp={handleUp}
                onPointerCancel={handleUp}
                onContextMenu={(event) => event.preventDefault()}
            />

            <div className="flex items-center justify-end gap-2 border-t px-3 py-2" onPointerDownCapture={blockPalmTouch}>
                {!inline && (
                    <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
                        {t.common?.cancel || "取消"}
                    </Button>
                )}
                <Button type="button" onClick={submit} disabled={!hasInk || busy || disabled}>
                    {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {busy ? t.practice.handwritingGrading : (submitLabel ?? t.practice.handwritingSubmit)}
                </Button>
            </div>
        </>
    );

    if (inline) {
        return <div className="overflow-hidden rounded-lg border bg-background">{content}</div>;
    }

    return (
        <div className="fixed inset-0 z-[80] flex flex-col bg-background">
            {content}
        </div>
    );
}

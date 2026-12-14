"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { Eraser, Loader2, Pen, RotateCcw, Trash2, X } from "lucide-react";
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
    open: boolean;
    busy?: boolean;
    onClose: () => void;
    /** 提交：导出 PNG 并交给调用方判分 */
    onSubmit: (image: Blob) => void;
}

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
 */
export function Whiteboard({ open, busy, onClose, onSubmit }: WhiteboardProps) {
    const { t } = useLanguage();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const strokesRef = useRef<Stroke[]>([]);
    const currentRef = useRef<Stroke | null>(null);
    const pointerRef = useRef<number | null>(null);
    const [mode, setMode] = useState<"pen" | "eraser">("pen");
    const [hasInk, setHasInk] = useState(false);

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

    // 打开时按容器尺寸初始化画布
    useEffect(() => {
        if (!open) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        canvas.width = Math.max(1, Math.round(rect.width * dpr));
        canvas.height = Math.max(1, Math.round(rect.height * dpr));
        strokesRef.current = [];
        currentRef.current = null;
        setHasInk(false);
        redraw();
    }, [open, redraw]);

    if (!open) return null;

    const pointOf = (event: ReactPointerEvent<HTMLCanvasElement>): Point => {
        const rect = event.currentTarget.getBoundingClientRect();
        return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };

    const handleDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        if (pointerRef.current !== null) return; // 已有指针在画，忽略手掌等第二根手指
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
    };

    const undo = () => {
        strokesRef.current.pop();
        setHasInk(strokesRef.current.length > 0);
        redraw();
    };

    const clear = () => {
        strokesRef.current = [];
        currentRef.current = null;
        setHasInk(false);
        redraw();
    };

    const submit = () => {
        const canvas = canvasRef.current;
        if (!canvas || !hasInk) return;
        canvas.toBlob((blob) => {
            if (blob) onSubmit(blob);
        }, "image/png");
    };

    return (
        <div className="fixed inset-0 z-[80] flex flex-col bg-background">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
                <p className="font-semibold">{t.practice.handwriting}</p>
                <div className="flex items-center gap-1">
                    <Button type="button" size="sm" variant={mode === "pen" ? "default" : "outline"} onClick={() => setMode("pen")}>
                        <Pen className="mr-1 h-4 w-4" />
                        {t.practice.handwritingPen}
                    </Button>
                    <Button type="button" size="sm" variant={mode === "eraser" ? "default" : "outline"} onClick={() => setMode("eraser")}>
                        <Eraser className="mr-1 h-4 w-4" />
                        {t.practice.handwritingEraser}
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={undo} disabled={!hasInk}>
                        <RotateCcw className="mr-1 h-4 w-4" />
                        {t.practice.handwritingUndo}
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={clear} disabled={!hasInk}>
                        <Trash2 className="mr-1 h-4 w-4" />
                        {t.practice.handwritingClear}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={onClose} aria-label={t.explain.close}>
                        <X className="h-4 w-4" />
                    </Button>
                </div>
            </div>

            <canvas
                ref={canvasRef}
                className="min-h-0 flex-1 touch-none bg-white"
                onPointerDown={handleDown}
                onPointerMove={handleMove}
                onPointerUp={handleUp}
                onPointerCancel={handleUp}
                onContextMenu={(event) => event.preventDefault()}
            />

            <div className="flex items-center justify-end gap-2 border-t px-3 py-2">
                <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
                    {t.common?.cancel || "取消"}
                </Button>
                <Button type="button" onClick={submit} disabled={!hasInk || busy}>
                    {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {busy ? t.practice.handwritingGrading : t.practice.handwritingSubmit}
                </Button>
            </div>
        </div>
    );
}

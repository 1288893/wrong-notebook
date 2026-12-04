"use client";

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

/** 一段可讲解内容的上下文：有错题 id 时服务端以库内题目为准 */
export interface ExplainContext {
    errorItemId?: string;
    questionText?: string;
    answerText?: string | null;
    analysis?: string | null;
}

const registry = new WeakMap<Element, ExplainContext>();

/** 从选区节点向上找最近的可讲解区域 */
export function findExplainContext(node: Node | null): ExplainContext | null {
    let element: Element | null = node instanceof Element ? node : (node?.parentElement ?? null);
    while (element) {
        const found = registry.get(element);
        if (found) return found;
        element = element.parentElement;
    }
    return null;
}

/**
 * 标记一段与题目相关的可讲解内容（题干、答案、解析、讲解、解法等）。
 * 在区域内选中文字后，会浮出「详细讲这一步」。
 */
export function Explainable({ context, children, className }: { context: ExplainContext; children: ReactNode; className?: string }) {
    const ref = useRef<HTMLDivElement>(null);
    const { errorItemId, questionText, answerText, analysis } = context;

    useEffect(() => {
        const element = ref.current;
        if (!element) return;
        registry.set(element, { errorItemId, questionText, answerText, analysis });
        return () => {
            registry.delete(element);
        };
    }, [errorItemId, questionText, answerText, analysis]);

    return (
        <div ref={ref} className={className} data-explainable="true">
            {children}
        </div>
    );
}

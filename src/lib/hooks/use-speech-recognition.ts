"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** 只声明用到的字段，避免依赖浏览器专属的全局类型 */
interface RecognitionResultEvent {
    resultIndex: number;
    results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

interface RecognitionInstance {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    start(): void;
    stop(): void;
    abort(): void;
    onresult: ((event: RecognitionResultEvent) => void) | null;
    onerror: ((event: { error?: string }) => void) | null;
    onend: (() => void) | null;
}

type RecognitionCtor = new () => RecognitionInstance;

function getRecognitionCtor(): RecognitionCtor | null {
    if (typeof window === "undefined") return null;
    const scope = window as unknown as {
        SpeechRecognition?: RecognitionCtor;
        webkitSpeechRecognition?: RecognitionCtor;
    };
    return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

/**
 * 浏览器语音输入（Web Speech API）。
 *
 * 只有 Chrome / Edge 支持；不支持的浏览器 supported = false，界面应隐藏麦克风按钮。
 * 识别结果是「最终文本」，通过 onFinal 回调交给调用方追加到输入框。
 */
export function useSpeechRecognition(language: "zh" | "en", onFinal: (text: string) => void) {
    const [supported, setSupported] = useState(false);
    const [listening, setListening] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const recognitionRef = useRef<RecognitionInstance | null>(null);
    const onFinalRef = useRef(onFinal);

    useEffect(() => {
        onFinalRef.current = onFinal;
    }, [onFinal]);

    useEffect(() => {
        const Ctor = getRecognitionCtor();
        // eslint-disable-next-line react-hooks/set-state-in-effect -- 能力检测依赖挂载后的 window
        setSupported(!!Ctor);
        if (!Ctor) return;

        const recognition = new Ctor();
        recognition.lang = language === "en" ? "en-US" : "zh-CN";
        recognition.continuous = false;
        recognition.interimResults = false;
        recognition.onresult = (event) => {
            let text = "";
            for (let index = event.resultIndex; index < event.results.length; index += 1) {
                text += event.results[index][0].transcript;
            }
            if (text.trim()) onFinalRef.current(text.trim());
        };
        recognition.onerror = (event) => {
            setError(event.error ?? "unknown");
            setListening(false);
        };
        recognition.onend = () => setListening(false);
        recognitionRef.current = recognition;

        return () => {
            try {
                recognition.abort();
            } catch {
                // 已经结束，忽略
            }
        };
    }, [language]);

    const start = useCallback(() => {
        setError(null);
        try {
            recognitionRef.current?.start();
            setListening(true);
        } catch {
            setListening(false);
        }
    }, []);

    const stop = useCallback(() => {
        try {
            recognitionRef.current?.stop();
        } catch {
            // 未在识别中，忽略
        }
        setListening(false);
    }, []);

    return { supported, listening, error, start, stop };
}

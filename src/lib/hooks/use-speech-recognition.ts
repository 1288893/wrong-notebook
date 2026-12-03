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

/** 浏览器只在安全上下文（HTTPS 或 localhost）允许使用麦克风 */
function isSecureContext(): boolean {
    if (typeof window === "undefined") return false;
    if (window.isSecureContext) return true;
    const host = window.location.hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

export type SpeechRecognitionErrorCode =
    | "insecure"
    | "unsupported"
    | "not-allowed"
    | "service-not-allowed"
    | "audio-capture"
    | "network"
    | "no-speech"
    | "aborted"
    | "start-failed"
    | "unknown";

/**
 * 浏览器语音输入（Web Speech API）。
 *
 * 只有 Chrome / Edge 支持，且要求 HTTPS 或 localhost；不满足时 supported = false，
 * 界面应隐藏麦克风按钮，并通过 error 说明原因（支持时也会把识别错误暴露出来，
 * 不再静默失败）。
 */
export function useSpeechRecognition(language: "zh" | "en", onFinal: (text: string) => void) {
    const [supported, setSupported] = useState(false);
    const [listening, setListening] = useState(false);
    const [error, setError] = useState<SpeechRecognitionErrorCode | null>(null);
    const recognitionRef = useRef<RecognitionInstance | null>(null);
    const onFinalRef = useRef(onFinal);

    useEffect(() => {
        onFinalRef.current = onFinal;
    }, [onFinal]);

    useEffect(() => {
        const Ctor = getRecognitionCtor();
        const secure = isSecureContext();
        // eslint-disable-next-line react-hooks/set-state-in-effect -- 能力检测依赖挂载后的 window
        setSupported(!!Ctor && secure);
        if (!Ctor) {
            setError("unsupported");
            return;
        }
        if (!secure) {
            setError("insecure");
            return;
        }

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
            setError((event.error as SpeechRecognitionErrorCode) ?? "unknown");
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
        if (!recognitionRef.current) {
            setError(isSecureContext() ? "unsupported" : "insecure");
            return;
        }
        try {
            recognitionRef.current.start();
            setListening(true);
        } catch {
            setError("start-failed");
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

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Mic, Send, Volume2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MarkdownRenderer } from "@/components/markdown-renderer";
import { useLanguage } from "@/contexts/LanguageContext";
import { frontendLogger } from "@/lib/frontend-logger";
import { useSpeechRecognition } from "@/lib/hooks/use-speech-recognition";
import { useTutorSpeech } from "@/lib/hooks/use-tutor-speech";

type TutorMode = 'full' | 'hint';
interface TutorMessage {
    role: 'user' | 'assistant';
    content: string;
}

interface TutorPanelProps {
    errorItemId: string;
    open: boolean;
    onClose: () => void;
}

const STORAGE_PREFIX = 'tutor-session:';

function parseSseBlocks(buffer: string): { rest: string; events: { event: string; data: string }[] } {
    const blocks = buffer.split('\n\n');
    const rest = blocks.pop() ?? '';
    const events: { event: string; data: string }[] = [];
    for (const block of blocks) {
        const lines = block.split('\n');
        const eventLine = lines.find((line) => line.startsWith('event:'));
        const dataLine = lines.find((line) => line.startsWith('data:'));
        if (!eventLine || !dataLine) continue;
        events.push({ event: eventLine.slice(6).trim(), data: dataLine.slice(5).trim() });
    }
    return { rest, events };
}

/**
 * 讲题模式：错题详情里的对话抽屉。
 *
 * - 两种讲法：完整讲解 / 思路引导（只提示不给答案）
 * - 回答以 SSE 流式返回，边收边渲染
 * - 会话保存在本机 sessionStorage（按错题 id 区分），刷新不丢、不写库
 * - 朗读跟随统一语音设置；语音输入用浏览器识别（不支持的浏览器隐藏麦克风）
 */
export function TutorPanel({ errorItemId, open, onClose }: TutorPanelProps) {
    const { t, language } = useLanguage();
    const [messages, setMessages] = useState<TutorMessage[]>([]);
    const [mode, setMode] = useState<TutorMode>('full');
    const [input, setInput] = useState('');
    const [streaming, setStreaming] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const storageKey = `${STORAGE_PREFIX}${errorItemId}`;
    const { speak } = useTutorSpeech(language);
    const speech = useSpeechRecognition(language, (text) => {
        setInput((current) => (current ? `${current} ${text}` : text));
    });

    // 打开时恢复本机会话
    useEffect(() => {
        if (!open) return;
        try {
            const raw = sessionStorage.getItem(storageKey);
            const parsed = raw ? JSON.parse(raw) as { messages?: TutorMessage[]; mode?: TutorMode } : null;
            // eslint-disable-next-line react-hooks/set-state-in-effect -- 打开时恢复本机保存的对话
            setMessages(Array.isArray(parsed?.messages) ? parsed.messages : []);
            setMode(parsed?.mode === 'hint' ? 'hint' : 'full');
        } catch {
            setMessages([]);
            setMode('full');
        }
    }, [open, storageKey]);

    // 对话变化时写回本机
    useEffect(() => {
        if (!open) return;
        try {
            sessionStorage.setItem(storageKey, JSON.stringify({ messages, mode }));
        } catch {
            // 隐私模式写不进去时只保留在内存里
        }
    }, [messages, mode, open, storageKey]);

    // 新消息滚到底部
    useEffect(() => {
        listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
    }, [messages, streaming]);

    const send = useCallback(async () => {
        const text = input.trim();
        if (!text || streaming) return;
        const history = messages.map(({ role, content }) => ({ role, content }));
        setMessages([...messages, { role: 'user', content: text }, { role: 'assistant', content: '' }]);
        setInput('');
        setStreaming(true);
        setError(null);

        let reply = '';
        try {
            const response = await fetch('/api/tutor/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ errorItemId, mode, message: text, history, language }),
            });
            if (!response.ok) {
                const data = await response.json().catch(() => null) as { code?: string; message?: string } | null;
                throw new Error(data?.code || data?.message || `HTTP ${response.status}`);
            }
            if (!response.body) throw new Error('NO_STREAM');

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let failure: string | null = null;
            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                const parsed = parseSseBlocks(buffer);
                buffer = parsed.rest;
                for (const { event, data } of parsed.events) {
                    if (event === 'delta') {
                        const payload = JSON.parse(data) as { text?: string };
                        if (!payload.text) continue;
                        reply += payload.text;
                        setMessages((current) => [...current.slice(0, -1), { role: 'assistant', content: reply }]);
                    } else if (event === 'error') {
                        failure = (JSON.parse(data) as { code?: string }).code ?? 'TUTOR_FAILED';
                    }
                }
            }
            if (failure) throw new Error(failure);
            if (!reply.trim()) throw new Error('EMPTY_REPLY');
        } catch (err) {
            const code = err instanceof Error ? err.message : String(err);
            frontendLogger.error('[Tutor]', 'chat failed', { code });
            setError(code === 'AI_DAILY_LIMIT' ? t.tutor.quota : t.tutor.failed);
            // 去掉空的助手气泡
            setMessages((current) => (current[current.length - 1]?.role === 'assistant' && !current[current.length - 1].content
                ? current.slice(0, -1)
                : current));
        } finally {
            setStreaming(false);
        }
    }, [errorItemId, input, language, messages, mode, streaming, t.tutor.failed, t.tutor.quota]);

    if (!open) return null;

    return (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
            <div
                className="flex h-full w-full max-w-md flex-col border-l bg-background shadow-xl"
                onClick={(event) => event.stopPropagation()}
            >
                <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
                    <div className="min-w-0">
                        <p className="truncate font-semibold">{t.tutor.title}</p>
                        <p className="truncate text-xs text-muted-foreground">{t.tutor.subtitle}</p>
                    </div>
                    <div className="flex items-center gap-1">
                        <Button
                            type="button"
                            size="sm"
                            variant={mode === 'full' ? 'default' : 'outline'}
                            onClick={() => setMode('full')}
                        >
                            {t.tutor.modeFull}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant={mode === 'hint' ? 'default' : 'outline'}
                            onClick={() => setMode('hint')}
                        >
                            {t.tutor.modeHint}
                        </Button>
                        <Button type="button" size="sm" variant="ghost" onClick={onClose} aria-label={t.tutor.close}>
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </div>

                <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-3 py-3">
                    {messages.length === 0 && (
                        <div className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
                            {mode === 'hint' ? t.tutor.hintIntro : t.tutor.fullIntro}
                        </div>
                    )}
                    {messages.map((message, index) => (
                        <div key={`${message.role}-${index}`} className={message.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                            <div className={`max-w-[90%] rounded-lg px-3 py-2 text-sm ${
                                message.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted'
                            }`}>
                                {message.role === 'assistant' && message.content ? (
                                    <>
                                        <MarkdownRenderer content={message.content} />
                                        <button
                                            type="button"
                                            className="mt-1 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                                            onClick={() => void speak(message.content)}
                                        >
                                            <Volume2 className="h-3 w-3" />
                                            {t.tutor.speak}
                                        </button>
                                    </>
                                ) : message.role === 'assistant' ? (
                                    <span className="flex items-center gap-2 text-muted-foreground">
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                        {t.tutor.thinking}
                                    </span>
                                ) : (
                                    message.content
                                )}
                            </div>
                        </div>
                    ))}
                    {error && <p className="text-sm text-destructive">{error}</p>}
                </div>

                <div className="border-t p-3">
                    <textarea
                        value={input}
                        onChange={(event) => setInput(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter' && !event.shiftKey) {
                                event.preventDefault();
                                void send();
                            }
                        }}
                        placeholder={t.tutor.placeholder}
                        rows={2}
                        maxLength={4000}
                        className="w-full resize-none rounded-md border border-border bg-background px-3 py-2 text-sm"
                        disabled={streaming}
                    />
                    <div className="mt-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1">
                            {speech.supported && (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant={speech.listening ? 'default' : 'outline'}
                                    onClick={() => (speech.listening ? speech.stop() : speech.start())}
                                    disabled={streaming}
                                    title={speech.listening ? t.tutor.listening : t.tutor.speakInput}
                                >
                                    <Mic className="h-4 w-4" />
                                </Button>
                            )}
                            {!speech.supported && (
                                <span className="text-xs text-muted-foreground">{t.tutor.micUnsupported}</span>
                            )}
                        </div>
                        <Button type="button" size="sm" onClick={() => void send()} disabled={streaming || !input.trim()}>
                            {streaming ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}
                            {streaming ? t.tutor.thinking : t.tutor.send}
                        </Button>
                    </div>
                </div>
            </div>
        </div>
    );
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Mic, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MarkdownRenderer } from "@/components/markdown-renderer";
import { useLanguage } from "@/contexts/LanguageContext";
import { frontendLogger } from "@/lib/frontend-logger";
import { useSpeechRecognition } from "@/lib/hooks/use-speech-recognition";
import { useAudioRecorder } from "@/lib/hooks/use-audio-recorder";
import type { RecordedAudio } from "@/lib/hooks/use-audio-recorder";
import { audioBlobToWav, primeAudioContext } from "@/lib/audio/wav-encode";
import { loadTutorSession, saveTutorSession } from "@/lib/tutor/session-store";
import type { TutorMessage, TutorMode } from "@/lib/tutor/session-store";

interface TutorPanelProps {
    errorItemId: string;
    open: boolean;
    onClose: () => void;
}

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
type ChatMessage = TutorMessage & { audioUrl?: string };

export function TutorPanel({ errorItemId, open, onClose }: TutorPanelProps) {
    const { t, language } = useLanguage();
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [mode, setMode] = useState<TutorMode>('full');
    const [input, setInput] = useState('');
    const [streaming, setStreaming] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [transcribing, setTranscribing] = useState(false);
    const [asrError, setAsrError] = useState<string | null>(null);
    const listRef = useRef<HTMLDivElement>(null);
    /** 是否已经从 IndexedDB 读取过：避免首次挂载（open=false）把空会话写回去 */
    const loadedRef = useRef(false);
    const latestRef = useRef<{ mode: TutorMode; messages: ChatMessage[] }>({ mode: 'full', messages: [] });
    const speech = useSpeechRecognition(language, (text) => {
        setInput((current) => (current ? `${current} ${text}` : text));
    });
    const recorder = useAudioRecorder();
    const releaseRecorder = recorder.release;
    // 关闭抽屉时释放麦克风，避免一直占用
    useEffect(() => {
        if (open) return;
        releaseRecorder();
    }, [open, releaseRecorder]);
    // 浏览器自带识别可用时用它；不可用或报错（例如国内无法访问 Google 语音服务）时退回录音上传
    const usingBrowserAsr = speech.supported && !speech.error;
    const micAvailable = usingBrowserAsr || recorder.supported;
    const micActive = usingBrowserAsr ? speech.listening : recorder.recording;

    /** 把一轮问题发给讲题接口，助手回复以 SSE 流式追加到最后一条消息 */
    const streamTutor = useCallback(async (text: string, history: ChatMessage[]) => {
        if (streaming) return;
        setMessages((current) => [...current, { role: 'assistant', content: '' }]);
        setStreaming(true);
        setError(null);

        let reply = '';
        try {
            const response = await fetch('/api/tutor/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    errorItemId,
                    mode,
                    message: text,
                    language,
                    history: history.map(({ role, content }) => ({ role, content })),
                }),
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
            setMessages((current) => (current[current.length - 1]?.role === 'assistant' && !current[current.length - 1].content
                ? current.slice(0, -1)
                : current));
        } finally {
            setStreaming(false);
        }
    }, [errorItemId, language, mode, streaming, t.tutor.failed, t.tutor.quota]);

    /** 语音消息：先显示语音气泡，再后台识别，识别完自动发给老师 */
    const sendVoice = useCallback(async (recorded: RecordedAudio) => {
        const audioUrl = URL.createObjectURL(recorded.blob);
        const voice: ChatMessage = {
            role: 'user',
            content: '',
            kind: 'voice',
            durationMs: recorded.durationMs,
            transcription: 'pending',
            audioUrl,
        };
        const base: ChatMessage[] = [...messages, voice];
        setMessages(base);
        setTranscribing(true);
        setAsrError(null);
        try {
            const wav = recorded.blob.type === 'audio/wav' ? recorded.blob : await audioBlobToWav(recorded.blob);
            const form = new FormData();
            form.append('file', wav, 'speech.wav');
            const response = await fetch('/api/asr', { method: 'POST', body: form });
            const data = await response.json().catch(() => null) as { text?: string; code?: string } | null;
            if (!response.ok || !data?.text) {
                throw new Error(data?.code || 'ASR_FAILED');
            }
            const transcript = data.text;
            const done: ChatMessage = { ...voice, content: transcript, transcription: 'done' };
            setMessages((current) => current.map((message) => (message === voice ? done : message)));
            await streamTutor(transcript, [...base.slice(0, -1), done]);
        } catch (err) {
            setAsrError(err instanceof Error ? err.message : 'ASR_FAILED');
            setMessages((current) => current.map((message) => (message === voice ? { ...message, transcription: 'failed' } : message)));
        } finally {
            setTranscribing(false);
        }
    }, [messages, streamTutor]);
    /** 点一下开始录音，再点一下结束并作为语音消息发送 */
    const toggleMic = async () => {
        if (streaming || transcribing) return;
        setAsrError(null);
        if (usingBrowserAsr) {
            if (speech.listening) speech.stop();
            else speech.start();
            return;
        }
        if (!recorder.recording) {
            // 同步创建/恢复 AudioContext：iOS 要求音频上下文在用户手势里激活
            primeAudioContext();
            await recorder.start();
            return;
        }
        const recorded = await recorder.stop();
        if (!recorded) return;
        await sendVoice(recorded);
    };

    // 打开时从 IndexedDB 恢复本机会话
    useEffect(() => {
        if (!open) return;
        loadedRef.current = false;
        let cancelled = false;
        void loadTutorSession(errorItemId).then((record) => {
            if (cancelled) return;
            loadedRef.current = true;
            if (record) {
                setMessages(record.messages);
                setMode(record.mode);
            } else {
                setMessages([]);
                setMode('full');
            }
        });
        return () => {
            cancelled = true;
        };
    }, [open, errorItemId]);

    // 记录最新内容，供防抖保存与关闭时保存使用
    useEffect(() => {
        latestRef.current = { mode, messages };
    }, [mode, messages]);

    // 对话变化时防抖写入 IndexedDB，避免每个 delta 都写一次（audioUrl 是临时 blob，不写入）
    useEffect(() => {
        if (!open) return;
        const timer = window.setTimeout(() => {
            void saveTutorSession(
                errorItemId,
                latestRef.current.mode,
                latestRef.current.messages.map(({ role, content, kind, durationMs, transcription }) => ({
                    role, content, kind, durationMs, transcription,
                })),
            );
        }, 500);
        return () => window.clearTimeout(timer);
    }, [messages, mode, open, errorItemId]);

    // 关闭抽屉时立即保存一次，避免最后半秒的内容丢失
    useEffect(() => {
        if (open || !loadedRef.current) return;
        void saveTutorSession(
            errorItemId,
            latestRef.current.mode,
            latestRef.current.messages.map(({ role, content, kind, durationMs, transcription }) => ({
                role, content, kind, durationMs, transcription,
            })),
        );
    }, [open, errorItemId]);

    // 新消息滚到底部
    useEffect(() => {
        listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
    }, [messages, streaming]);

    const send = useCallback(async () => {
        const text = input.trim();
        if (!text || streaming) return;
        setInput('');
        const history: ChatMessage[] = [...messages, { role: 'user', content: text }];
        setMessages(history);
        await streamTutor(text, history);
    }, [messages, input, streaming, streamTutor]);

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
                                    <MarkdownRenderer content={message.content} />
                                ) : message.role === 'assistant' ? (
                                    <span className="flex items-center gap-2 text-muted-foreground">
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                        {t.tutor.thinking}
                                    </span>
                                ) : message.kind === 'voice' ? (
                                    <div className="space-y-1">
                                        {message.audioUrl && (
                                            <audio controls src={message.audioUrl} className="h-8 w-56 max-w-full" />
                                        )}
                                        <p className="text-xs opacity-90">
                                            {message.transcription === 'pending'
                                                ? t.tutor.transcribing
                                                : message.transcription === 'failed'
                                                    ? t.tutor.micErrors.asrFailed
                                                    : message.content}
                                        </p>
                                    </div>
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
                            {micAvailable ? (
                                <Button
                                    type="button"
                                    variant={micActive ? 'default' : 'outline'}
                                    disabled={streaming || transcribing}
                                    title={t.tutor.holdToTalk}
                                    aria-label={t.tutor.holdToTalk}
                                    className="h-12 w-12 shrink-0 touch-none select-none rounded-full p-0"
                                    onClick={() => void toggleMic()}
                                >
                                    <Mic className="h-6 w-6" />
                                </Button>
                            ) : (
                                <span className="text-xs text-muted-foreground">
                                    {speech.error === 'insecure' || recorder.error === 'insecure'
                                        ? t.tutor.micErrors.insecure
                                        : t.tutor.micUnsupported}
                                </span>
                            )}
                        </div>
                        <Button type="button" size="sm" onClick={() => void send()} disabled={streaming || !input.trim()}>
                            {streaming ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}
                            {streaming ? t.tutor.thinking : t.tutor.send}
                        </Button>
                    </div>
                    {micActive && !usingBrowserAsr && (
                        <p className="mt-1 text-xs text-muted-foreground">{t.tutor.recording}</p>
                    )}
                    {transcribing && <p className="mt-1 text-xs text-muted-foreground">{t.tutor.transcribing}</p>}
                    {asrError && (
                        <p className="mt-1 text-xs text-destructive">
                            {asrError === 'ASR_NOT_CONFIGURED'
                                ? t.tutor.micErrors.asrUnconfigured
                                : asrError === 'ASR_BUSY'
                                    ? t.tutor.micErrors.asrBusy
                                    : t.tutor.micErrors.asrFailed}
                        </p>
                    )}
                    {!asrError && speech.supported && speech.error && speech.error !== 'no-speech' && speech.error !== 'aborted' && (
                        <p className="mt-1 text-xs text-muted-foreground">
                            {t.tutor.micErrors[speech.error] ?? t.tutor.micErrors.unknown}
                        </p>
                    )}
                    {recorder.error && (
                        <p className="mt-1 text-xs text-destructive">
                            {recorder.error === 'no-data' ? t.tutor.micErrors.noData : t.tutor.micErrors[recorder.error] ?? t.tutor.micErrors.unknown}
                        </p>
                    )}
                    {recorder.diagnostics && (
                        <p className="mt-1 break-all font-mono text-[10px] text-muted-foreground">{recorder.diagnostics}</p>
                    )}
                </div>
            </div>
        </div>
    );
}

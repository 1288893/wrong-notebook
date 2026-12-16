"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { Camera, Loader2, Mic, PenLine, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MarkdownRenderer } from "@/components/markdown-renderer";
import { Explainable } from "@/components/explain/explainable";
import { useLanguage } from "@/contexts/LanguageContext";
import { frontendLogger } from "@/lib/frontend-logger";
import { useAudioRecorder } from "@/lib/hooks/use-audio-recorder";
import type { RecordedAudio } from "@/lib/hooks/use-audio-recorder";
import { audioBlobToWav, primeAudioContext } from "@/lib/audio/wav-encode";
import { loadTutorSession, saveTutorSession } from "@/lib/tutor/session-store";
import type { TutorMessage, TutorMode } from "@/lib/tutor/session-store";
import type { TutorAnalysis, TeachingDifficulty } from "@/lib/ai/tutor-analysis";
import type { TutorVerifyResult } from "@/lib/ai/tutor-verify";
import { Whiteboard } from "@/components/whiteboard/whiteboard";
import { prepareAnswerPhoto } from "@/lib/photo-input";

/** 提示等级低时：学生说不会/不知道就升一级；连续两次无法推进也升一级 */
const HINT_INCREASE_PATTERN = /不会|不知道|没思路|不懂|还是不明白|想不出|做不出|没想法|不会做/;
/** V3 快捷教学动作 */
const V3_ACTIONS = [
    { label: '给我提示', message: '给我一个提示，先不要给答案。' },
    { label: '加强提示', message: '我还是不太会，请把提示再具体一点，但先不要给答案。' },
    { label: '关键突破口', message: '这道题的关键突破口是什么？为什么？请先不要给完整答案。' },
    { label: '换一种解法', message: '请换一种与刚才不同的解法讲讲。' },
    { label: '检查我的思路', message: '请检查我写的解题思路有没有逻辑漏洞、漏条件或等价性问题。' },
    { label: '总结本题', message: '请总结这道题的核心方法与可迁移的结论。' },
    { label: '举一反三', message: '请给出基础、条件、综合三个层次的变式题，先不要给答案。' },
];

interface TutorPanelProps {
    errorItemId: string;
    /** 从哪个标签进入：题目 / 参考答案 / 解析 / 三种解题方法 */
    scope?: 'question' | 'answer' | 'analysis' | 'solutions';
    /** 当前标签的正文（解析或三种解法全文） */
    contextText?: string;
    /** 覆盖题目与答案（智能练习的变式题不是原错题） */
    questionText?: string;
    answerText?: string;
    /** 初次打开时的讲法，默认完整讲解 */
    initialMode?: TutorMode;
    /** 固定在输入框上方的快捷问题（如三种思路引导） */
    quickAsks?: Array<{ label: string; message: string }>;
    /** 打开后自动发送的快捷问题 */
    autoAsk?: string;
    /** 会话标识：同一错题的不同练习变式分开保存 */
    sessionId?: string;
    open: boolean;
    onClose: () => void;
}

/** 语音上限：DeepSeek ASR 最长 120 秒、8 MiB；留余量自动收尾 */
const MAX_RECORD_MS = 115_000;
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
/** ASR 上传与等待识别的上限：服务端上游超时 90s，客户端留出余量，避免前端先报超时 */
const ASR_TIMEOUT_MS = 100_000;
const STREAM_STALL_MS = 60_000;

let messageSeq = 0;
function nextMessageId(): string {
    messageSeq += 1;
    return `m${Date.now().toString(36)}-${messageSeq}`;
}

type ChatMessage = TutorMessage & { audioUrl?: string };

/** 引导问题按钮：内容用 Markdown 渲染，保证数学表达式正常显示 */
function QuestionChip({ children, onClick, active }: { children: string; onClick: () => void; active?: boolean }) {
    return (
        <div
            role="button"
            tabIndex={0}
            className={`cursor-pointer rounded-full border px-2.5 py-1 text-left text-xs ${
                active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-primary/30 bg-primary/5 text-foreground hover:bg-primary/10'
            }`}
            onClick={onClick}
            onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onClick();
                }
            }}
        >
            <span className="inline-block [&_p]:my-0 [&_.markdown-content]:text-xs"><MarkdownRenderer content={children} /></span>
        </div>
    );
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

function isAbort(err: unknown): boolean {
    return err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
}
/** 后端或网关没给出可读原因时，按状态码兜底（例如反代拦截上传返回 413 HTML） */
function mapHttpReason(status: number): string {
    if (status === 401) return 'UNAUTHORIZED';
    if (status === 413) return 'AUDIO_TOO_LARGE';
    if (status === 429) return 'ASR_BUSY';
    if (status === 502 || status === 503 || status === 504) return 'ASR_UNAVAILABLE';
    return `HTTP_${status}`;
}

/**
 * 讲题模式：错题详情里的对话抽屉。
 *
 * - 两种讲法：完整讲解 / 思路引导（只提示不给答案）
 * - 回答以 SSE 流式返回，边收边渲染
 * - 会话保存在本机 IndexedDB（按错题 id 区分），刷新不丢、不写库
 * - 语音输入只有一条路：录音（MediaRecorder）→ /api/asr（DeepSeek）→ 自动发送。
 *   不再使用浏览器自带识别：它在 iOS 第三方浏览器上「对象存在但不工作」，且国内网络常不可用
 */
export function TutorPanel({ errorItemId, scope = 'question', contextText, questionText, answerText, initialMode = 'full', quickAsks, autoAsk, sessionId, open, onClose }: TutorPanelProps) {
    const { t, language } = useLanguage();
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [mode, setMode] = useState<TutorMode>(initialMode);
    /** 每个标签、每种讲法各存一份对话：完整讲解与思路引导互不共用；练习变式再加 sessionId 区分 */
    const sessionKey = `${errorItemId}:${scope}:${mode}${sessionId ? `:${sessionId}` : ''}`;
    const [input, setInput] = useState('');
    const [streaming, setStreaming] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [transcribing, setTranscribing] = useState(false);
    const [asrError, setAsrError] = useState<string | null>(null);
    const [voiceNote, setVoiceNote] = useState<string | null>(null);
    const [asrDiag, setAsrDiag] = useState('');
    /** 打开面板时的开场问题 */
    const [starters, setStarters] = useState<string[]>([]);
    /** 已完成读取的会话 key：让「自动发送默认问题」能等到会话加载完成再执行 */
    const [loadedSessionKey, setLoadedSessionKey] = useState<string | null>(null);
    /** 正在整理当前对话 */
    const [summarizing, setSummarizing] = useState(false);
    /** V3：TSE 教学分析（每道题一次，缓存复用） */
    const [analysis, setAnalysis] = useState<TutorAnalysis | null>(null);
    /** V3：提示等级（1~5，跨讲法共享，切模式不丢） */
    const [hintLevel, setHintLevel] = useState(1);
    /** V3：教学深度 */
    const [teachingDifficulty, setTeachingDifficulty] = useState<TeachingDifficulty>('medium');
    /** V3：独立质量校验结果 */
    const [verification, setVerification] = useState<TutorVerifyResult | null>(null);
    const [verifying, setVerifying] = useState(false);
    const [verifyFailed, setVerifyFailed] = useState(false);
    /** 手写板：点击发送旁「手写」后在另一半屏幕打开 */
    const [boardOpen, setBoardOpen] = useState(false);
    const [recognizing, setRecognizing] = useState(false);
    /** 拍照提问：压缩照片或识别照片中的文字时置为 true（识别出文字后交给老师回答） */
    const [photoBusy, setPhotoBusy] = useState(false);
    const photoInputRef = useRef<HTMLInputElement>(null);
    /** V3：跨模式进度（已确认步骤 / 当前卡点 / 已失败的尝试） */
    const [progressState, setProgressState] = useState<{ completedSteps: string[]; currentObstacle: string; failedAttempts: string[] }>({
        completedSteps: [],
        currentObstacle: '',
        failedAttempts: [],
    });
    const progressRef = useRef<{ completedSteps: string[]; currentObstacle: string; failedAttempts: string[] }>({
        completedSteps: [],
        currentObstacle: '',
        failedAttempts: [],
    });
    /** 跨讲法共享的进度 key（不含 mode） */
    const progressKey = `${errorItemId}:${scope}${sessionId ? `:${sessionId}` : ''}`;
    /** 三种解法标签固定置顶的两个问题 */
    const fixedSolutionStarters = [
        '3 种解法的优势对比：为什么重点推荐第一种？',
        '使用瞪眼法解这个题，会比重点推荐的方法更快速更简便吗？',
    ];
    const displayStarters = quickAsks?.length
        ? quickAsks.map((item) => item.label)
        : scope === 'solutions'
            ? [...fixedSolutionStarters, ...starters.filter((question) => !fixedSolutionStarters.includes(question))].slice(0, 5)
            : starters;
    const listRef = useRef<HTMLDivElement>(null);
    /** 是否已经从 IndexedDB 读取过：避免首次挂载（open=false）把空会话写回去 */
    const loadedRef = useRef(false);
    /** 当前已加载的会话 key：切换标签/讲法时防止把旧内容写进新会话 */
    const loadedKeyRef = useRef<string | null>(null);
    const latestRef = useRef<{ mode: TutorMode; messages: ChatMessage[] }>({ mode: 'full', messages: [] });
    const streamingRef = useRef(false);
    const streamAbortRef = useRef<AbortController | null>(null);
    const finishingRef = useRef(false);

    const recorder = useAudioRecorder();
    const recorderStart = recorder.start;
    const recorderStop = recorder.stop;
    const releaseRecorder = recorder.release;

    /** 切换讲法前先把当前对话落盘，保证两种讲法的历史都不丢 */
    const switchMode = useCallback(async (next: TutorMode) => {
        if (next === mode) return;
        setVerification(null);
        setVerifyFailed(false);
        if (loadedKeyRef.current === sessionKey) {
            await saveTutorSession(
                sessionKey,
                mode,
                latestRef.current.messages.map(({ id, role, content, kind, durationMs, transcription, questions }) => ({
                    id, role, content, kind, durationMs, transcription, questions,
                })),
            );
        }
        setMode(next);
    }, [mode, sessionKey]);

    /** 清空当前对话（当前标签 + 当前讲法） */
    const clearChat = useCallback(async () => {
        setMessages([]);
        setError(null);
        setInput('');
        try {
            await saveTutorSession(sessionKey, mode, []);
        } catch {
            // 清空本地缓存失败不影响界面
        }
    }, [sessionKey, mode]);

    /** 把当前对话整理成结构化笔记，作为一条老师消息追加到对话里 */
    const summarizeChat = useCallback(async () => {
        if (summarizing) return;
        const dialogue = latestRef.current.messages
            .filter((message) => message.content?.trim())
            .map((message) => `${message.role === 'user' ? '学生' : '老师'}：${message.content}`)
            .join('\n');
        if (!dialogue.trim()) return;
        setSummarizing(true);
        try {
            const response = await fetch('/api/tutor/summarize', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ errorItemId, scope, conversation: dialogue, language }),
            });
            const data = await response.json().catch(() => null) as { summary?: string; message?: string } | null;
            if (!response.ok || !data?.summary) {
                throw new Error(data?.message || 'SUMMARIZE_FAILED');
            }
            setMessages((current) => [...current, { id: nextMessageId(), role: 'assistant', content: data.summary! }]);
        } catch {
            setError(t.tutor.boardFailed);
        } finally {
            setSummarizing(false);
        }
    }, [errorItemId, language, scope, summarizing, t.tutor.boardFailed]);

    // 关闭抽屉时释放麦克风，避免一直占用
    useEffect(() => {
        if (open) return;
        releaseRecorder();
    }, [open, releaseRecorder]);

    // 卸载时中止还在进行的回答流，并回收语音气泡的临时音频地址
    useEffect(() => () => {
        streamAbortRef.current?.abort();
        latestRef.current.messages.forEach((message) => {
            if (message.audioUrl) URL.revokeObjectURL(message.audioUrl);
        });
    }, []);

    /** 请求引导问题：starters 开场问题 / followups 回答后的追问 */
    const requestSuggestions = useCallback(async (kind: 'starters' | 'followups', lastAnswer?: string): Promise<string[]> => {
        try {
            const response = await fetch('/api/tutor/suggest', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    errorItemId,
                    scope,
                    kind,
                    ...(contextText ? { contextText } : {}),
                    ...(questionText ? { questionText } : {}),
                    ...(answerText ? { answerText } : {}),
                    ...(lastAnswer ? { lastAnswer } : {}),
                    language,
                }),
            });
            if (!response.ok) return [];
            const data = await response.json().catch(() => null) as { questions?: string[] } | null;
            return Array.isArray(data?.questions) ? data.questions.slice(0, 3) : [];
        } catch {
            return [];
        }
    }, [errorItemId, scope, contextText, questionText, answerText, language]);

    /** 把一轮问题发给讲题接口，助手回复以 SSE 流式追加到最后一条消息 */
    const streamTutor = useCallback(async (text: string, history: ChatMessage[]) => {
        if (streamingRef.current) return;
        streamingRef.current = true;
        setStreaming(true);
        setError(null);
        const assistantId = nextMessageId();
        setMessages((current) => [...current, { id: assistantId, role: 'assistant', content: '' }]);

        const controller = new AbortController();
        streamAbortRef.current = controller;
        // 60 秒没有任何数据就中止：否则卡住的流会把发送与麦克风按钮永久禁掉
        let stallTimer = window.setTimeout(() => controller.abort(), STREAM_STALL_MS);
        const resetStall = () => {
            window.clearTimeout(stallTimer);
            stallTimer = window.setTimeout(() => controller.abort(), STREAM_STALL_MS);
        };

        let reply = '';
        try {
            const response = await fetch('/api/tutor/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    errorItemId,
                    scope,
                    ...(contextText ? { contextText } : {}),
                    ...(questionText ? { questionText } : {}),
                    ...(answerText ? { answerText } : {}),
                    mode: latestRef.current.mode,
                    ...(analysis ? { analysis } : {}),
                    ...(latestRef.current.mode === 'hint' ? { hintLevel } : {}),
                    teachingDifficulty,
                    ...(progressState.currentObstacle || progressState.failedAttempts.length > 0 ? { progress: progressState } : {}),
                    message: text,
                    language,
                    history: history.map(({ role, content }) => ({ role, content })),
                }),
                signal: controller.signal,
            });
            if (!response.ok) {
                const data = await response.json().catch(() => null) as { message?: string; code?: string } | null;
                throw new Error(data?.message || data?.code || `HTTP ${response.status}`);
            }
            if (!response.body) throw new Error('NO_STREAM');

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let failure: string | null = null;
            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                resetStall();
                buffer += decoder.decode(value, { stream: true });
                const parsed = parseSseBlocks(buffer);
                buffer = parsed.rest;
                for (const { event, data } of parsed.events) {
                    if (event === 'delta') {
                        const payload = JSON.parse(data) as { text?: string };
                        if (!payload.text) continue;
                        reply += payload.text;
                        setMessages((current) => {
                            const last = current[current.length - 1];
                            if (!last || last.role !== 'assistant') {
                                return [...current, { id: nextMessageId(), role: 'assistant', content: reply }];
                            }
                            return [...current.slice(0, -1), { ...last, content: reply }];
                        });
                    } else if (event === 'error') {
                        failure = (JSON.parse(data) as { code?: string }).code ?? 'TUTOR_FAILED';
                    }
                }
            }
            if (failure) throw new Error(failure);
            if (!reply.trim()) throw new Error('EMPTY_REPLY');
            // 回答完成后生成 3 个追问，挂在对应回答下面
            void requestSuggestions('followups', reply).then((questions) => {
                if (!questions.length) return;
                setMessages((current) => current.map((message) => (message.id === assistantId ? { ...message, questions } : message)));
            });
        } catch (err) {
            const code = isAbort(err) ? 'STREAM_TIMEOUT' : (err instanceof Error ? err.message : String(err));
            frontendLogger.error('[Tutor]', 'chat failed', { code });
            setError(code === 'AI_DAILY_LIMIT' ? t.tutor.quota : t.tutor.failed);
            setMessages((current) => (current[current.length - 1]?.role === 'assistant' && !current[current.length - 1].content
                ? current.slice(0, -1)
                : current));
        } finally {
            window.clearTimeout(stallTimer);
            streamAbortRef.current = null;
            streamingRef.current = false;
            setStreaming(false);
        }
    }, [errorItemId, scope, contextText, questionText, answerText, language, requestSuggestions, t.tutor.failed, t.tutor.quota, analysis, hintLevel, teachingDifficulty, progressState]);

    /** 把一句话作为学生提问发送（开场问题与追问点击都走这里） */
    const ask = useCallback(async (text: string) => {
        if (streamingRef.current || transcribing) return;
        // V3：思路引导中，学生表示不会/要求加强提示 → 提示等级 +1（最多 L5）
        if (latestRef.current.mode === 'hint' && HINT_INCREASE_PATTERN.test(text)) {
            setHintLevel((level) => Math.min(5, level + 1));
        }
        // V3：记录当前卡点与已失败尝试，供下一轮讲解避开重复路线
        const nextProgress = { ...progressRef.current };
        if (HINT_INCREASE_PATTERN.test(text)) nextProgress.currentObstacle = text.slice(0, 120);
        if (/换一种|走不通|行不通|行不通|刚才.*不对|这个思路不对|换条路/.test(text)) {
            const failed = analysis?.selectedStrategy.name ?? '上一条思路';
            if (!nextProgress.failedAttempts.includes(failed)) nextProgress.failedAttempts = [...nextProgress.failedAttempts, failed].slice(-5);
        }
        progressRef.current = nextProgress;
        setProgressState(nextProgress);
        setVerification(null);
        const history: ChatMessage[] = [...latestRef.current.messages, { id: nextMessageId(), role: 'user', content: text }];
        setMessages(history);
        await streamTutor(text, history);
    }, [streamTutor, transcribing, analysis]);

    // 打开时自动发送默认快捷问题（如「重点推荐思路引导」），同一会话只发一次
    const autoAskedRef = useRef<string | null>(null);
    useEffect(() => {
        if (!open || !autoAsk) return;
        if (mode !== initialMode) return;
        if (autoAskedRef.current === sessionKey) return;
        if (loadedSessionKey !== sessionKey) return;
        autoAskedRef.current = sessionKey;
        if (messages.length === 0) void ask(autoAsk);
    }, [open, autoAsk, sessionKey, messages.length, ask, mode, initialMode, loadedSessionKey]);

    // 仅在面板从关闭变为打开时回到入口要求的讲法；打开期间学生可自由切换完整讲解/思路引导
    const wasOpenRef = useRef(false);
    useEffect(() => {
        const justOpened = open && !wasOpenRef.current;
        wasOpenRef.current = open;
        if (justOpened && mode !== initialMode) {
            setMode(initialMode);
        }
    }, [open, initialMode, mode]);

    /** 语音消息：先显示语音气泡，再后台识别，识别完自动发给老师 */
    const sendVoice = useCallback(async (recorded: RecordedAudio) => {
        const id = nextMessageId();
        const audioUrl = URL.createObjectURL(recorded.blob);
        const voice: ChatMessage = {
            id,
            role: 'user',
            content: '',
            kind: 'voice',
            durationMs: recorded.durationMs,
            transcription: 'pending',
            audioUrl,
        };
        setMessages((current) => [...current, voice]);
        setTranscribing(true);
        setAsrError(null);
        setAsrDiag('');

        try {
            const wav = recorded.blob.type === 'audio/wav' ? recorded.blob : await audioBlobToWav(recorded.blob);
            if (wav.size > MAX_UPLOAD_BYTES) {
                setAsrDiag(`upload ${wav.size} bytes > ${MAX_UPLOAD_BYTES}`);
                throw new Error('AUDIO_TOO_LARGE');
            }
            const form = new FormData();
            form.append('file', wav, 'speech.wav');
            const controller = new AbortController();
            const timer = window.setTimeout(() => controller.abort(), ASR_TIMEOUT_MS);
            let response: Response;
            try {
                response = await fetch('/api/asr', { method: 'POST', body: form, signal: controller.signal });
            } finally {
                window.clearTimeout(timer);
            }
            const data = await response.json().catch(() => null) as {
                text?: string;
                message?: string;
                code?: string;
                details?: { upstreamStatus?: number; upstreamMessage?: string | null };
            } | null;
            if (!response.ok || !data?.text) {
                // 后端把具体原因放在 message（code 固定为 BAD_REQUEST），所以优先读 message
                const reason = response.status === 401
                    ? 'UNAUTHORIZED'
                    : (data?.message || data?.code || mapHttpReason(response.status));
                const upstream = data?.details?.upstreamMessage ? ` | upstream: ${data.details.upstreamMessage}` : '';
                setAsrDiag(`asr ${response.status} ${reason}${upstream}`);
                throw new Error(reason);
            }
            const transcript = data.text.trim();
            setAsrDiag(`asr ok ${wav.size} bytes ${(recorded.durationMs / 1000).toFixed(1)}s`);
            const doneVoice: ChatMessage = { ...voice, content: transcript, transcription: 'done' };
            setMessages((current) => current.map((message) => (message.id === id ? doneVoice : message)));
            // 转写完成就不再算「识别中」，否则回答期间麦克风与发送会一直被禁用
            setTranscribing(false);
            const current = latestRef.current.messages;
            const history = current.some((message) => message.id === id)
                ? current.map((message) => (message.id === id ? doneVoice : message))
                : [...current, doneVoice];
            await streamTutor(transcript, history);
        } catch (err) {
            const code = isAbort(err) ? 'ASR_TIMEOUT' : (err instanceof Error ? err.message : 'ASR_FAILED');
            setAsrError(code);
            setMessages((current) => current.map((message) => (message.id === id ? { ...message, transcription: 'failed' } : message)));
        } finally {
            setTranscribing(false);
        }
    }, [streamTutor]);

    const finishRecording = useCallback(async () => {
        // 到上限自动结束与手动点击可能同时发生：只允许走一次，避免同一段录音发两次
        if (finishingRef.current) return;
        finishingRef.current = true;
        try {
            const recorded = await recorderStop();
            if (recorded) await sendVoice(recorded);
        } finally {
            finishingRef.current = false;
        }
    }, [recorderStop, sendVoice]);

    // 录音到上限自动结束并发送，避免超过 ASR 的 120 秒限制
    useEffect(() => {
        if (!recorder.recording) return;
        const timer = window.setTimeout(() => {
            setVoiceNote(t.tutor.micErrors.tooLong);
            void finishRecording();
        }, MAX_RECORD_MS);
        return () => window.clearTimeout(timer);
    }, [recorder.recording, finishRecording, t.tutor.micErrors.tooLong]);

    /** 点一下开始录音，再点一下结束并作为语音消息发送 */
    const toggleMic = async () => {
        if (streaming || transcribing || recorder.starting) return;
        setAsrError(null);
        setVoiceNote(null);
        if (recorder.recording) {
            await finishRecording();
            return;
        }
        // 同步创建/恢复 AudioContext：iOS 要求音频上下文在用户手势里激活
        primeAudioContext();
        await recorderStart();
    };

    // 打开或切换标签/讲法时，从 IndexedDB 恢复对应会话
    useEffect(() => {
        if (!open) return;
        loadedRef.current = false;
        loadedKeyRef.current = null;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- 切换会话时先清空，避免显示上一个讲法的内容
        setMessages([]);
        let cancelled = false;
        void loadTutorSession(sessionKey).then((record) => {
            if (cancelled) return;
            loadedRef.current = true;
            loadedKeyRef.current = sessionKey;
            if (record) {
                setMessages(record.messages.map((message) => ({ ...message, id: message.id ?? nextMessageId() })));
            } else {
                setMessages([]);
            }
            setLoadedSessionKey(sessionKey);
        });
        return () => {
            cancelled = true;
        };
    }, [open, sessionKey]);

    // V3：读取提示等级（跨讲法共享）与教学深度
    useEffect(() => {
        if (!open) return;
        try {
            const saved = sessionStorage.getItem(`tutor-progress:${progressKey}`);
            const savedLevel = saved ? Math.min(5, Math.max(1, Number(saved) || 1)) : 1;
            // eslint-disable-next-line react-hooks/set-state-in-effect -- 打开面板时读取本机教学进度
            setHintLevel(savedLevel);
            const difficulty = localStorage.getItem('tutor-difficulty');
            if (difficulty === 'basic' || difficulty === 'medium' || difficulty === 'advanced') {
                setTeachingDifficulty(difficulty);
            }
        } catch {
            // 读取失败时用默认值
        }
    }, [open, progressKey]);

    useEffect(() => {
        if (!open) return;
        try {
            sessionStorage.setItem(`tutor-progress:${progressKey}`, String(hintLevel));
        } catch {
            // 隐私模式写不进去时只保留在内存
        }
    }, [hintLevel, progressKey, open]);

    // V3：TSE 教学分析，每道题生成一次并缓存；失败不影响讲解
    useEffect(() => {
        if (!open || analysis) return;
        const cacheKey = `tutor-analysis-v1:${progressKey}`;
        try {
            const cached = sessionStorage.getItem(cacheKey);
            if (cached) {
                // eslint-disable-next-line react-hooks/set-state-in-effect -- 读取本机缓存的教学分析
                setAnalysis(JSON.parse(cached) as TutorAnalysis);
                return;
            }
        } catch {
            // 缓存损坏则重新请求
        }
        let cancelled = false;
        void fetch('/api/tutor/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                errorItemId,
                scope,
                ...(questionText ? { questionText } : {}),
                ...(answerText ? { answerText } : {}),
                ...(contextText ? { contextText } : {}),
                language,
            }),
        })
            .then((response) => (response.ok ? response.json() : null))
            .then((data: { analysis?: TutorAnalysis | null } | null) => {
                if (cancelled || !data?.analysis) return;
                setAnalysis(data.analysis);
                try {
                    sessionStorage.setItem(cacheKey, JSON.stringify(data.analysis));
                } catch {
                    // 忽略缓存失败
                }
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [open, analysis, errorItemId, scope, questionText, answerText, contextText, language, progressKey]);

    useEffect(() => {
        if (!open) return;
        try {
            const raw = sessionStorage.getItem(`tutor-progress-state:${progressKey}`);
            const parsed = raw ? JSON.parse(raw) as { completedSteps?: unknown; currentObstacle?: unknown; failedAttempts?: unknown } : null;
            const next = {
                completedSteps: Array.isArray(parsed?.completedSteps) ? parsed!.completedSteps.filter((v): v is string => typeof v === 'string').slice(0, 10) : [],
                currentObstacle: typeof parsed?.currentObstacle === 'string' ? parsed.currentObstacle : '',
                failedAttempts: Array.isArray(parsed?.failedAttempts) ? parsed!.failedAttempts.filter((v): v is string => typeof v === 'string').slice(0, 5) : [],
            };
            progressRef.current = next;
            // eslint-disable-next-line react-hooks/set-state-in-effect -- 打开面板时恢复跨模式进度
            setProgressState(next);
        } catch {
            // 读取失败时从空进度开始
        }
    }, [open, progressKey]);

    useEffect(() => {
        if (!open) return;
        try {
            sessionStorage.setItem(`tutor-progress-state:${progressKey}`, JSON.stringify(progressState));
        } catch {
            // 隐私模式写不进去时仅本次保留
        }
    }, [progressState, progressKey, open]);

    /** V3：独立校验上一条老师回答的数学正确性 */
    const verifyLastAnswer = useCallback(async () => {
        if (verifying || latestRef.current.mode !== 'full') return;
        const last = [...latestRef.current.messages].reverse().find((message) => message.role === 'assistant' && message.content.trim());
        if (!last) return;
        setVerifying(true);
        setVerification(null);
        setVerifyFailed(false);
        try {
            const response = await fetch('/api/tutor/verify', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    errorItemId,
                    ...(questionText ? { questionText } : {}),
                    ...(answerText ? { answerText } : {}),
                    ...(contextText ? { contextText } : {}),
                    explanation: last.content,
                    language,
                }),
            });
            const data = await response.json().catch(() => null) as { result?: TutorVerifyResult | null } | null;
            if (data?.result) setVerification(data.result);
            else setVerifyFailed(true);
        } catch {
            setVerifyFailed(true);
        } finally {
            setVerifying(false);
        }
    }, [verifying, errorItemId, questionText, answerText, contextText, language]);

    /** 手写/拍照提问：白板或照片 → 识别文字 → 自动发给老师（同一识别接口 /api/tutor/recognize） */
    const sendHandwriting = useCallback(async (image: Blob, source: 'board' | 'photo' = 'board') => {
        if (recognizing || streamingRef.current) return;
        setRecognizing(true);
        setError(null);
        try {
            const form = new FormData();
            form.append('file', image, source === 'photo' ? 'answer.jpg' : 'board.png');
            form.append('language', language);
            const response = await fetch('/api/tutor/recognize', { method: 'POST', body: form });
            const data = await response.json().catch(() => null) as { text?: string; message?: string } | null;
            if (!response.ok || !data?.text) {
                throw new Error(data?.message || 'RECOGNIZE_FAILED');
            }
            setBoardOpen(false);
            // 照片里的文字已经识别出来，接下来交给老师回答；按钮不必继续显示「正在识别照片…」
            if (source === 'photo') setPhotoBusy(false);
            await ask(data.text);
        } catch {
            setError(source === 'photo' ? t.tutor.photoRecognizeFailed : '手写内容识别失败，请重试。');
        } finally {
            setRecognizing(false);
        }
    }, [recognizing, language, ask, t]);

    /** 拍照提问：拍纸上写的思路或问题 → 压缩成 JPEG → 与白板同一识别接口 → 识别文字后自动发送 */
    const handlePhotoSelected = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        // 清空选择，允许重拍或再次选择同一张照片
        event.target.value = '';
        if (!file || recognizing || streamingRef.current || photoBusy) return;
        setError(null);
        setPhotoBusy(true);
        try {
            const jpeg = await prepareAnswerPhoto(file);
            await sendHandwriting(jpeg, 'photo');
        } catch {
            setError(t.tutor.photoFailed);
        } finally {
            setPhotoBusy(false);
        }
    };

    // 打开且还没有对话时，生成 3 个针对本标签的开场问题（同标签缓存，不重复请求）；有预设快捷问题时不再请求
    useEffect(() => {
        if (!open || messages.length > 0 || quickAsks?.length) return;
        // v2：旧缓存里的开场问题没有按 $...$ 规范公式，换 key 让它们重新生成
        const cacheKey = `tutor-starters-v2:${sessionKey}`;
        try {
            const cached = sessionStorage.getItem(cacheKey);
            if (cached) {
                const parsed: unknown = JSON.parse(cached);
                if (Array.isArray(parsed) && parsed.length) {
                    // eslint-disable-next-line react-hooks/set-state-in-effect -- 打开面板时读取本机缓存的开场问题
                    setStarters(parsed.filter((item): item is string => typeof item === 'string'));
                    return;
                }
            }
        } catch {
            // 读缓存失败则重新请求
        }
        let cancelled = false;
        void requestSuggestions('starters').then((questions) => {
            if (cancelled || !questions.length) return;
            setStarters(questions);
            try {
                sessionStorage.setItem(cacheKey, JSON.stringify(questions));
            } catch {
                // 隐私模式写不进去时只在本次显示
            }
        });
        return () => {
            cancelled = true;
        };
    }, [open, sessionKey, messages.length, requestSuggestions, quickAsks]);

    // 记录最新内容，供防抖保存、关闭时保存与异步流程读取
    useEffect(() => {
        latestRef.current = { mode, messages };
    }, [mode, messages]);

    // 对话变化时防抖写入 IndexedDB，避免每个 delta 都写一次（audioUrl 是临时 blob，不写入）
    useEffect(() => {
        if (!open) return;
        if (loadedKeyRef.current !== sessionKey) return;
        const timer = window.setTimeout(() => {
            void saveTutorSession(
                sessionKey,
                latestRef.current.mode,
                latestRef.current.messages.map(({ id, role, content, kind, durationMs, transcription, questions }) => ({
                    id, role, content, kind, durationMs, transcription, questions,
                })),
            );
        }, 500);
        return () => window.clearTimeout(timer);
    }, [messages, mode, open, sessionKey]);

    // 关闭抽屉时立即保存一次，避免最后半秒的内容丢失
    useEffect(() => {
        if (open || !loadedRef.current) return;
        if (loadedKeyRef.current !== sessionKey) return;
        void saveTutorSession(
            sessionKey,
            latestRef.current.mode,
            latestRef.current.messages.map(({ id, role, content, kind, durationMs, transcription, questions }) => ({
                id, role, content, kind, durationMs, transcription, questions,
            })),
        );
    }, [open, sessionKey]);

    // 新消息滚到底部
    useEffect(() => {
        listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
    }, [messages, streaming]);

    const send = useCallback(async () => {
        const text = input.trim();
        if (!text || streamingRef.current || transcribing) return;
        setInput('');
        const history: ChatMessage[] = [...latestRef.current.messages, { id: nextMessageId(), role: 'user', content: text }];
        setMessages(history);
        await streamTutor(text, history);
    }, [input, transcribing, streamTutor]);

    if (!open) return null;

    const micAvailable = recorder.supported;
    const micActive = recorder.recording;
    const micErrorText = (code: string | null) => {
        if (!code) return null;
        const table = t.tutor.micErrors as Record<string, string>;
        // 后端用 ASR_BUSY / AUDIO_TOO_LARGE 这类大写码，录音用 no-data 这类小写码：去掉符号后统一比对
        const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
        const key = Object.keys(table).find((name) => normalize(name) === normalize(code));
        return key ? table[key] : table.unknown;
    };
    const asrErrorText = micErrorText(asrError);
    const recorderErrorText = micErrorText(recorder.error);
    const diagnostics = [recorder.diagnostics, asrDiag].filter(Boolean).join(' | ');
    const lastUserText = [...messages].reverse().find((message) => message.role === 'user')?.content;

    return (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
            <div
                className="flex h-full w-full flex-col border-l bg-background shadow-xl sm:w-1/2 sm:max-w-none"
                onClick={(event) => event.stopPropagation()}
            >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
                    <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold">{t.tutor.title}</p>
                        <p className="truncate text-xs text-muted-foreground">{t.tutor.scopeLabels[scope]}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                        <Button
                            type="button"
                            size="sm"
                            variant={mode === 'full' ? 'default' : 'outline'}
                            onClick={() => void switchMode('full')}
                        >
                            {t.tutor.modeFull}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant={mode === 'hint' ? 'default' : 'outline'}
                            onClick={() => void switchMode('hint')}
                        >
                            {t.tutor.modeHint}
                        </Button>
                        <select
                            value={teachingDifficulty}
                            onChange={(event) => {
                                const next = event.target.value as TeachingDifficulty;
                                setTeachingDifficulty(next);
                                try {
                                    localStorage.setItem('tutor-difficulty', next);
                                } catch {
                                    // 写不进去时仅本次生效
                                }
                            }}
                            aria-label="教学深度"
                            title="教学深度"
                            className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                        >
                            <option value="basic">基础</option>
                            <option value="medium">适中</option>
                            <option value="advanced">深入</option>
                        </select>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void summarizeChat()}
                            disabled={summarizing || messages.length === 0}
                        >
                            {summarizing ? t.tutor.boardSummarizing : t.tutor.boardSummarize}
                        </Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => void clearChat()} disabled={messages.length === 0}>
                            {t.tutor.boardClear}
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
                        <div key={message.id ?? `${message.role}-${index}`} className={`flex flex-col ${message.role === 'user' ? 'items-end' : 'items-start'}`}>
                            <div className={`max-w-[90%] rounded-lg px-3 py-2 text-sm ${
                                message.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted'
                            }`}>
                                {message.role === 'assistant' && message.content ? (
                                    <Explainable context={{ errorItemId }}>
                                        <MarkdownRenderer content={message.content} />
                                    </Explainable>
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
                                                    ? asrErrorText ?? t.tutor.micErrors.asrFailed
                                                    : message.content}
                                        </p>
                                    </div>
                                ) : (
                                    <MarkdownRenderer content={message.content} />
                                )}
                            </div>
                            {message.questions && message.questions.length > 0 && (
                                <div className="mt-1.5 flex max-w-[95%] flex-wrap gap-1.5">
                                    {message.questions.map((question) => (
                                        <QuestionChip key={question} onClick={() => void ask(question)}>{question}</QuestionChip>
                                    ))}
                                </div>
                            )}
                        </div>
                    ))}
                    {error && <p className="text-sm text-destructive">{error}</p>}
                </div>

                <div className="border-t p-3">
                    {verifyFailed && (
                        <p className="mb-2 text-xs text-muted-foreground">暂时无法校验，请稍后再试。</p>
                    )}
                    {verification && (
                        <div className={`mb-2 rounded-md border px-3 py-2 text-xs ${
                            verification.verdict === 'pass'
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
                                : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
                        }`}>
                            <div className="mb-1 flex items-center justify-between gap-2">
                                <span className="font-semibold">{verification.verdict === 'pass' ? '校验通过：未发现数学错误' : '校验发现问题'}</span>
                                <button type="button" className="text-xs underline" onClick={() => setVerification(null)}>关闭</button>
                            </div>
                            {verification.summary && (
                                <MarkdownRenderer content={verification.summary} className="mb-1 text-xs [&_p]:my-0" />
                            )}
                            {verification.issues.length > 0 && (
                                <ul className="list-disc space-y-0.5 pl-4">
                                    {verification.issues.map((issue) => (
                                        <li key={issue}>
                                            <MarkdownRenderer content={issue} className="text-xs [&_p]:my-0" />
                                        </li>
                                    ))}
                                </ul>
                            )}
                            {verification.suggestions.length > 0 && (
                                <div className="mt-1">
                                    <span>建议：</span>
                                    <MarkdownRenderer content={verification.suggestions.join('；')} className="inline-block text-xs [&_p]:my-0" />
                                </div>
                            )}
                        </div>
                    )}
                    {analysis && analysis.validation.risks.length > 0 && (
                        <div className="mb-2 rounded-md border border-border bg-muted/30 px-2 py-1.5">
                            <p className="mb-0.5 text-xs font-medium text-muted-foreground">题目提醒</p>
                            <ul className="list-disc space-y-0.5 pl-4">
                                {analysis.validation.risks.map((risk) => (
                                    <li key={risk}>
                                        <MarkdownRenderer content={risk} className="text-xs [&_p]:my-0" />
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    <div className="mb-2 flex flex-wrap gap-1.5">
                        {mode === 'full' && (
                            <button
                                type="button"
                                className="rounded-full border border-emerald-500/50 px-2 py-0.5 text-xs text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
                                onClick={() => void verifyLastAnswer()}
                                disabled={verifying || streaming}
                            >
                                {verifying ? '校验中…' : '校验上一条解答'}
                            </button>
                        )}
                        {V3_ACTIONS.map((action) => (
                            <button
                                key={action.label}
                                type="button"
                                className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted"
                                onClick={() => void ask(action.message)}
                            >
                                {action.label}
                            </button>
                        ))}
                    </div>
                    {quickAsks && quickAsks.length > 0 && (
                        <div className="mb-2 flex flex-wrap gap-1.5">
                            {quickAsks.map((item) => (
                                <QuestionChip key={item.label} onClick={() => void ask(item.message)} active={lastUserText === item.message}>
                                    {item.label}
                                </QuestionChip>
                            ))}
                        </div>
                    )}
                    {!quickAsks?.length && displayStarters.length > 0 && messages.length === 0 && (
                        <div className="mb-2">
                            <p className="mb-1 text-xs text-muted-foreground">{t.tutor.suggestHint}</p>
                            <div className="flex flex-wrap gap-1.5">
                                {displayStarters.map((question) => (
                                    <QuestionChip key={question} onClick={() => void ask(question)}>{question}</QuestionChip>
                                ))}
                            </div>
                        </div>
                    )}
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
                                    disabled={streaming || transcribing || recorder.starting}
                                    title={t.tutor.holdToTalk}
                                    aria-label={t.tutor.holdToTalk}
                                    className="h-12 shrink-0 touch-none select-none rounded-full px-4"
                                    onClick={() => void toggleMic()}
                                >
                                    <Mic className="mr-1.5 h-5 w-5" />
                                    {micActive ? t.tutor.listening : t.tutor.voiceAnswer}
                                </Button>
                            ) : (
                                <span className="text-xs text-muted-foreground">
                                    {recorderErrorText ?? t.tutor.micUnsupported}
                                </span>
                            )}
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-1">
                            <input
                                ref={photoInputRef}
                                type="file"
                                accept="image/*"
                                capture="environment"
                                className="hidden"
                                aria-label={t.tutor.photoInput}
                                onChange={(event) => void handlePhotoSelected(event)}
                            />
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => photoInputRef.current?.click()}
                                disabled={streaming || transcribing || recognizing || photoBusy}
                                title={t.tutor.photoInputHint}
                            >
                                {photoBusy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Camera className="mr-1 h-4 w-4" />}
                                {photoBusy ? t.tutor.photoRecognizing : t.tutor.photoInput}
                            </Button>
                            <Button
                                type="button"
                                size="sm"
                                variant={boardOpen ? 'default' : 'outline'}
                                onClick={() => setBoardOpen((value) => !value)}
                                disabled={streaming || transcribing || photoBusy}
                            >
                                <PenLine className="mr-1 h-4 w-4" />
                                手写
                            </Button>
                            <Button type="button" size="sm" onClick={() => void send()} disabled={streaming || transcribing || !input.trim()}>
                                {streaming ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}
                                {streaming ? t.tutor.thinking : t.tutor.send}
                            </Button>
                        </div>
                    </div>
                    {micActive && <p className="mt-1 text-xs text-muted-foreground">{t.tutor.recording}</p>}
                    {recorder.starting && <p className="mt-1 text-xs text-muted-foreground">{t.tutor.micStarting}</p>}
                    {transcribing && <p className="mt-1 text-xs text-muted-foreground">{t.tutor.transcribing}</p>}
                    {voiceNote && <p className="mt-1 text-xs text-muted-foreground">{voiceNote}</p>}
                    {asrErrorText && <p className="mt-1 text-xs text-destructive">{asrErrorText}</p>}
                    {recorderErrorText && micAvailable && <p className="mt-1 text-xs text-destructive">{recorderErrorText}</p>}
                    {diagnostics && (
                        <p className="mt-1 break-all font-mono text-[10px] text-muted-foreground">{diagnostics}</p>
                    )}
                </div>
            </div>
            {boardOpen && (
                <div
                    className="fixed inset-0 z-[60] flex flex-col border-l bg-background sm:static sm:z-auto sm:h-full sm:w-1/2"
                    onClick={(event) => event.stopPropagation()}
                >
                    <div className="min-h-0 flex-1 overflow-y-auto p-3">
                        <Whiteboard
                            inline
                            busy={recognizing}
                            disabled={streaming}
                            submitLabel="识别并发送"
                            storageKey={`tutor-board:${progressKey}`}
                            onClose={() => setBoardOpen(false)}
                            onSubmit={(image) => void sendHandwriting(image)}
                        />
                    </div>
                </div>
            )}
        </div>
    );
}

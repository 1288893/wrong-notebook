"use client";

/**
 * 讲题会话的本地存储（IndexedDB）。
 *
 * 不写数据库、不影响任何现有表；IndexedDB 比 localStorage 容量大得多，
 * 适合存较长的多轮对话。浏览器不支持或隐私模式写入失败时静默降级，不影响讲题。
 */

const DB_NAME = 'wrong-notebook-tutor';
const STORE_NAME = 'sessions';
const DB_VERSION = 1;

export type TutorMode = 'full' | 'hint';

export interface TutorMessage {
    /** 消息稳定 id：异步更新（语音转写）按它定位，不依赖对象引用 */
    id?: string;
    role: 'user' | 'assistant';
    content: string;
    /** voice：用户发的语音消息（气泡里可播放）；缺省为文字 */
    kind?: 'voice';
    /** 语音时长（毫秒），用于显示 */
    durationMs?: number;
    /** 语音转写状态：pending 表示还在识别 */
    transcription?: 'pending' | 'done' | 'failed';
    /** 老师回答后生成的 3 个追问（点击即可发送） */
    questions?: string[];
}

export interface TutorSessionRecord {
    errorItemId: string;
    mode: TutorMode;
    messages: TutorMessage[];
    updatedAt: number;
}

function openDatabase(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((resolve) => {
        try {
            const request = indexedDB.open(DB_NAME, DB_VERSION);
            request.onupgradeneeded = () => {
                const database = request.result;
                if (!database.objectStoreNames.contains(STORE_NAME)) {
                    database.createObjectStore(STORE_NAME, { keyPath: 'errorItemId' });
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => resolve(null);
            request.onblocked = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
}

function runTransaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
    return openDatabase().then((database) => {
        if (!database) return null;
        return new Promise<T | null>((resolve) => {
            try {
                const transaction = database.transaction(STORE_NAME, mode);
                const request = action(transaction.objectStore(STORE_NAME));
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => resolve(null);
                transaction.oncomplete = () => database.close();
                transaction.onerror = () => resolve(null);
                transaction.onabort = () => resolve(null);
            } catch {
                resolve(null);
            }
        });
    });
}

export async function loadTutorSession(errorItemId: string): Promise<TutorSessionRecord | null> {
    const record = await runTransaction<TutorSessionRecord | undefined>('readonly', (store) => store.get(errorItemId));
    if (!record || record.errorItemId !== errorItemId) return null;
    return {
        errorItemId,
        mode: record.mode === 'hint' ? 'hint' : 'full',
        messages: Array.isArray(record.messages) ? record.messages : [],
        updatedAt: record.updatedAt ?? 0,
    };
}

export async function saveTutorSession(errorItemId: string, mode: TutorMode, messages: TutorMessage[]): Promise<void> {
    await runTransaction('readwrite', (store) => store.put({
        errorItemId,
        mode,
        messages,
        updatedAt: Date.now(),
    } satisfies TutorSessionRecord));
}

export async function clearTutorSession(errorItemId: string): Promise<void> {
    await runTransaction('readwrite', (store) => store.delete(errorItemId));
}

/** 把单声道浮点采样编码为 16 位 PCM WAV；DeepSeek ASR 接受 WAV 或 Ogg Opus */
export function encodeWavMono(samples: Float32Array, sampleRate: number): Blob {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);

    const writeText = (offset: number, text: string) => {
        for (let index = 0; index < text.length; index += 1) {
            view.setUint8(offset + index, text.charCodeAt(index));
        }
    };

    writeText(0, "RIFF");
    view.setUint32(4, 36 + samples.length * 2, true);
    writeText(8, "WAVE");
    writeText(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeText(36, "data");
    view.setUint32(40, samples.length * 2, true);

    let offset = 44;
    for (let index = 0; index < samples.length; index += 1) {
        const value = Math.max(-1, Math.min(1, samples[index]));
        view.setInt16(offset, value < 0 ? value * 0x8000 : value * 0x7fff, true);
        offset += 2;
    }
    return new Blob([buffer], { type: "audio/wav" });
}

/**
 * 上传前统一重采样到 24 kHz 单声道：
 * - 24000 在 DeepSeek 允许的 WAV 采样率列表内，也落在 Web Audio 规范保证支持的 22050~96000 区间；
 *   16000 虽被 DeepSeek 接受，但旧版 WebKit 的 OfflineAudioContext 会直接抛错
 * - 48 kHz 单声道 16 位约 96 KB/s，87 秒就超过 ASR 的 8 MiB 上限；24 kHz 约 48 KB/s，120 秒也放得下
 */
const ASR_SAMPLE_RATE = 24000;

/**
 * 复用同一个 AudioContext：iOS Safari 对同时存在的 AudioContext 数量有限制，
 * 每次解码都新建会在第二次之后失败。
 */
let sharedContext: AudioContext | null = null;

function getAudioContext(): AudioContext {
    sharedContext ??= new AudioContext();
    return sharedContext;
}

/** 全局共用的 AudioContext：录音采集与朗读播放都复用它（iOS 限制实例数量） */
export function getSharedAudioContext(): AudioContext {
    return getAudioContext();
}

/** 在用户点击的同步阶段调用：提前创建并激活 AudioContext（iOS 要求） */
export function primeAudioContext(): void {
    try {
        const context = getAudioContext();
        if (context.state === "suspended") void context.resume().catch(() => {
            // 恢复失败时等解码阶段再试
        });
    } catch {
        // 不支持 AudioContext 时静默跳过
    }
}

/** 用 OfflineAudioContext 重采样并混成单声道；不可用或抛错时返回 null */
async function resampleMono(audio: AudioBuffer, sampleRate: number): Promise<Float32Array | null> {
    if (typeof OfflineAudioContext === "undefined") return null;
    try {
        const length = Math.max(1, Math.ceil(audio.duration * sampleRate));
        const offline = new OfflineAudioContext(1, length, sampleRate);
        const source = offline.createBufferSource();
        source.buffer = audio;
        source.connect(offline.destination);
        source.start();
        const rendered = await offline.startRendering();
        return rendered.getChannelData(0);
    } catch {
        return null;
    }
}

/** 把录音得到的压缩音频解码并转成单声道 WAV，便于上传给 ASR */
export async function audioBlobToWav(blob: Blob): Promise<Blob> {
    const context = getAudioContext();
    if (context.state === "suspended") {
        await context.resume().catch(() => {
            // 恢复失败时 decodeAudioData 仍可能可用
        });
    }
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    const resampled = await resampleMono(audio, ASR_SAMPLE_RATE);
    if (resampled) return encodeWavMono(resampled, ASR_SAMPLE_RATE);
    // 退路：保持原采样率（44100/48000 也在允许列表内，只是体积更大）
    return encodeWavMono(audio.getChannelData(0), audio.sampleRate);
}

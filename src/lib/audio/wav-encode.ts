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

/** 把录音得到的压缩音频解码成单声道 WAV，便于上传给 ASR */
export async function audioBlobToWav(blob: Blob): Promise<Blob> {
    const context = getAudioContext();
    if (context.state === "suspended") {
        await context.resume().catch(() => {
            // 恢复失败时 decodeAudioData 仍可能可用
        });
    }
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    return encodeWavMono(audio.getChannelData(0), audio.sampleRate);
}

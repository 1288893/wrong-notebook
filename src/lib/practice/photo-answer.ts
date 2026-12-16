/**
 * 拍照作答：把手机拍的照片解码成可交给手写判分接口的 JPEG。
 * - 复用图片处理流程解码，手机相册的 HEIC/HEIF 照片与 EXIF 方向都能正确处理；
 * - 限制最长边与体积（判分接口上限 4MB），超出时先降质量再缩尺寸；
 * - 白底填充，避免透明区域转 JPEG 变黑。
 * 与白板「识别并判分」共用同一个判分类目：返回的 JPEG 直接交给 session.gradeHandwriting。
 */
import { prepareImage } from "@/lib/image-pipeline";

/** 作答照片输出限制：最长边 2048、JPEG 体积控制在判分接口的 4MB 上限内 */
const PHOTO_MAX_LONG_EDGE = 2048;
const PHOTO_MAX_BYTES = 3.5 * 1024 * 1024;
const PHOTO_START_QUALITY = 0.9;
const PHOTO_MIN_QUALITY = 0.6;
const PHOTO_SHRINK_STEP = 0.85;

function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("CANVAS_EMPTY"))), "image/jpeg", quality);
    });
}

export async function prepareAnswerPhoto(file: Blob): Promise<Blob> {
    const prepared = await prepareImage(file);
    try {
        const scale = Math.min(1, PHOTO_MAX_LONG_EDGE / Math.max(prepared.width, prepared.height));
        let width = Math.max(1, Math.floor(prepared.width * scale));
        let height = Math.max(1, Math.floor(prepared.height * scale));
        const canvas = document.createElement("canvas");
        const draw = () => {
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext("2d");
            if (!context) throw new Error("CANVAS_UNSUPPORTED");
            context.fillStyle = "#ffffff";
            context.fillRect(0, 0, width, height);
            context.drawImage(prepared.source, 0, 0, width, height);
        };
        draw();
        let quality = PHOTO_START_QUALITY;
        let blob = await canvasToJpeg(canvas, quality);
        for (let attempt = 0; blob.size > PHOTO_MAX_BYTES && attempt < 10; attempt += 1) {
            if (quality > PHOTO_MIN_QUALITY) {
                quality = Math.max(PHOTO_MIN_QUALITY, Math.round((quality - 0.1) * 100) / 100);
            } else {
                width = Math.max(1, Math.floor(width * PHOTO_SHRINK_STEP));
                height = Math.max(1, Math.floor(height * PHOTO_SHRINK_STEP));
                draw();
            }
            blob = await canvasToJpeg(canvas, quality);
        }
        return blob;
    } finally {
        prepared.dispose();
    }
}

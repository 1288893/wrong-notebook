// @vitest-environment jsdom
/**
 * 练习「拍照作答」：调用相机/选择照片 → 压成 JPEG → 与白板共用判分回调；
 * 照片处理失败时提示错误且不提交。
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    prepare: vi.fn(),
    onSubmit: vi.fn(),
    toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));

vi.mock("@/lib/practice/photo-answer", () => ({ prepareAnswerPhoto: mocks.prepare }));
vi.mock("@/lib/feedback", () => ({ toast: mocks.toast }));

import { LanguageProvider } from "@/contexts/LanguageContext";
import { PhotoAnswerButton } from "@/components/practice/photo-answer-button";

let root: Root;
let host: HTMLDivElement;
const jpeg = new Blob(["jpeg"], { type: "image/jpeg" });

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    localStorage.setItem("language", "zh");
    mocks.prepare.mockResolvedValue(jpeg);
    URL.createObjectURL = vi.fn(() => "blob:answer-preview");
    URL.revokeObjectURL = vi.fn();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
});

afterEach(() => {
    act(() => root.unmount());
    host.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
});

async function render(props: { disabled?: boolean; busy?: boolean } = {}) {
    await act(async () => {
        root.render(
            <LanguageProvider>
                <PhotoAnswerButton onSubmit={mocks.onSubmit} {...props} />
            </LanguageProvider>,
        );
    });
}

function pick(input: HTMLInputElement, file: File) {
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("PhotoAnswerButton", () => {
    it("显示拍照作答按钮，输入使用手机后置相机或图片选择", async () => {
        await render();
        const button = host.querySelector("button");
        expect(button?.textContent).toContain("拍照作答");
        const input = host.querySelector<HTMLInputElement>('input[type="file"]');
        expect(input).not.toBeNull();
        expect(input?.getAttribute("accept")).toBe("image/*");
        expect(input?.getAttribute("capture")).toBe("environment");
        expect(input?.className).toContain("hidden");
    });

    it("选择照片后压缩为 JPEG 并走白板相同的判分回调，同时显示预览", async () => {
        await render();
        const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
        const file = new File(["raw"], "answer.heic", { type: "image/heic" });
        await act(async () => {
            pick(input, file);
        });
        expect(mocks.prepare).toHaveBeenCalledWith(file);
        expect(mocks.onSubmit).toHaveBeenCalledWith(jpeg);
        const preview = host.querySelector<HTMLImageElement>("img");
        expect(preview?.getAttribute("src")).toBe("blob:answer-preview");
    });

    it("照片读取/压缩失败时不提交并提示重拍", async () => {
        mocks.prepare.mockRejectedValueOnce(new Error("HEIC_DECODE_FAILED"));
        await render();
        const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
        await act(async () => {
            pick(input, new File(["bad"], "answer.heic", { type: "image/heic" }));
        });
        expect(mocks.onSubmit).not.toHaveBeenCalled();
        expect(mocks.toast.error).toHaveBeenCalledWith("照片读取失败，请重拍或改用白板手写");
        expect(host.querySelector("img")).toBeNull();
    });

    it("已提交或识别中时禁用按钮", async () => {
        await render({ disabled: true });
        expect(host.querySelector("button")?.disabled).toBe(true);
    });
});

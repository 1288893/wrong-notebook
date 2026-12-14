-- 手写作答：保存识别文字与分步判分结果（不保存原图）
ALTER TABLE "PracticeRecord" ADD COLUMN "recognizedText" TEXT;
ALTER TABLE "PracticeRecord" ADD COLUMN "score" INTEGER;
ALTER TABLE "PracticeRecord" ADD COLUMN "maxScore" INTEGER;
ALTER TABLE "PracticeRecord" ADD COLUMN "scoreDetail" TEXT;

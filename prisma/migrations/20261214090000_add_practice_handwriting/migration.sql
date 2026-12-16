-- 手写作答：保存识别文字与分步判分结果（不保存原图）
-- 注意：PracticeRecord.score 已由上游迁移 20261207100000_add_practice_sub_results 添加（REAL），这里不再重复添加
ALTER TABLE "PracticeRecord" ADD COLUMN "recognizedText" TEXT;
ALTER TABLE "PracticeRecord" ADD COLUMN "maxScore" INTEGER;
ALTER TABLE "PracticeRecord" ADD COLUMN "scoreDetail" TEXT;

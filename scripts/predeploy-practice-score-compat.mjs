#!/usr/bin/env node
/**
 * 启动前兼容处理：旧版本 fork 在迁移 20261214090000_add_practice_handwriting 里已经提前添加了
 * PracticeRecord.score（INTEGER），而上游迁移 20261207100000_add_practice_sub_results 也会
 * ADD COLUMN "score" REAL，直接执行会报 duplicate column name: score。
 *
 * 这里只处理「已有 score、缺 subResults、且上游迁移尚未记录」这一种历史状态：
 *   1. 补上 subResults 列；
 *   2. 把上游迁移记为已应用（校验和取 migration.sql 的 SHA-256）。
 * 全新数据库或已升级过的数据库什么都不做，退出码为 0；其余错误照常让迁移流程失败。
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MIGRATION_NAME = '20261207100000_add_practice_sub_results';

function databasePathFromUrl(url) {
    if (!url || !url.startsWith('file:')) return null;
    let target = url.slice('file:'.length).split('?')[0];
    if (target.startsWith('//')) target = target.slice(2);
    return target;
}

const dbPath = databasePathFromUrl(process.env.DATABASE_URL || 'file:/app/data/dev.db');
if (!dbPath || !existsSync(dbPath)) {
    process.exit(0);
}

let db;
try {
    db = new DatabaseSync(dbPath);
    const tableExists = (name) => Boolean(db.prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
    if (!tableExists('PracticeRecord')) {
        process.exit(0);
    }

    const columns = db.prepare('PRAGMA table_info("PracticeRecord")').all().map((column) => column.name);
    if (columns.includes('subResults') || !columns.includes('score')) {
        // 全新数据库或已升级完成：交给正常迁移流程
        process.exit(0);
    }

    if (tableExists('_prisma_migrations') && db.prepare('SELECT 1 AS found FROM "_prisma_migrations" WHERE migration_name = ?').get(MIGRATION_NAME)) {
        process.exit(0);
    }

    db.exec('ALTER TABLE "PracticeRecord" ADD COLUMN "subResults" TEXT');
    const sqlPath = resolve(process.cwd(), 'prisma/migrations', MIGRATION_NAME, 'migration.sql');
    const checksum = createHash('sha256').update(readFileSync(sqlPath)).digest('hex');
    const now = Date.now();
    db.prepare(
        'INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count) VALUES (?, ?, ?, ?, ?, NULL, ?, 1)',
    ).run(randomUUID(), checksum, now, MIGRATION_NAME, '', now);
    console.log(`[Entrypoint] Added legacy PracticeRecord.subResults and marked ${MIGRATION_NAME} as applied.`);
} catch (error) {
    console.error('[Entrypoint] Failed to patch legacy PracticeRecord migration state:', error);
    process.exitCode = 1;
} finally {
    db?.close();
}

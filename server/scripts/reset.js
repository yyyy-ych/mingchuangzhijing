/** 重置演示数据：清空所有表并重新种数据（不删库文件，避免文件被占用） */
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');
const file = process.env.XUECANG_DB || join(dir, 'xuecang.db');

if (!existsSync(file)) {
  console.log('还没有数据库，直接启动服务就会自动生成演示数据。');
  process.exit(0);
}

const db = new DatabaseSync(file);
db.exec('PRAGMA foreign_keys = OFF');
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
for (const t of tables) db.exec(`DROP TABLE IF EXISTS "${t.name}"`);
db.close();
console.log(`已清空 ${tables.length} 张表。重新启动服务即会写入演示数据。`);

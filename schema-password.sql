-- 简课时 · 密码登录支持（增量迁移）
--
-- 仅对尚未加过密码列的旧库执行一次。
-- 重复执行会报 "duplicate column name"，属正常现象，不是数据损坏。
--
-- 在已有库上执行不会影响任何现有数据：
--   ALTER TABLE ADD COLUMN 只追加空列，原有行保留，password_hash 为 NULL
--   已有账号原本用验证码登录，加上这两列后依然可以用验证码登录
--
-- 执行方式：
--   wrangler d1 execute jiankeshi-db --remote --file=./schema-password.sql
--
-- 新建数据库不用跑这个：schema.sql 里已包含这两列。

ALTER TABLE users ADD COLUMN password_hash TEXT;
ALTER TABLE users ADD COLUMN password_updated_at TEXT;

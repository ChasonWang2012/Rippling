-- 邮箱验证码 + 用户邮箱绑定
--
-- email_verification：注册时下发的 6 位验证码（只存哈希，10 分钟过期，最多试 5 次）
-- user_email：用户绑定的真实邮箱（user 表的 email 仍是 学号@rippling.local 占位）

CREATE TABLE IF NOT EXISTS email_verification (
  id         TEXT PRIMARY KEY,
  email      TEXT NOT NULL,
  codeHash   TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  expiresAt  TEXT NOT NULL,
  createdAt  TEXT NOT NULL,
  ip         TEXT
);

CREATE INDEX IF NOT EXISTS idx_email_verification_email
  ON email_verification (email, createdAt DESC);

CREATE INDEX IF NOT EXISTS idx_email_verification_ip
  ON email_verification (ip, createdAt DESC);

CREATE TABLE IF NOT EXISTS user_email (
  userId     TEXT PRIMARY KEY,
  email      TEXT NOT NULL UNIQUE,
  verifiedAt TEXT NOT NULL,
  createdAt  TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_email_email
  ON user_email (email);

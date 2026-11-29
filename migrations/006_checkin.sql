-- ============================================================
--  006 每日打卡（每日一签）
--
--  每人每天最多一条记录（userId + checkinDate 唯一），
--  签文在服务端按 hash(userId + 日期) 生成，结果固定不可改。
--
--  为什么把宜/忌也存下来：
--    1. 词库以后修改，历史签文不会跟着变（用户回看时不会「昨天明明不是这个」）
--    2. 查询单条 SQL 即可，不必重新计算
-- ============================================================

CREATE TABLE IF NOT EXISTS user_checkin (
  id            TEXT PRIMARY KEY,
  userId        TEXT NOT NULL,
  -- 北京时间日期 YYYY-MM-DD
  checkinDate   TEXT NOT NULL,
  -- 运势档位 0-6 与稳定标识
  fortuneTier   INTEGER NOT NULL,
  fortuneKey    TEXT NOT NULL,
  -- 两条宜 / 两忌
  yi1           TEXT NOT NULL,
  yi2           TEXT NOT NULL,
  ji1           TEXT NOT NULL,
  ji2           TEXT NOT NULL,
  -- 连续打卡天数
  streak        INTEGER NOT NULL DEFAULT 1,
  -- 本次打卡发放的活跃度
  pointsAwarded INTEGER NOT NULL DEFAULT 0,
  createdAt     TEXT NOT NULL
);

-- 同一人同一天只能有一条
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_checkin_unique
  ON user_checkin (userId, checkinDate);

-- 取某人最近记录（算连签）
CREATE INDEX IF NOT EXISTS idx_user_checkin_recent
  ON user_checkin (userId, checkinDate DESC);

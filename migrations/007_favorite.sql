-- ============================================================
--  007 收藏夹
--
--  谁在什么时候收藏了哪条内容。
--  同一人同一目标只保留一条（取消收藏 = 删除记录，再收藏会新建一条并刷新时间）。
--
--  targetType 目前只用 'post'：收藏列表直接复用推荐流的卡片结构，
--  帖子是唯一能完整还原（标题/摘要/作者/计数）的类型。
--  其他类型以后要接，只需在 favorite.ts 的组装函数里加分支，表结构不用改。
-- ============================================================

CREATE TABLE IF NOT EXISTS user_favorite (
  id         TEXT PRIMARY KEY,
  userId     TEXT NOT NULL,
  targetType TEXT NOT NULL,
  targetId   TEXT NOT NULL,
  createdAt  TEXT NOT NULL
);

-- 同一人同一目标只能有一条
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_favorite_unique
  ON user_favorite (userId, targetType, targetId);

-- 收藏列表按时间倒序取
CREATE INDEX IF NOT EXISTS idx_user_favorite_recent
  ON user_favorite (userId, createdAt DESC);

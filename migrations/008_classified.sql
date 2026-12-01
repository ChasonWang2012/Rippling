-- ============================================================
--  Rippling — 008_classified.sql
--  分类信息（失物招领 B1 / 二手市场 B2）结构化数据
--
--  设计：
--    这两个功能不新建业务表，而是「普通帖子 + 结构化元信息」：
--      - 帖子照常写 post 表 → 评论、点赞、收藏、举报、@ 提醒全部免费复用
--      - 结构化字段写 post_meta（kind / sub / state + JSON data）
--    把 sub（寻物/招领）与 state（进行中/已解决）单独存列，
--    是为了筛选能走索引，而不是每次 json_extract 全表扫。
--
--  kind：lost_found 失物招领 / market 二手市场
--  sub ：lost_found → lost 寻物 / found 招领；market → NULL
--  state：lost_found → open 进行中 / done 已解决
--         market     → onsale 在售 / sold 已售
-- ============================================================

CREATE TABLE IF NOT EXISTS post_meta (
    postId    TEXT PRIMARY KEY,
    kind      TEXT NOT NULL,
    sub       TEXT,
    state     TEXT NOT NULL,
    data      TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
);

-- 列表主查询：WHERE kind = ? AND sub = ? AND state = ? ORDER BY createdAt DESC
CREATE INDEX IF NOT EXISTS idx_post_meta_kind_state
    ON post_meta (kind, state, sub);

-- 按时间倒序列出某类信息（列表默认态）
CREATE INDEX IF NOT EXISTS idx_post_meta_kind_created
    ON post_meta (kind, createdAt);

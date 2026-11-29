-- ============================================================
--  005 活跃度与名字颜色档位
--
--  背景：
--    原 nameColor 按角色等级自动计算（普通/活跃/认证/管理员/板块长/超管），
--    用户无法自主选择。本次改为「活跃度购买五档颜色」：
--      灰(0) → 蓝(100) → 绿(300) → 橙(700) → 红(1500)
--    管理员/超级管理员固定紫色，不参与购买。
--
--  新增字段：
--    activityPoints  当前可用活跃度（消费后扣减）
--    colorTier       当前颜色档位 0-4（0=灰，默认）
--    lastActiveDate  上次获得「每日登录」加分的日期（YYYY-MM-DD，防重复）
-- ============================================================

ALTER TABLE user_profile ADD COLUMN activityPoints INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user_profile ADD COLUMN colorTier INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user_profile ADD COLUMN lastActiveDate TEXT;

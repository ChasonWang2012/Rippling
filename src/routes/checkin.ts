/**
 * 每日打卡 API 路由
 *
 * 路由表（挂载前缀 /api/checkin）：
 *   GET  /   今日运势与打卡状态（登录即可）
 *   POST /   打卡（每天一次，+2 活跃度）
 *
 * 签文服务端生成、按 (userId, 日期) 固定，前端无法重抽。
 */

import { Hono } from "hono";
import type { CloudflareEnv } from "../auth";
import type { AppContextVars } from "../middleware/auth";
import { getCheckinState, performCheckin, CHECKIN_POINTS } from "../db";
import { checkRateLimit } from "../utils/rate-limit";
import { UNAUTHORIZED, RATE_LIMITED, INTERNAL_ERROR } from "../utils/errors";

type E = { Bindings: CloudflareEnv; Variables: AppContextVars };

const checkinRoutes = new Hono<E>();

// ------------------------------------------------------------
//  GET / — 今日运势 + 是否已打卡
// ------------------------------------------------------------

checkinRoutes.get("/", async (c) => {
  const user = c.get("user");
  if (!user) {
    return c.json(
      { success: false, error: { code: UNAUTHORIZED.code, message: UNAUTHORIZED.message } },
      UNAUTHORIZED.statusCode as any
    );
  }

  try {
    const state = await getCheckinState(c.env.DB, user.id);
    return c.json({ success: true, data: { ...state, reward: CHECKIN_POINTS } });
  } catch (err) {
    console.error("[checkin] 查询失败:", err);
    return c.json(
      { success: false, error: { code: INTERNAL_ERROR.code, message: "运势查询失败，稍后再试" } },
      INTERNAL_ERROR.statusCode as any
    );
  }
});

// ------------------------------------------------------------
//  POST / — 打卡
// ------------------------------------------------------------

checkinRoutes.post("/", async (c) => {
  const user = c.get("user");
  if (!user) {
    return c.json(
      { success: false, error: { code: UNAUTHORIZED.code, message: UNAUTHORIZED.message } },
      UNAUTHORIZED.statusCode as any
    );
  }

  // 防刷：每小时 20 次（正常用户一天 1 次，够宽松）
  const rate = checkRateLimit(user.id, "checkin", 3600, 20);
  if (rate.limited) {
    return c.json(
      { success: false, error: { code: RATE_LIMITED.code, message: RATE_LIMITED.message } },
      RATE_LIMITED.statusCode as any
    );
  }

  try {
    const result = await performCheckin(c.env.DB, user.id);
    return c.json({ success: true, data: { ...result, reward: CHECKIN_POINTS } });
  } catch (err) {
    console.error("[checkin] 打卡失败:", err);
    return c.json(
      { success: false, error: { code: INTERNAL_ERROR.code, message: "打卡失败，稍后再试" } },
      INTERNAL_ERROR.statusCode as any
    );
  }
});

export default checkinRoutes;

/**
 * 每日打卡 API 路由
 *
 * 路由表（挂载前缀 /api/checkin）：
 *   GET  /   今日运势与打卡状态（登录即可）
 *   POST /   打卡（每天一次，+2 活跃度）
 *   GET  /leaderboard  打卡排行榜（week / total / streak）
 *
 * 签文服务端生成、按 (userId, 日期) 固定，前端无法重抽。
 */

import { Hono } from "hono";
import type { CloudflareEnv } from "../auth";
import type { AppContextVars } from "../middleware/auth";
import {
  getCheckinState,
  performCheckin,
  getCheckinLeaderboard,
  CHECKIN_POINTS,
  type LeaderboardRange,
} from "../db";
import { checkRateLimit } from "../utils/rate-limit";
import { computeNameColor, loadNameColors } from "../utils/userLevel";
import { UNAUTHORIZED, RATE_LIMITED, INTERNAL_ERROR } from "../utils/errors";

type E = { Bindings: CloudflareEnv; Variables: AppContextVars };

const checkinRoutes = new Hono<E>();

/**
 * 计算当前用户的展示名颜色
 *
 * 与管理面板 / 帖子作者用的是同一套规则：
 * 管理员及以上固定紫色，普通用户按已购买档位（灰/蓝/绿/橙/红）。
 * 失败不影响打卡，退回档位色。
 */
async function resolveNameColor(
  db: D1Database,
  user: { permissions: bigint },
  colorTier: number
): Promise<string> {
  try {
    const palette = await loadNameColors(db);
    return computeNameColor(user.permissions, palette, false, colorTier);
  } catch (err) {
    console.error("[checkin] 名字颜色计算失败:", err);
    return "#64748B";
  }
}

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
    const nameColor = await resolveNameColor(c.env.DB, user, state.colorTier);
    return c.json({ success: true, data: { ...state, reward: CHECKIN_POINTS, nameColor } });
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
    const nameColor = await resolveNameColor(c.env.DB, user, result.colorTier);
    return c.json({ success: true, data: { ...result, reward: CHECKIN_POINTS, nameColor } });
  } catch (err) {
    console.error("[checkin] 打卡失败:", err);
    return c.json(
      { success: false, error: { code: INTERNAL_ERROR.code, message: "打卡失败，稍后再试" } },
      INTERNAL_ERROR.statusCode as any
    );
  }
});

// ------------------------------------------------------------
//  GET /leaderboard  — 打卡排行榜
//
//  range：week 近 7 天 / total 累计 / streak 当前连签
//  登录用户额外拿到自己的名次（未上榜为 null）。
// ------------------------------------------------------------

checkinRoutes.get("/leaderboard", async (c) => {
  const rawRange = (c.req.query("range") ?? "week").toLowerCase();
  const range: LeaderboardRange =
    rawRange === "total" || rawRange === "streak" ? rawRange : "week";

  const rawLimit = Number(c.req.query("limit"));
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 30;

  try {
    const user = c.get("user");
    const result = await getCheckinLeaderboard(c.env.DB, range, limit, user?.id);
    return c.json({ success: true, data: result });
  } catch (err) {
    console.error("[checkin] 排行榜查询失败:", err);
    return c.json(
      { success: false, error: { code: INTERNAL_ERROR.code, message: "排行榜加载失败，稍后再试" } },
      INTERNAL_ERROR.statusCode as any
    );
  }
});

export default checkinRoutes;

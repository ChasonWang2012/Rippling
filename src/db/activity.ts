/**
 * 活跃度与名字颜色档位
 *
 * 规则（2026-11 改版）：
 *   - 活跃度来源：发帖 +5、评论 +2、帖子被赞 +1、每日首次登录 +1、每日打卡 +2
 *   - 五档颜色：灰(0) → 蓝(100) → 绿(300) → 橙(700) → 红(1500)
 *   - 购买为「一次性消耗」：花掉对应活跃度，档位直接变成该档
 *     （降档也要重新购买，价格相同）
 *   - 管理员 / 超级管理员固定紫色，不参与购买
 *
 * 存储：user_profile.activityPoints / colorTier / lastActiveDate
 */

import { nowISO } from "../utils/time";
import { getTierPrice, normalizeColorTier, type ColorTier } from "../utils/userLevel";

// ============================================================
//  分值表
// ============================================================

/** 各行为获得的活跃度（改这里即可调整，全站生效） */
export const ACTIVITY_POINTS = {
  /** 发布帖子 */
  createPost: 5,
  /** 发表评论 */
  createComment: 2,
  /** 帖子被他人点赞 */
  receiveLike: 1,
  /** 每日首次登录 */
  dailyLogin: 1,
  /** 每日打卡（每日一签） */
  dailyCheckin: 2,
} as const;

// ============================================================
//  工具
// ============================================================

/**
 * 今天（北京时间 UTC+8）的日期串 YYYY-MM-DD
 *
 * 用 UTC 会导致早上 8 点前算成前一天，学生晚上登录会漏加分。
 */
export function todayInChina(): string {
  const d = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

// ============================================================
//  加分
// ============================================================

/**
 * 给用户增加活跃度
 *
 * 静默失败：加分属于附属行为，不能让发帖/评论因加分异常而失败。
 */
export async function addActivityPoints(
  db: D1Database,
  userId: string | null | undefined,
  points: number
): Promise<void> {
  if (!userId || !Number.isFinite(points) || points <= 0) return;
  try {
    await db
      .prepare(
        "UPDATE user_profile SET activityPoints = activityPoints + ?, updatedAt = ? WHERE userId = ?"
      )
      .bind(Math.floor(points), nowISO(), userId)
      .run();
  } catch (err) {
    console.error("[activity] 加分失败:", err);
  }
}

/**
 * 每日登录加分（同一天只加一次）
 *
 * 用条件 UPDATE 保证原子性：只有 lastActiveDate 不是今天才会命中。
 *
 * @returns 是否本次真的加了分
 */
export async function touchDailyLogin(
  db: D1Database,
  userId: string
): Promise<boolean> {
  const today = todayInChina();
  try {
    const result = await db
      .prepare(
        `UPDATE user_profile
            SET activityPoints = activityPoints + ?,
                lastActiveDate = ?,
                updatedAt = ?
          WHERE userId = ?
            AND (lastActiveDate IS NULL OR lastActiveDate <> ?)`
      )
      .bind(ACTIVITY_POINTS.dailyLogin, today, nowISO(), userId, today)
      .run();
    return (result.meta.changes ?? 0) > 0;
  } catch (err) {
    console.error("[activity] 每日登录加分失败:", err);
    return false;
  }
}

// ============================================================
//  查询与购买
// ============================================================

/** 活跃度与档位现状 */
export interface ActivityInfo {
  /** 当前可用活跃度 */
  activityPoints: number;
  /** 当前颜色档位 0-4 */
  colorTier: ColorTier;
}

/** 读取用户的活跃度与档位（无资料行时回退 0） */
export async function getActivityInfo(
  db: D1Database,
  userId: string
): Promise<ActivityInfo> {
  const row = await db
    .prepare("SELECT activityPoints, colorTier FROM user_profile WHERE userId = ?")
    .bind(userId)
    .first<{ activityPoints: number | null; colorTier: number | null }>();

  return {
    activityPoints: row?.activityPoints ?? 0,
    colorTier: normalizeColorTier(row?.colorTier ?? 0),
  };
}

/** 购买结果码 */
export type PurchaseCode =
  | "OK"
  | "INVALID_TIER"
  | "ALREADY_CURRENT"
  | "INSUFFICIENT_POINTS";

/** 购买结果 */
export interface PurchaseResult {
  ok: boolean;
  code: PurchaseCode;
  /** 购买后的余额（ok 时有效） */
  activityPoints?: number;
  /** 购买后的档位（ok 时有效） */
  colorTier?: ColorTier;
}

/**
 * 购买颜色档位（一次性消耗活跃度）
 *
 * 用带条件的原子 UPDATE 扣分，避免并发下扣成负数。
 */
export async function purchaseColorTier(
  db: D1Database,
  userId: string,
  tierInput: unknown
): Promise<PurchaseResult> {
  const tier = normalizeColorTier(tierInput);
  const price = getTierPrice(tier);

  if (price < 0) return { ok: false, code: "INVALID_TIER" };

  const current = await getActivityInfo(db, userId);
  if (current.colorTier === tier) return { ok: false, code: "ALREADY_CURRENT" };

  if (price > 0) {
    const result = await db
      .prepare(
        `UPDATE user_profile
            SET activityPoints = activityPoints - ?,
                colorTier = ?,
                updatedAt = ?
          WHERE userId = ?
            AND activityPoints >= ?`
      )
      .bind(price, tier, nowISO(), userId, price)
      .run();

    if ((result.meta.changes ?? 0) === 0) {
      return { ok: false, code: "INSUFFICIENT_POINTS" };
    }
  } else {
    // 0 档（灰）免费，直接切回
    await db
      .prepare("UPDATE user_profile SET colorTier = ?, updatedAt = ? WHERE userId = ?")
      .bind(tier, nowISO(), userId)
      .run();
  }

  const after = await getActivityInfo(db, userId);
  return { ok: true, code: "OK", ...after };
}

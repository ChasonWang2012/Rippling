/**
 * 每日打卡（每日一签）数据访问层
 *
 * 表：user_checkin（userId + checkinDate 唯一）
 * 签文由 utils/fortune.ts 按 hash(userId + 日期) 生成 —— 同一天结果固定，
 * 刷新/换设备都一样，前端无法「重抽」。
 */

import { ACTIVITY_POINTS, addActivityPoints, getActivityInfo, todayInChina } from "./activity";
import {
  drawFortune,
  findFortuneItem,
  findFortuneLevel,
  JI_POOL,
  YI_POOL,
  type DailyFortune,
} from "../utils/fortune";
import { computeNameColor, loadNameColors } from "../utils/userLevel";
import { generateUUID } from "../utils/uuid";
import { nowISO } from "../utils/time";

/** 打卡奖励（活跃度） */
export const CHECKIN_POINTS = ACTIVITY_POINTS.dailyCheckin;

/** user_checkin 行 */
interface CheckinRow {
  id: string;
  userId: string;
  checkinDate: string;
  fortuneTier: number;
  fortuneKey: string;
  yi1: string;
  yi2: string;
  ji1: string;
  ji2: string;
  streak: number;
  pointsAwarded: number;
  createdAt: string;
}

/** 打卡状态（前端一次拿齐） */
export interface CheckinState {
  /** 今天是否已打卡 */
  checkedIn: boolean;
  /** 今日运势：**打卡之后才返回**（未打卡为 null，先打卡再揭晓） */
  fortune: DailyFortune | null;
  /** 连续打卡天数（未打卡时表示「如果现在打卡会变成几天」） */
  streak: number;
  /** 已打卡时：本次获得的活跃度 */
  pointsAwarded: number;
  /** 当前可用活跃度 */
  activityPoints: number;
  /** 用户已购买的颜色档位 0-4（前端算名字色兜底用） */
  colorTier: number;
}

/** 昨天（YYYY-MM-DD） */
function yesterdayOf(date: string): string {
  const [y, m, d] = date.split("-").map((v) => Number(v));
  const t = Date.UTC(y, m - 1, d) - 24 * 60 * 60 * 1000;
  return new Date(t).toISOString().slice(0, 10);
}

/** 行 → 运势结构（用库里存的宜/忌，词库改动不影响历史） */
function rowToFortune(row: CheckinRow): DailyFortune {
  const drawn = drawFortune(row.userId, row.checkinDate);
  const level = findFortuneLevel(row.fortuneKey);
  return {
    ...drawn,
    // 以库里的档位与文案为准
    tier: row.fortuneTier,
    levelKey: row.fortuneKey,
    levelName: level?.name ?? drawn.levelName,
    group: level?.group ?? drawn.group,
    comment: level?.comment ?? drawn.comment,
    // 库里只存主词，点评按词库补回
    yi: [row.yi1, row.yi2].map((n) => findFortuneItem(n, YI_POOL)),
    ji: [row.ji1, row.ji2].map((n) => findFortuneItem(n, JI_POOL)),
  };
}

/** 读今天这条（没有则 null） */
async function findToday(db: D1Database, userId: string, today: string) {
  return db
    .prepare("SELECT * FROM user_checkin WHERE userId = ? AND checkinDate = ?")
    .bind(userId, today)
    .first<CheckinRow>();
}

/**
 * 查询今日打卡状态
 *
 * 未登录不调用本函数（路由层挡住）。
 */
export async function getCheckinState(
  db: D1Database,
  userId: string
): Promise<CheckinState> {
  const today = todayInChina();
  const row = await findToday(db, userId, today);
  const info = await getActivityInfo(db, userId);

  if (row) {
    return {
      checkedIn: true,
      fortune: rowToFortune(row),
      streak: row.streak,
      pointsAwarded: row.pointsAwarded,
      activityPoints: info.activityPoints,
      colorTier: info.colorTier,
    };
  }

  // 未打卡：不给签文（打卡后才揭晓），只预告连签天数
  const yRow = await db
    .prepare("SELECT streak FROM user_checkin WHERE userId = ? AND checkinDate = ?")
    .bind(userId, yesterdayOf(today))
    .first<{ streak: number }>();

  return {
    checkedIn: false,
    fortune: null,
    streak: (yRow?.streak ?? 0) + 1,
    pointsAwarded: 0,
    activityPoints: info.activityPoints,
    colorTier: info.colorTier,
  };
}

/** 打卡结果 */
export interface CheckinResult extends CheckinState {
  /** true 表示今天之前已经打过（本次没加分） */
  already: boolean;
  /** 本次实际获得的活跃度 */
  gained: number;
}

/**
 * 打卡
 *
 * 并发安全：靠 (userId, checkinDate) 唯一索引 + INSERT OR IGNORE，
 * 两个请求同时进来只有一个能插入成功，只有插入成功的那个加分。
 */
export async function performCheckin(
  db: D1Database,
  userId: string
): Promise<CheckinResult> {
  const today = todayInChina();
  const existing = await findToday(db, userId, today);

  if (existing) {
    const info = await getActivityInfo(db, userId);
    return {
      checkedIn: true,
      fortune: rowToFortune(existing),
      streak: existing.streak,
      pointsAwarded: existing.pointsAwarded,
      activityPoints: info.activityPoints,
      colorTier: info.colorTier,
      already: true,
      gained: 0,
    };
  }

  const yRow = await db
    .prepare("SELECT streak FROM user_checkin WHERE userId = ? AND checkinDate = ?")
    .bind(userId, yesterdayOf(today))
    .first<{ streak: number }>();
  const streak = (yRow?.streak ?? 0) + 1;

  const fortune = drawFortune(userId, today);
  const id = generateUUID();

  const result = await db
    .prepare(
      `INSERT OR IGNORE INTO user_checkin
         (id, userId, checkinDate, fortuneTier, fortuneKey, yi1, yi2, ji1, ji2,
          streak, pointsAwarded, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      userId,
      today,
      fortune.tier,
      fortune.levelKey,
      // 库里只存主词：yi/ji 现在是 { name, tip } 对象，直接 bind 会被 D1 拒绝
      fortune.yi[0].name,
      fortune.yi[1].name,
      fortune.ji[0].name,
      fortune.ji[1].name,
      streak,
      CHECKIN_POINTS,
      nowISO()
    )
    .run();

  const inserted = (result.meta.changes ?? 0) > 0;

  if (!inserted) {
    // 并发下被别的请求抢先插入：按已打卡返回，不重复加分
    return performCheckin(db, userId);
  }

  await addActivityPoints(db, userId, CHECKIN_POINTS);
  const info = await getActivityInfo(db, userId);

  return {
    checkedIn: true,
    fortune,
    streak,
    pointsAwarded: CHECKIN_POINTS,
    activityPoints: info.activityPoints,
    colorTier: info.colorTier,
    already: false,
    gained: CHECKIN_POINTS,
  };
}

// ============================================================
//  打卡排行榜
// ============================================================

/** 榜单口径：近 7 天 / 累计 / 当前连签 */
export type LeaderboardRange = "week" | "total" | "streak";

/** 榜单里的一行 */
export interface LeaderboardEntry {
  userId: string;
  username: string;
  /** 口径对应的数值：打卡天数 / 累计天数 / 连签天数 */
  value: number;
  /** 展示名颜色（管理员紫、普通用户按购买档位） */
  nameColor: string;
}

/** 榜单结果 */
export interface LeaderboardResult {
  range: LeaderboardRange;
  /** 统计起点（YYYY-MM-DD），累计榜为 null */
  since: string | null;
  entries: LeaderboardEntry[];
  /** 我的排名（未上榜为 null） */
  me: { rank: number; value: number } | null;
}

/** 日期往前推 n 天（YYYY-MM-DD，纯日期用 UTC 计算不会错） */
function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split("-").map((v) => Number(v));
  return new Date(Date.UTC(y, m - 1, d) + days * 86400000).toISOString().slice(0, 10);
}

/** 周榜口径：含今天在内的最近 7 天（滚动窗口，不是自然周） */
const WEEK_DAYS = 7;

/**
 * 拉打卡榜单
 *
 * 三个口径共用一套返回结构，只是聚合方式不同：
 *   week   近 7 天打卡天数
 *   total  历史累计打卡天数
 *   streak 当前连签（昨天也打过才算还连着，断了就下榜）
 *
 * @param userId 当前用户，用来算「我的排名」，游客可不传
 */
export async function getCheckinLeaderboard(
  db: D1Database,
  range: LeaderboardRange,
  limit = 50,
  userId?: string
): Promise<LeaderboardResult> {
  const today = todayInChina();
  const weekSince = shiftDate(today, -(WEEK_DAYS - 1));
  // 连签榜：昨天打过卡的人仍算「连着」，今天还没打卡不会掉榜
  const aliveSince = shiftDate(today, -1);
  const since = range === "week" ? weekSince : range === "streak" ? aliveSince : null;

  // --- 1. 取榜单主体 ---
  let rows: Array<{ userId: string; value: number }> = [];

  if (range === "week") {
    const res = await db
      .prepare(
        `SELECT userId, COUNT(*) AS value
         FROM user_checkin
         WHERE checkinDate >= ?
         GROUP BY userId
         ORDER BY value DESC, MAX(createdAt) ASC
         LIMIT ?`
      )
      .bind(weekSince, limit)
      .all<{ userId: string; value: number }>();
    rows = res.results;
  } else if (range === "total") {
    const res = await db
      .prepare(
        `SELECT userId, COUNT(*) AS value
         FROM user_checkin
         GROUP BY userId
         ORDER BY value DESC, MAX(createdAt) ASC
         LIMIT ?`
      )
      .bind(limit)
      .all<{ userId: string; value: number }>();
    rows = res.results;
  } else {
    // 每人取最新一条的 streak，再看这条是否还「活着」
    const res = await db
      .prepare(
        `SELECT c.userId AS userId, c.streak AS value
         FROM user_checkin c
         JOIN (SELECT userId, MAX(checkinDate) AS lastDate
               FROM user_checkin GROUP BY userId) m
           ON c.userId = m.userId AND c.checkinDate = m.lastDate
         WHERE c.checkinDate >= ?
         ORDER BY value DESC, c.checkinDate DESC
         LIMIT ?`
      )
      .bind(aliveSince, limit)
      .all<{ userId: string; value: number }>();
    rows = res.results;
  }

  // --- 2. 补用户名与颜色（一次批量查询，无 N+1） ---
  const palette = await loadNameColors(db).catch(() => null);
  const profiles = new Map<string, { username: string; nameColor: string }>();

  if (rows.length > 0) {
    const placeholders = rows.map(() => "?").join(", ");
    const res = await db
      .prepare(
        `SELECT userId, username, permissions, colorTier
         FROM user_profile
         WHERE userId IN (${placeholders}) AND isDeactivated = 0`
      )
      .bind(...rows.map((r) => r.userId))
      .all<{ userId: string; username: string; permissions: number; colorTier: number }>();

    for (const p of res.results) {
      profiles.set(p.userId, {
        username: p.username,
        nameColor: palette
          ? computeNameColor(BigInt(p.permissions ?? 0), palette, false, p.colorTier ?? 0)
          : "#64748B",
      });
    }
  }

  // 注销用户查不到资料 → 直接不上榜
  const entries: LeaderboardEntry[] = [];
  for (const row of rows) {
    const profile = profiles.get(row.userId);
    if (!profile) continue;
    entries.push({
      userId: row.userId,
      username: profile.username,
      value: Number(row.value) || 0,
      nameColor: profile.nameColor,
    });
  }

  // --- 3. 我的排名（不在前 limit 名里也要算得出来） ---
  let me: { rank: number; value: number } | null = null;

  if (userId) {
    if (range === "week") {
      const mine = await db
        .prepare("SELECT COUNT(*) AS v FROM user_checkin WHERE userId = ? AND checkinDate >= ?")
        .bind(userId, weekSince)
        .first<{ v: number }>();
      const value = Number(mine?.v ?? 0);
      if (value > 0) {
        const rank = await db
          .prepare(
            `SELECT COUNT(*) AS c FROM (
               SELECT userId, COUNT(*) AS v FROM user_checkin
               WHERE checkinDate >= ? GROUP BY userId
             ) WHERE v > ?`
          )
          .bind(weekSince, value)
          .first<{ c: number }>();
        me = { rank: Number(rank?.c ?? 0) + 1, value };
      }
    } else if (range === "total") {
      const mine = await db
        .prepare("SELECT COUNT(*) AS v FROM user_checkin WHERE userId = ?")
        .bind(userId)
        .first<{ v: number }>();
      const value = Number(mine?.v ?? 0);
      if (value > 0) {
        const rank = await db
          .prepare(
            `SELECT COUNT(*) AS c FROM (
               SELECT userId, COUNT(*) AS v FROM user_checkin GROUP BY userId
             ) WHERE v > ?`
          )
          .bind(value)
          .first<{ c: number }>();
        me = { rank: Number(rank?.c ?? 0) + 1, value };
      }
    } else {
      const mine = await db
        .prepare(
          `SELECT streak AS v FROM user_checkin
           WHERE userId = ? AND checkinDate >= ?
           ORDER BY checkinDate DESC LIMIT 1`
        )
        .bind(userId, aliveSince)
        .first<{ v: number }>();
      const value = Number(mine?.v ?? 0);
      if (value > 0) {
        const rank = await db
          .prepare(
            `SELECT COUNT(*) AS c FROM (
               SELECT c.userId AS userId, c.streak AS v
               FROM user_checkin c
               JOIN (SELECT userId, MAX(checkinDate) AS lastDate
                     FROM user_checkin GROUP BY userId) m
                 ON c.userId = m.userId AND c.checkinDate = m.lastDate
               WHERE c.checkinDate >= ?
             ) WHERE v > ?`
          )
          .bind(aliveSince, value)
          .first<{ c: number }>();
        me = { rank: Number(rank?.c ?? 0) + 1, value };
      }
    }
  }

  return { range, since, entries, me };
}

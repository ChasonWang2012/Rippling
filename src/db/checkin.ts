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

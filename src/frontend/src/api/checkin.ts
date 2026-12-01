/**
 * 每日打卡 API（/api/checkin）
 *
 * 签文由服务端按 (用户, 日期) 生成，刷新不会变；打卡每天一次，+2 活跃度。
 */

import { apiGet, apiPost } from "./client";

/** 运势分组：凶 / 中平 / 吉 */
export type FortuneGroup = "bad" | "neutral" | "good";

/** 一条宜 / 忌（主词 + 点评） */
export interface FortuneItem {
  name: string;
  tip: string;
}

/** 今日运势 */
export interface DailyFortune {
  date: string;
  tier: number;
  levelKey: string;
  levelName: string;
  group: FortuneGroup;
  color: string;
  comment: string;
  /** 两条宜 */
  yi: FortuneItem[];
  /** 两忌 */
  ji: FortuneItem[];
}

/** 打卡状态 */
export interface CheckinState {
  checkedIn: boolean;
  /** 今日运势：打卡后才有，未打卡为 null */
  fortune: DailyFortune | null;
  /** 连续打卡天数（未打卡时为「打卡后将是几天」） */
  streak: number;
  pointsAwarded: number;
  activityPoints: number;
  /** 已购买的颜色档位 0-4 */
  colorTier: number;
  /** 每日打卡奖励分值 */
  reward: number;
  /** 当前用户展示名颜色（管理员紫，普通用户按档位） */
  nameColor: string;
}

/** 打卡结果（多一个 already / gained） */
export interface CheckinResult extends CheckinState {
  already: boolean;
  gained: number;
}

/** 榜单口径：近 7 天 / 累计 / 当前连签 */
export type LeaderboardRange = "week" | "total" | "streak";

/** 榜单里的一行 */
export interface LeaderboardEntry {
  userId: string;
  username: string;
  /** 打卡天数 / 累计天数 / 连签天数（按口径） */
  value: number;
  nameColor: string;
}

/** 榜单结果 */
export interface LeaderboardResult {
  range: LeaderboardRange;
  since: string | null;
  entries: LeaderboardEntry[];
  me: { rank: number; value: number } | null;
}

/** 打卡排行榜 */
export function getCheckinLeaderboard(range: LeaderboardRange): Promise<LeaderboardResult> {
  return apiGet<LeaderboardResult>("/api/checkin/leaderboard", { params: { range } });
}
/** 今日运势与打卡状态 */
export function getCheckin(): Promise<CheckinState> {
  return apiGet<CheckinState>("/api/checkin", { silentError: true });
}

/** 打卡 */
export function doCheckin(): Promise<CheckinResult> {
  return apiPost<CheckinResult>("/api/checkin");
}

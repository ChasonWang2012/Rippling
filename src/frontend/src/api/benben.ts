/**
 * 犇犇 API（/api/benben）
 *
 * 两条信息流口径：
 *   all       全网犇犇（游客也能看）
 *   following 我关注的（含我自己发的），需要登录
 */

import { apiGet, apiPost } from "./client";
import type { BenbenItem, BenbenScope } from "../types";

/** 信息流返回 */
export interface BenbenFeedResult {
  items: BenbenItem[];
  /** 还有没有下一页 */
  hasMore: boolean;
  /** 我关注了多少人（关注流空状态区分文案用） */
  followingCount: number;
}

/** 拉信息流 */
export function getBenbenFeed(params: {
  scope: BenbenScope;
  limit?: number;
  offset?: number;
}): Promise<BenbenFeedResult> {
  return apiGet<BenbenFeedResult>("/api/benben", {
    params: {
      scope: params.scope,
      limit: params.limit ?? 20,
      offset: params.offset ?? 0,
    },
  });
}

/** 发布参数 */
export interface CreateBenbenInput {
  content: string;
  /** 最多 3 张图（图床返回的地址） */
  images?: string[];
  captchaToken?: string;
  captchaAnswer?: string;
}

/** 发一条犇犇（返回新帖 ID，可跳 /post/:id） */
export function createBenben(input: CreateBenbenInput): Promise<{ id: string }> {
  return apiPost<{ id: string }>("/api/benben", input);
}

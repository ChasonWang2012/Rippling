/**
 * 收藏夹 API（/api/favorite）
 *
 * 收藏为切换语义（已收藏则取消）。
 * 列表返回的 items 与推荐流同构，前端直接复用 FeedItem 渲染。
 */

import { apiGet, apiPost } from "./client";
import type { RecommendItem } from "../types";

/** 支持收藏的目标类型（当前只有帖子） */
export type FavoriteTargetType = "post";

/** 我的收藏（帖子卡片数据，按收藏时间倒序） */
export function getFavorites(): Promise<{ items: RecommendItem[] }> {
  return apiGet<{ items: RecommendItem[] }>("/api/favorite");
}

/** 收藏 / 取消收藏，返回操作后的状态 */
export function toggleFavorite(
  targetType: FavoriteTargetType,
  targetId: string
): Promise<{ favorited: boolean }> {
  return apiPost<{ favorited: boolean }>("/api/favorite/toggle", {
    targetType,
    targetId,
  });
}

/** 查询某条内容是否已收藏 */
export function checkFavorited(
  targetType: FavoriteTargetType,
  targetId: string
): Promise<{ favorited: boolean }> {
  return apiGet<{ favorited: boolean }>("/api/favorite/check", {
    params: { targetType, targetId },
  });
}

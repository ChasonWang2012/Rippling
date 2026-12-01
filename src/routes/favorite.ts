/**
 * 收藏夹 API 路由
 *
 * 路由表（挂载前缀 /api/favorite）：
 *   GET  /              我的收藏（帖子卡片数据，复用 FeedItem 渲染）
 *   POST /toggle        收藏 / 取消收藏（同一接口切换）
 *   GET  /check         查询某条内容是否已收藏（详情页初始化用）
 *
 * 只支持收藏帖子：收藏列表要直接喂给推荐流那套卡片组件，
 * 帖子是唯一能完整还原标题 / 摘要 / 作者 / 计数的类型。
 */

import { Hono } from "hono";
import type { CloudflareEnv } from "../auth";
import type { AppContextVars } from "../middleware/auth";
import {
  toggleFavorite,
  isFavorited,
  listFavoritePosts,
  FAVORITE_TARGET_TYPES,
} from "../db";
import { checkRateLimit } from "../utils/rate-limit";
import { UNAUTHORIZED, VALIDATION_ERROR, NOT_FOUND, RATE_LIMITED, INTERNAL_ERROR } from "../utils/errors";

type E = { Bindings: CloudflareEnv; Variables: AppContextVars };

const favoriteRoutes = new Hono<E>();

/** 判断目标类型是否支持收藏 */
function isSupportedType(type: string): boolean {
  return (FAVORITE_TARGET_TYPES as readonly string[]).includes(type);
}

// ------------------------------------------------------------
//  GET / — 我的收藏
// ------------------------------------------------------------

favoriteRoutes.get("/", async (c) => {
  const user = c.get("user");
  if (!user) {
    return c.json(
      { success: false, error: { code: UNAUTHORIZED.code, message: UNAUTHORIZED.message } },
      UNAUTHORIZED.statusCode as any
    );
  }

  try {
    const items = await listFavoritePosts(c.env.DB, user.id, user);
    return c.json({ success: true, data: { items } });
  } catch (err) {
    console.error("[favorite] 列表查询失败:", err);
    return c.json(
      { success: false, error: { code: INTERNAL_ERROR.code, message: "收藏列表加载失败，稍后再试" } },
      INTERNAL_ERROR.statusCode as any
    );
  }
});

// ------------------------------------------------------------
//  POST /toggle — 收藏 / 取消收藏
// ------------------------------------------------------------

favoriteRoutes.post("/toggle", async (c) => {
  const user = c.get("user");
  if (!user) {
    return c.json(
      { success: false, error: { code: UNAUTHORIZED.code, message: UNAUTHORIZED.message } },
      UNAUTHORIZED.statusCode as any
    );
  }

  // 防刷：每分钟 60 次（正常点星星远低于这个数）
  const rate = checkRateLimit(user.id, "favorite", 60, 60);
  if (rate.limited) {
    return c.json(
      { success: false, error: { code: RATE_LIMITED.code, message: RATE_LIMITED.message } },
      RATE_LIMITED.statusCode as any
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: "请求体格式错误" } },
      VALIDATION_ERROR.statusCode as any
    );
  }

  const targetType = String(body.targetType ?? "");
  const targetId = String(body.targetId ?? "");

  if (!isSupportedType(targetType)) {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: "该类型不支持收藏" } },
      VALIDATION_ERROR.statusCode as any
    );
  }
  if (!targetId) {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: "缺少 targetId" } },
      VALIDATION_ERROR.statusCode as any
    );
  }

  try {
    // 收藏前确认目标还在（已删除的帖子不让收藏，否则收藏夹里是个空壳）
    const exists = await c.env.DB.prepare(
      "SELECT id FROM post WHERE id = ? AND isDeleted = 0"
    )
      .bind(targetId)
      .first<{ id: string }>();

    if (!exists) {
      return c.json(
        { success: false, error: { code: NOT_FOUND.code, message: "内容不存在或已删除" } },
        NOT_FOUND.statusCode as any
      );
    }

    const result = await toggleFavorite(c.env.DB, targetType, targetId, user.id);
    return c.json({ success: true, data: result });
  } catch (err) {
    console.error("[favorite] 切换失败:", err);
    return c.json(
      { success: false, error: { code: INTERNAL_ERROR.code, message: "操作失败，稍后再试" } },
      INTERNAL_ERROR.statusCode as any
    );
  }
});

// ------------------------------------------------------------
//  GET /check — 是否已收藏
// ------------------------------------------------------------

favoriteRoutes.get("/check", async (c) => {
  const user = c.get("user");
  if (!user) {
    return c.json(
      { success: false, error: { code: UNAUTHORIZED.code, message: UNAUTHORIZED.message } },
      UNAUTHORIZED.statusCode as any
    );
  }

  const targetType = c.req.query("targetType") ?? "";
  const targetId = c.req.query("targetId") ?? "";

  if (!isSupportedType(targetType) || !targetId) {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: "参数不合法" } },
      VALIDATION_ERROR.statusCode as any
    );
  }

  try {
    const favorited = await isFavorited(c.env.DB, targetType, targetId, user.id);
    return c.json({ success: true, data: { favorited } });
  } catch (err) {
    console.error("[favorite] 查询失败:", err);
    return c.json(
      { success: false, error: { code: INTERNAL_ERROR.code, message: "查询失败，稍后再试" } },
      INTERNAL_ERROR.statusCode as any
    );
  }
});

export default favoriteRoutes;

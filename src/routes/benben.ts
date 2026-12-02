/**
 * 犇犇 API（/api/benben）
 *
 * 路由表：
 *   GET  /   信息流（scope=all 全网 / scope=following 我关注的）
 *   POST /   发一条犇犇（正文 + 最多 3 张图）
 *
 * 内容本体仍写 post 表（title 为 NULL，blockId 为 NULL），
 * 明细写 post_meta，评论 / 点赞 / 收藏 / 举报照旧走帖子那一套。
 */

import { Hono } from "hono";
import type { CloudflareEnv } from "../auth";
import type { AppContextVars } from "../middleware/auth";
import { requirePermission } from "../middleware/permission";
import type { CurrentUser } from "../utils/permission";
import {
  createPost,
  enrichPosts,
  notifyMentions,
  addActivityPoints,
  ACTIVITY_POINTS,
} from "../db";
import {
  markBenben,
  composeBenbenContent,
  listBenben,
  countFollowing,
  type BenbenScope,
} from "../db";
import { PERM_CREATE_POST } from "../shared/permissions";
import { checkRateLimit } from "../utils/rate-limit";
import { checkImageCaptcha, CAPTCHA_INVALID } from "../utils/captcha-guard";
import { UNAUTHORIZED, VALIDATION_ERROR, RATE_LIMITED } from "../utils/errors";

// ============================================================
//  常量
// ============================================================

/** 路由泛型 */
type E = { Bindings: CloudflareEnv; Variables: AppContextVars };

/** 字数 / 图片上限 */
const LIMITS = {
  CONTENT: 300,
  IMAGES: 3,
  IMAGE_URL: 300,
} as const;

/** 合法口径 */
const SCOPES: readonly BenbenScope[] = ["all", "following"];

// ============================================================
//  辅助
// ============================================================

/** 统一错误响应 */
function fail(c: any, err: { statusCode: number; code: string; message: string }, message?: string) {
  return c.json(
    { success: false, error: { code: err.code, message: message ?? err.message } },
    err.statusCode as any
  );
}

/** 取用户展示名（@ 提醒文案用） */
async function resolveUsername(db: D1Database, userId: string): Promise<string> {
  const row = await db
    .prepare("SELECT username FROM user_profile WHERE userId = ?")
    .bind(userId)
    .first<{ username: string }>();
  return row?.username ?? "用户";
}

/**
 * 图片地址校验
 *
 * 只接受图床代理 /api/image?... 或 http(s) 绝对地址（和分类信息同一套规则）。
 * 返回 null 表示这一项不合法。
 */
function cleanImageUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  if (!url || url.length > LIMITS.IMAGE_URL) return null;
  if (url.startsWith("/api/image?") || /^https?:\/\//.test(url)) return url;
  return null;
}

// ============================================================
//  路由实例
// ============================================================

const benbenRoutes = new Hono<E>();

// ------------------------------------------------------------
//  GET /  — 信息流
// ------------------------------------------------------------

benbenRoutes.get("/", async (c) => {
  const scope = (c.req.query("scope") ?? "all") as BenbenScope;
  if (!SCOPES.includes(scope)) {
    return fail(c, VALIDATION_ERROR, "scope 须为 all / following");
  }

  const user = c.get("user") as CurrentUser | null;

  // 关注流没有登录态就没有"关注"可言，直接挡回去让前端引导登录
  if (scope === "following" && !user) {
    return fail(c, UNAUTHORIZED);
  }

  const rawLimit = Number(c.req.query("limit"));
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 30) : 20;
  const rawOffset = Number(c.req.query("offset"));
  const offset = Number.isFinite(rawOffset) ? Math.max(rawOffset, 0) : 0;

  const rows = await listBenben(c.env.DB, {
    scope,
    userId: user?.id ?? null,
    limit,
    offset,
  });

  const enriched = await enrichPosts(c.env.DB, rows, user);

  // enrichPosts 保持入参顺序，可以按下标把 images 贴回去
  const items = enriched.map((post, index) => ({
    ...post,
    images: rows[index].images,
  }));

  const followingCount = user ? await countFollowing(c.env.DB, user.id) : 0;

  return c.json({
    success: true,
    data: {
      items,
      hasMore: rows.length >= limit,
      followingCount,
    },
  });
});

// ------------------------------------------------------------
//  POST /  — 发一条犇犇
// ------------------------------------------------------------

benbenRoutes.post("/", requirePermission(PERM_CREATE_POST), async (c) => {
  const user = c.get("user")!;

  // 犇犇比发帖轻，频率放宽到每小时 20 条
  const rate = checkRateLimit(user.id, "create_benben", 3600, 20);
  if (rate.limited) return fail(c, RATE_LIMITED);

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return fail(c, VALIDATION_ERROR, "请求体格式错误");
  }

  // 图形验证码：和发帖同一道闸
  if (!(await checkImageCaptcha(c.env, body))) {
    return fail(c, CAPTCHA_INVALID);
  }

  const content = typeof body.content === "string" ? body.content.trim() : "";
  if (content.length > LIMITS.CONTENT) {
    return fail(c, VALIDATION_ERROR, `最多 ${LIMITS.CONTENT} 字`);
  }

  // 图片：允许不传；传了就是数组，超过 3 张直接判错
  const rawImages = body.images;
  let images: string[] = [];
  if (rawImages !== undefined && rawImages !== null) {
    if (!Array.isArray(rawImages)) {
      return fail(c, VALIDATION_ERROR, "images 须为数组");
    }
    if (rawImages.length > LIMITS.IMAGES) {
      return fail(c, VALIDATION_ERROR, `最多 ${LIMITS.IMAGES} 张图`);
    }
    const cleaned: string[] = [];
    for (const raw of rawImages) {
      const url = cleanImageUrl(raw);
      if (!url) return fail(c, VALIDATION_ERROR, "图片地址不合法");
      cleaned.push(url);
    }
    images = cleaned;
  }

  // 纯图不写字也算一条动态（前端也是这么放的），两边别打架
  if (!content && images.length === 0) {
    return fail(c, VALIDATION_ERROR, "说点什么，或者放张图");
  }

  // 犇犇没有标题，blockId 也为空 —— 所以不会出现在任何板块里。
  // 图片拼进正文（Markdown），详情页的渲染器与灯箱直接就能显示，不用另开一条渲染路径。
  const postId = await createPost(
    c.env.DB,
    { authorId: user.id, title: null, content: composeBenbenContent(content, images), blockId: null },
    user
  );
  if (!postId) return fail(c, VALIDATION_ERROR, "发布失败");

  await markBenben(c.env.DB, postId);

  // @ 提醒：正文里 @ 到人就发通知
  await notifyMentions(c.env.DB, {
    content,
    fromUserId: user.id,
    fromName: await resolveUsername(c.env.DB, user.id),
    targetType: "post",
    targetId: postId,
    targetLabel: "动态",
  });

  // 活跃度：与发帖同分
  await addActivityPoints(c.env.DB, user.id, ACTIVITY_POINTS.createPost);

  return c.json({ success: true, data: { id: postId } });
});

export default benbenRoutes;

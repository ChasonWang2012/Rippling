/**
 * 分类信息 API 路由（B1 失物招领 / B2 二手市场）
 *
 * 路由表（挂载前缀 /api/classified）：
 *   GET  /        列表（kind 必填，sub / state 可选筛选）
 *   POST /        发布（kind + 结构化明细）
 *   POST /state   切换状态（进行中 ↔ 已解决 / 在售 ↔ 已售）
 *
 * 内容本体仍然写 post 表，所以详情页直接复用 /post/:id：
 * 评论、点赞、收藏、举报、@ 提醒这些能力一条都不用重写。
 *
 * 约束：
 *   - 列表只回公开未归档的顶级帖
 *   - 发布需 create_post 权限 + 图形验证码（与普通发帖一致）
 *   - 状态只能由作者或 manage_block 改
 */

import { Hono } from "hono";
import type { CloudflareEnv } from "../auth";
import type { AppContextVars } from "../middleware/auth";
import { requirePermission } from "../middleware/permission";
import type { CurrentUser } from "../utils/permission";
import { can } from "../utils/permission";
import {
  createPost,
  setPostMeta,
  getPostMeta,
  updatePostMetaState,
  listClassified,
  countClassified,
  getClassifiedAuthor,
  enrichPosts,
  notifyMentions,
  addActivityPoints,
  ACTIVITY_POINTS,
  CLASSIFIED_STATES,
  CLASSIFIED_DEFAULT_STATE,
  MARKET_CONDITIONS,
} from "../db";
import type {
  ClassifiedKind,
  LostFoundData,
  MarketData,
  MarketCondition,
} from "../db";
import { PERM_CREATE_POST, PERM_MANAGE_BLOCK } from "../shared/permissions";
import { checkRateLimit } from "../utils/rate-limit";
import { checkImageCaptcha, CAPTCHA_INVALID } from "../utils/captcha-guard";
import {
  UNAUTHORIZED,
  NOT_FOUND,
  VALIDATION_ERROR,
  RATE_LIMITED,
} from "../utils/errors";

// ============================================================
//  常量
// ============================================================

/** 路由泛型 */
type E = { Bindings: CloudflareEnv; Variables: AppContextVars };

/** 合法类型 */
const KINDS: readonly ClassifiedKind[] = ["lost_found", "market"];

/** 字数与数值上限 */
const LIMITS = {
  TITLE: 60,
  CONTENT: 500,
  PLACE: 40,
  CONTACT: 40,
  PRICE: 999999,
  COVER: 300,
} as const;

/** 失物招领子类型 */
const LOST_FOUND_SUBS = ["lost", "found"] as const;

/** 日期格式 YYYY-MM-DD */
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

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

/** 按字符串裁剪，超长直接判错（不静默截断，用户才知道改） */
function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return null;
  return trimmed;
}

/** 可选文本（空串归一为 null） */
function optionalText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // 超长同样判错，交给调用方统一返回
  return trimmed.length > max ? "__TOO_LONG__" : trimmed;
}

/** 封面图：只接受同域 /api/image 或 http(s) 地址 */
function cleanCover(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  if (!url) return null;
  if (url.length > LIMITS.COVER) return "__TOO_LONG__";
  if (url.startsWith("/api/image?") || /^https?:\/\//.test(url)) return url;
  return "__INVALID__";
}

// ============================================================
//  路由实例
// ============================================================

const classifiedRoutes = new Hono<E>();

// ------------------------------------------------------------
//  GET /  — 列表
// ------------------------------------------------------------

classifiedRoutes.get("/", async (c) => {
  const kind = (c.req.query("kind") ?? "") as ClassifiedKind;
  if (!KINDS.includes(kind)) {
    return fail(c, VALIDATION_ERROR, "kind 须为 lost_found / market");
  }

  const sub = c.req.query("sub") || null;
  if (sub && (kind !== "lost_found" || !LOST_FOUND_SUBS.includes(sub as any))) {
    return fail(c, VALIDATION_ERROR, "sub 须为 lost / found");
  }

  const state = c.req.query("state") || null;
  if (state && !CLASSIFIED_STATES[kind].includes(state)) {
    return fail(c, VALIDATION_ERROR, `state 须为 ${CLASSIFIED_STATES[kind].join(" / ")}`);
  }

  const rawLimit = Number(c.req.query("limit"));
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 50) : 20;
  const rawOffset = Number(c.req.query("offset"));
  const offset = Number.isFinite(rawOffset) ? Math.max(rawOffset, 0) : 0;

  const [rows, total] = await Promise.all([
    listClassified(c.env.DB, { kind, sub, state, limit, offset }),
    countClassified(c.env.DB, { kind, sub, state }),
  ]);

  const enriched = await enrichPosts(
    c.env.DB,
    rows.map((r) => r.post),
    c.get("user") as CurrentUser | null
  );

  // enrichPosts 保持顺序与入参一致，可以按下标对齐元数据
  const items = enriched.map((post, index) => ({
    ...post,
    classified: rows[index].meta,
  }));

  return c.json({ success: true, data: { items, total } });
});

// ------------------------------------------------------------
//  POST /  — 发布
// ------------------------------------------------------------

classifiedRoutes.post("/", requirePermission(PERM_CREATE_POST), async (c) => {
  const user = c.get("user")!;

  // 频率限制：每小时 10 条（比普通发帖松一点，二手转让常要连发）
  const rate = checkRateLimit(user.id, "create_classified", 3600, 10);
  if (rate.limited) return fail(c, RATE_LIMITED);

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return fail(c, VALIDATION_ERROR, "请求体格式错误");
  }

  // 图形验证码：和普通发帖同一道闸
  if (!(await checkImageCaptcha(c.env, body))) {
    return fail(c, CAPTCHA_INVALID);
  }

  const kind = (body.kind as ClassifiedKind) ?? ("" as ClassifiedKind);
  if (!KINDS.includes(kind)) {
    return fail(c, VALIDATION_ERROR, "kind 须为 lost_found / market");
  }

  const title = cleanText(body.title, LIMITS.TITLE);
  if (!title) {
    return fail(c, VALIDATION_ERROR, `标题不能为空且最多 ${LIMITS.TITLE} 字`);
  }

  const rawContent = typeof body.content === "string" ? body.content.trim() : "";
  if (rawContent.length > LIMITS.CONTENT) {
    return fail(c, VALIDATION_ERROR, `描述最多 ${LIMITS.CONTENT} 字`);
  }
  // 允许不写描述，但正文列不能为空（详情页靠它渲染）
  const content = rawContent || title;

  const contact = optionalText(body.contact, LIMITS.CONTACT);
  if (contact === "__TOO_LONG__") {
    return fail(c, VALIDATION_ERROR, `联系方式最多 ${LIMITS.CONTACT} 字`);
  }

  const cover = cleanCover(body.cover);
  if (cover === "__TOO_LONG__") {
    return fail(c, VALIDATION_ERROR, "封面图地址过长");
  }
  if (cover === "__INVALID__") {
    return fail(c, VALIDATION_ERROR, "封面图地址不合法");
  }

  let sub: string | null = null;
  let data: LostFoundData | MarketData;

  if (kind === "lost_found") {
    const mode = (body.sub as string) ?? "";
    if (!LOST_FOUND_SUBS.includes(mode as any)) {
      return fail(c, VALIDATION_ERROR, "发布失物招领需选择寻物 / 招领");
    }
    sub = mode;

    const place = cleanText(body.place, LIMITS.PLACE);
    if (!place) {
      return fail(c, VALIDATION_ERROR, `请填写地点（最多 ${LIMITS.PLACE} 字）`);
    }

    const happenedAtRaw = typeof body.happenedAt === "string" ? body.happenedAt.trim() : "";
    if (happenedAtRaw && !DATE_REGEX.test(happenedAtRaw)) {
      return fail(c, VALIDATION_ERROR, "日期格式须为 YYYY-MM-DD");
    }

    data = {
      place,
      happenedAt: happenedAtRaw || null,
      contact,
      cover,
    } satisfies LostFoundData;
  } else {
    const price = Number(body.price);
    if (!Number.isFinite(price) || price < 0 || price > LIMITS.PRICE) {
      return fail(c, VALIDATION_ERROR, `价格须为 0 ~ ${LIMITS.PRICE} 之间的数字`);
    }

    const condition = (body.condition as MarketCondition) ?? "good";
    if (!MARKET_CONDITIONS.includes(condition)) {
      return fail(c, VALIDATION_ERROR, "成色须为 new / like_new / good / fair");
    }

    data = {
      price: Math.round(price),
      condition,
      contact,
      cover,
    } satisfies MarketData;
  }

  const postId = await createPost(
    c.env.DB,
    { authorId: user.id, title, content, blockId: null },
    user as CurrentUser
  );
  if (!postId) return fail(c, NOT_FOUND);

  await setPostMeta(c.env.DB, postId, {
    kind,
    sub,
    state: CLASSIFIED_DEFAULT_STATE[kind],
    data,
  });

  // @ 提醒：描述里 @ 到人就发通知（和普通发帖保持一致）
  await notifyMentions(c.env.DB, {
    content,
    fromUserId: user.id,
    fromName: await resolveUsername(c.env.DB, user.id),
    targetType: "post",
    targetId: postId,
    targetLabel: "帖子",
  });

  // 活跃度：与发帖同分
  await addActivityPoints(c.env.DB, user.id, ACTIVITY_POINTS.createPost);

  return c.json({ success: true, data: { id: postId } });
});

// ------------------------------------------------------------
//  POST /state  — 切换状态（已找回 / 已售出）
// ------------------------------------------------------------

classifiedRoutes.post("/state", async (c) => {
  const user = c.get("user");
  if (!user) return fail(c, UNAUTHORIZED);

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return fail(c, VALIDATION_ERROR, "请求体格式错误");
  }

  const postId = typeof body.postId === "string" ? body.postId.trim() : "";
  const state = typeof body.state === "string" ? body.state.trim() : "";
  if (!postId || !state) {
    return fail(c, VALIDATION_ERROR, "缺少 postId 或 state");
  }

  const meta = await getPostMeta(c.env.DB, postId);
  if (!meta) return fail(c, NOT_FOUND);

  if (!CLASSIFIED_STATES[meta.kind].includes(state)) {
    return fail(c, VALIDATION_ERROR, `state 须为 ${CLASSIFIED_STATES[meta.kind].join(" / ")}`);
  }

  // 作者本人或全站板块管理员可改
  const authorId = await getClassifiedAuthor(c.env.DB, postId);
  if (!authorId) return fail(c, NOT_FOUND);
  if (authorId !== user.id && !can(user as CurrentUser, PERM_MANAGE_BLOCK)) {
    return fail(c, NOT_FOUND);
  }

  const ok = await updatePostMetaState(c.env.DB, postId, state);
  if (!ok) return fail(c, NOT_FOUND);

  return c.json({ success: true, data: { postId, state } });
});

export default classifiedRoutes;

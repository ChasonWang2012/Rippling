/**
 * 帖子 / 评论 API 路由
 *
 * 路由表（挂载前缀 /api/post）：
 *   GET    /          获取单个帖子
 *   POST   /          创建帖子
 *   PUT    /          编辑帖子内容
 *   DELETE /          软删除帖子
 *   GET    /comments  获取子评论列表
 *   POST   /comment   创建评论
 *   POST   /pin       置顶 / 取消置顶
 *
 * 所有写操作需认证 + 权限检查 + 频率限制（临时内存方案）。
 * DAL 返回 null / false → 统一 404（不暴露隐藏 ID）。
 */

import { Hono } from "hono";
import type { CloudflareEnv } from "../auth";
import type { AppContextVars } from "../middleware/auth";
import { requirePermission } from "../middleware/permission";
import {
  getPostById,
  listPostsByParent,
  createPost,
  createPostWithVisibility,
  updatePostContent,
  softDeletePost,
  pinPost,
  createNotification,
  notifyMentions,
  enrichPost,
  enrichPosts,
  getPostMeta,
  getPostKind,
  BENBEN_KIND,
  addActivityPoints,
  ACTIVITY_POINTS,
} from "../db";
import type { ArchiveEnv } from "../utils/archive";
import type { CurrentUser } from "../utils/permission";
import { checkRateLimit } from "../utils/rate-limit";
import { checkImageCaptcha, CAPTCHA_INVALID } from "../utils/captcha-guard";
/**
 * 取用户展示名（通知 / @ 提醒文案用）
 *
 * 查不到时退回「用户」，不因为资料缺失挡住发帖。
 */
async function resolveUsername(db: D1Database, userId: string): Promise<string> {
  const row = await db
    .prepare("SELECT username FROM user_profile WHERE userId = ?")
    .bind(userId)
    .first<{ username: string }>();
  return row?.username ?? "用户";
}
import {
  PERM_CREATE_POST,
  PERM_COMMENT,
} from "../shared/permissions";
import {
  NOT_FOUND,
  VALIDATION_ERROR,
  RATE_LIMITED,
} from "../utils/errors";

// ============================================================
//  类型定义
// ============================================================

/** 帖子路由的 Hono 泛型 */
type E = { Bindings: CloudflareEnv; Variables: AppContextVars };

/** 字数上限 */
const LIMITS = {
  TITLE: 100,
  CONTENT: 1000,
  COMMENT: 300,
} as const;

// ============================================================
//  路由实例
// ============================================================

const postRoutes = new Hono<E>();

// ------------------------------------------------------------
//  GET /  — 获取单个帖子（支持归档回退）
// ------------------------------------------------------------

postRoutes.get("/", async (c) => {
  const id = c.req.query("id");
  if (!id) {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: "缺少 id 参数" } },
      VALIDATION_ERROR.statusCode as any
    );
  }

  const user = c.get("user");
  const archiveEnv: ArchiveEnv = {
    ENCRYPTION_KEY: c.env.ENCRYPTION_KEY ?? "",
    SITE_URL: new URL(c.req.url).origin,
  };

  const post = await getPostById(c.env.DB, id, user, archiveEnv);
  if (!post) {
    return c.json(
      { success: false, error: { code: NOT_FOUND.code, message: NOT_FOUND.message } },
      NOT_FOUND.statusCode as any
    );
  }

  // 附加展示信息：作者 / 点赞数 / 评论数 / 是否已赞
  const enriched = await enrichPost(c.env.DB, post, user as CurrentUser | null);

  // 分类信息（失物招领 / 二手市场）额外带结构化明细，普通帖子为 null；
  // 详情页据此在正文上方渲染价格、地点、状态等信息卡片。
  const classified = await getPostMeta(c.env.DB, post.id);

  // post_meta 的原始 kind：犇犇没有详情页，前端据此直接回信息流，
  // 不然用户点通知进来会看到一个能盖楼的「帖子」
  const postKind = await getPostKind(c.env.DB, post.id);

  return c.json({ success: true, data: { ...enriched, classified, postKind } });
});

// ------------------------------------------------------------
//  POST /  — 创建帖子
// ------------------------------------------------------------

postRoutes.post("/", requirePermission(PERM_CREATE_POST), async (c) => {
  const user = c.get("user")!;

  // 频率限制：每小时 5 帖
  const rate = checkRateLimit(user.id, "create_post", 3600, 5);
  if (rate.limited) {
    return c.json(
      { success: false, error: { code: RATE_LIMITED.code, message: RATE_LIMITED.message } },
      RATE_LIMITED.statusCode as any
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await c.req.json() as Record<string, unknown>;
  } catch {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: "请求体格式错误" } },
      VALIDATION_ERROR.statusCode as any
    );
  }

  // 图形验证码：挡住脚本批量发帖
  if (!(await checkImageCaptcha(c.env, body))) {
    return c.json(
      { success: false, error: { code: CAPTCHA_INVALID.code, message: CAPTCHA_INVALID.message } },
      CAPTCHA_INVALID.statusCode as any
    );
  }

  const content = (body.content as string) ?? "";
  const title = (body.title as string) ?? null;

  // 字数校验
  if (!content) {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: "内容不能为空" } },
      VALIDATION_ERROR.statusCode as any
    );
  }
  if (title && title.length > LIMITS.TITLE) {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: `标题最多 ${LIMITS.TITLE} 字` } },
      VALIDATION_ERROR.statusCode as any
    );
  }
  if (content.length > LIMITS.CONTENT) {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: `内容最多 ${LIMITS.CONTENT} 字` } },
      VALIDATION_ERROR.statusCode as any
    );
  }

  const cu = user as CurrentUser;
  const data = {
    authorId: user.id,
    title,
    content,
    visibility: (body.visibility as string) ?? undefined,
    blockId: (body.blockId as string) ?? undefined,
    // 匿名：DAL 早就支持，但这里一直没传 → 客户端传了 authorVisible:false
    // 会被静默忽略，帖子照样实名。只有显式传 false 才匿名。
    authorVisible: typeof body.authorVisible === "boolean" ? body.authorVisible : undefined,
  };

  let id: string | null;

  if (data.visibility === "selected" && Array.isArray(body.visibleUserIds)) {
    id = await createPostWithVisibility(
      c.env.DB,
      { ...data, visibleUserIds: body.visibleUserIds as string[] },
      cu
    );
  } else {
    id = await createPost(c.env.DB, data, cu);
  }

  // 板块发帖检查失败（无权限/板块锁定/不存在）→ 404
  if (!id) {
    return c.json(
      { success: false, error: { code: NOT_FOUND.code, message: NOT_FOUND.message } },
      NOT_FOUND.statusCode as any
    );
  }

  // @ 提醒：正文里 @用户名 → 给对方一条通知（自己、匿名自己都不算）
  await notifyMentions(c.env.DB, {
    content,
    fromUserId: user.id,
    // 匿名发布不泄露真名
    fromName: data.authorVisible === false ? "匿名用户" : await resolveUsername(c.env.DB, user.id),
    targetType: "post",
    targetId: id,
    targetLabel: "帖子",
  });

  // 活跃度：发帖 +5
  await addActivityPoints(c.env.DB, user.id, ACTIVITY_POINTS.createPost);

  return c.json({ success: true, data: { id } });
});

// ------------------------------------------------------------
//  PUT /  — 编辑帖子内容
// ------------------------------------------------------------

postRoutes.put("/", async (c) => {
  const user = c.get("user");
  if (!user) {
    return c.json(
      { success: false, error: { code: "UNAUTHORIZED", message: "未登录" } },
      401 as any
    );
  }

  // 频率限制：每小时 20 次编辑
  const rate = checkRateLimit(user.id, "edit_post", 3600, 20);
  if (rate.limited) {
    return c.json(
      { success: false, error: { code: RATE_LIMITED.code, message: RATE_LIMITED.message } },
      RATE_LIMITED.statusCode as any
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await c.req.json() as Record<string, unknown>;
  } catch {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: "请求体格式错误" } },
      VALIDATION_ERROR.statusCode as any
    );
  }

  const id = body.id as string;
  const content = body.content as string;

  if (!id || !content) {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: "缺少 id 或 content" } },
      VALIDATION_ERROR.statusCode as any
    );
  }
  if (content.length > LIMITS.CONTENT) {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: `内容最多 ${LIMITS.CONTENT} 字` } },
      VALIDATION_ERROR.statusCode as any
    );
  }

  const ok = await updatePostContent(c.env.DB, id, content, user);
  if (!ok) {
    return c.json(
      { success: false, error: { code: NOT_FOUND.code, message: NOT_FOUND.message } },
      NOT_FOUND.statusCode as any
    );
  }

  return c.json({ success: true });
});

// ------------------------------------------------------------
//  DELETE /  — 软删除帖子
// ------------------------------------------------------------

postRoutes.delete("/", async (c) => {
  const user = c.get("user");
  if (!user) {
    return c.json(
      { success: false, error: { code: "UNAUTHORIZED", message: "未登录" } },
      401 as any
    );
  }

  const id = c.req.query("id");
  if (!id) {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: "缺少 id 参数" } },
      VALIDATION_ERROR.statusCode as any
    );
  }

  const ok = await softDeletePost(c.env.DB, id, user);
  if (!ok) {
    return c.json(
      { success: false, error: { code: NOT_FOUND.code, message: NOT_FOUND.message } },
      NOT_FOUND.statusCode as any
    );
  }

  return c.json({ success: true });
});

// ------------------------------------------------------------
//  GET /comments  — 获取子评论列表
// ------------------------------------------------------------

postRoutes.get("/comments", async (c) => {
  const parentId = c.req.query("parentId");
  if (!parentId) {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: "缺少 parentId 参数" } },
      VALIDATION_ERROR.statusCode as any
    );
  }

  const limit = Math.min(parseInt(c.req.query("limit") ?? "20", 10), 100);
  const offset = parseInt(c.req.query("offset") ?? "0", 10);
  const user = c.get("user");

  const comments = await listPostsByParent(c.env.DB, parentId, user, limit, offset);

  // 批量附加展示信息（作者 / 点赞数 / 是否已赞），避免 N+1
  const enriched = await enrichPosts(c.env.DB, comments, user as CurrentUser | null);

  return c.json({ success: true, data: enriched });
});

// ------------------------------------------------------------
//  POST /comment  — 创建评论
// ------------------------------------------------------------

postRoutes.post("/comment", requirePermission(PERM_COMMENT), async (c) => {
  const user = c.get("user")!;

  // 频率限制：每小时 20 条评论
  const rate = checkRateLimit(user.id, "comment", 3600, 20);
  if (rate.limited) {
    return c.json(
      { success: false, error: { code: RATE_LIMITED.code, message: RATE_LIMITED.message } },
      RATE_LIMITED.statusCode as any
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await c.req.json() as Record<string, unknown>;
  } catch {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: "请求体格式错误" } },
      VALIDATION_ERROR.statusCode as any
    );
  }

  // 图形验证码：回帖同样要求
  if (!(await checkImageCaptcha(c.env, body))) {
    return c.json(
      { success: false, error: { code: CAPTCHA_INVALID.code, message: CAPTCHA_INVALID.message } },
      CAPTCHA_INVALID.statusCode as any
    );
  }

  const parentId = body.parentId as string;
  const content = (body.content as string) ?? "";

  if (!parentId) {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: "缺少 parentId" } },
      VALIDATION_ERROR.statusCode as any
    );
  }
  if (!content) {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: "内容不能为空" } },
      VALIDATION_ERROR.statusCode as any
    );
  }
  if (content.length > LIMITS.COMMENT) {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: `评论最多 ${LIMITS.COMMENT} 字` } },
      VALIDATION_ERROR.statusCode as any
    );
  }

  // 犇犇没有楼层：对它的评论不能再被回复
  //
  // 界面上已经不给「回复」入口（CommentItem 的 flat 模式），这里再兜一层 ——
  // 从通知 / 历史链接直接打接口也盖不起楼。
  const parentRow = await c.env.DB
    .prepare("SELECT parentId FROM post WHERE id = ?")
    .bind(parentId)
    .first<{ parentId: string | null }>();
  if (parentRow?.parentId) {
    const rootKind = await getPostKind(c.env.DB, parentRow.parentId);
    if (rootKind === BENBEN_KIND) {
      return c.json(
        {
          success: false,
          error: { code: VALIDATION_ERROR.code, message: "犇犇的评论不能回复" },
        },
        VALIDATION_ERROR.statusCode as any
      );
    }
  }

  const id = await createPost(c.env.DB, {
    parentId,
    authorId: user.id,
    content,
    authorVisible: (body.authorVisible as boolean) ?? true,
  }, user as CurrentUser);

  // 板块评论检查失败（无权限/板块锁定/父帖不存在）→ 404
  if (!id) {
    return c.json(
      { success: false, error: { code: NOT_FOUND.code, message: NOT_FOUND.message } },
      NOT_FOUND.statusCode as any
    );
  }

  // --- 评论通知：查询父级作者并发送通知 ---
  const parent = await c.env.DB
    .prepare("SELECT authorId, parentId FROM post WHERE id = ?")
    .bind(parentId)
    .first<{ authorId: string; parentId: string | null }>();

  // 评论通知与 @ 提醒都要用到作者名，统一查一次
  const username = await resolveUsername(c.env.DB, user.id);
  /** 本次评论的正文是否匿名署名 */
  const anonymous = (body.authorVisible as boolean) === false;
  /** 已经会收到通知的人（自己不提醒自己，父级作者不再重复提醒） */
  const notified: string[] = [user.id];

  if (parent && parent.authorId !== user.id) {
    // 判断父级是帖子还是评论
    const isParentPost = !parent.parentId; // parentId 为 null = 顶级帖
    const targetType = isParentPost ? "post" : "comment";
    const targetLabel = isParentPost ? "帖子" : "评论";

    await createNotification(c.env.DB, {
      userId: parent.authorId,
      type: "comment",
      targetType,
      targetId: parentId,
      content: `${username} 评论了你的${targetLabel}`,
    });
    notified.push(parent.authorId);
  }

  // @ 提醒：跳转到这条评论本身（评论详情页会带上父级链）
  await notifyMentions(c.env.DB, {
    content,
    fromUserId: user.id,
    fromName: anonymous ? "匿名用户" : username,
    targetType: "comment",
    targetId: id,
    targetLabel: "评论",
    excludeUserIds: notified,
  });

  // 活跃度：评论 +2
  await addActivityPoints(c.env.DB, user.id, ACTIVITY_POINTS.createComment);

  return c.json({ success: true, data: { id } });
});

// ------------------------------------------------------------
//  POST /pin  — 置顶 / 取消置顶
//
//  权限由 DAL 根据帖子是否属于板块区分：
//    - 非板块帖：全站 pin_post 权限
//    - 板块帖：block_pin_post 板块权限
//  故不用 requirePermission 拦截，由 DAL 返回 { ok: false } → 404。
// ------------------------------------------------------------

postRoutes.post("/pin", async (c) => {
  const user = c.get("user");
  if (!user) {
    return c.json(
      { success: false, error: { code: NOT_FOUND.code, message: NOT_FOUND.message } },
      NOT_FOUND.statusCode as any
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await c.req.json() as Record<string, unknown>;
  } catch {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: "请求体格式错误" } },
      VALIDATION_ERROR.statusCode as any
    );
  }

  const id = body.id as string;
  if (!id) {
    return c.json(
      { success: false, error: { code: VALIDATION_ERROR.code, message: "缺少 id" } },
      VALIDATION_ERROR.statusCode as any
    );
  }

  const result = await pinPost(c.env.DB, id, user);
  if (!result.ok) {
    // 无权限与不存在都回 404：不区分它们，避免泄露"这个 id 存在"
    return c.json(
      { success: false, error: { code: NOT_FOUND.code, message: NOT_FOUND.message } },
      NOT_FOUND.statusCode as any
    );
  }

  // 回传切换后的状态，前端不再自己猜（之前是本地取反，置顶失败时状态会错）
  return c.json({ success: true, data: { pinned: result.pinned } });
});

export default postRoutes;

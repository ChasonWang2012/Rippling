/**
 * 用户 API 路由
 *
 * 路由表（挂载前缀 /api/user）：
 *   GET  /profile    用户公开资料（游客可见，不存在 → 404）
 *   GET  /posts      用户的帖子列表（公开，带权限过滤 + enrichment）
 *   GET  /comments   用户的评论列表（公开，带权限过滤 + enrichment）
 *   GET  /mention    @ 联想（输入框里打 @ 时拉候选用户名）
 *   PUT  /username   修改用户名（modify_own_username，每月最多 4 次）
 *   PUT  /avatar     修改头像（登录即可，URL 写入 user.image）
 *   PUT  /badge      修改名字牌子（set_name_badge，0-7 字，无换行与控制字符）
 *   POST /password   修改密码（modify_password，Better Auth changePassword）
 *
 * 敏感信息（学号 / email / permissions）不在本模块返回。
 */

import { Hono } from "hono";
import type { Context } from "hono";
import type { CloudflareEnv } from "../auth";
import { createAuth } from "../auth";
import type { AppContextVars } from "../middleware/auth";
import { requirePermission } from "../middleware/permission";
import {
  PERM_MODIFY_OWN_USERNAME,
  PERM_MODIFY_PASSWORD,
  PERM_SET_NAME_BADGE,
  PERM_EDIT_OTHERS_POST,
} from "../shared/permissions";
import { UNAUTHORIZED, VALIDATION_ERROR, NOT_FOUND, RATE_LIMITED } from "../utils/errors";
import {
  getUserPublicProfile,
  userExists,
  updateUsername,
  countRecentUsernameChanges,
  updateAvatar,
  listUserPosts,
  listUserComments,
  enrichPosts,
  listUserDevices,
  deleteUserDevice,
  setMainUserDevice,
  deactivateUser,
  getActivityInfo,
  purchaseColorTier,
  touchDailyLogin,
} from "../db";
import {
  COLOR_TIERS,
  normalizeColorTier,
} from "../utils/userLevel";
import {
  MASK_ACCESS_ADMIN_PANEL,
  hasPermission,
} from "../shared/permissions";
import { generateUUID } from "../utils/uuid";
import { nowISO } from "../utils/time";

// ============================================================
//  类型定义与常量
// ============================================================

type E = { Bindings: CloudflareEnv; Variables: AppContextVars };

/** 用户名合法字符：中文、字母、数字、下划线 */
const USERNAME_PATTERN = /^[\u4e00-\u9fa5A-Za-z0-9_]+$/;
/** 用户名长度限制 */
const USERNAME_MIN = 1;
const USERNAME_MAX = 50;
/** 每月（30 天）改名次数上限 */
const USERNAME_CHANGE_LIMIT = 4;
/** 头像 URL 长度上限（防超长输入） */
const AVATAR_URL_MAX = 500;
/** 名字牌子长度上限 */
const BADGE_MAX = 7;

/**
 * 头像 URL 合法性判断
 *
 * 接受两种形式：
 *   1. http(s) 绝对 URL（兼容历史数据 / 外链头像）
 *   2. 同域图片代理地址 /api/image?key=...（B2 私有 Bucket 上传后的返回地址，
 *      key 经 encodeURIComponent 编码，此处解码后按与图片代理一致的规则校验）
 */
function isValidAvatarUrl(url: string): boolean {
  if (/^https?:\/\/.+/.test(url)) return true;

  if (!url.startsWith("/api/image?key=")) return false;
  try {
    const key = decodeURIComponent(url.slice("/api/image?key=".length));
    return key.startsWith("images/") && !key.includes("..") && !key.includes("\\");
  } catch {
    // 非法的百分号编码序列
    return false;
  }
}

const userRoutes = new Hono<E>();

// ============================================================
//  内部辅助
// ============================================================

/** 统一 400 响应 */
function badRequest(c: Context<E>, message: string) {
  return c.json(
    { success: false, error: { code: VALIDATION_ERROR.code, message } },
    VALIDATION_ERROR.statusCode as any
  );
}

/** 统一 404 响应 */
function notFound(c: Context<E>, message = "用户不存在") {
  return c.json(
    { success: false, error: { code: NOT_FOUND.code, message } },
    NOT_FOUND.statusCode as any
  );
}

/** 统一 401 响应 */
function unauthorized(c: Context<E>, message = "请先登录") {
  return c.json(
    { success: false, error: { code: UNAUTHORIZED.code, message } },
    UNAUTHORIZED.statusCode as any
  );
}

/** 解析分页参数（limit 1-50，默认 20；offset >= 0） */
function parsePagination(c: Context<E>): { limit: number; offset: number } {
  const rawLimit = parseInt(c.req.query("limit") ?? "", 10);
  const rawOffset = parseInt(c.req.query("offset") ?? "", 10);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 50) : 20;
  const offset = Number.isFinite(rawOffset) ? Math.max(rawOffset, 0) : 0;
  return { limit, offset };
}

// ============================================================
//  GET /profile  — 用户公开资料（游客可见）
// ============================================================

userRoutes.get("/profile", async (c) => {
  const userId = c.req.query("userId");
  if (!userId) return badRequest(c, "缺少 userId 参数");

  const profile = await getUserPublicProfile(c.env.DB, userId, c.get("user"));
  if (!profile) return notFound(c);

  return c.json({ success: true, data: profile });
});

// ============================================================
//  GET /posts  — 用户的帖子列表（公开 + 权限过滤 + enrichment）
// ============================================================

userRoutes.get("/posts", async (c) => {
  const userId = c.req.query("userId");
  if (!userId) return badRequest(c, "缺少 userId 参数");

  // 用户不存在 → 404（零信任：与无权访问同表现）
  if (!(await userExists(c.env.DB, userId))) return notFound(c);

  const { limit, offset } = parsePagination(c);
  const posts = await listUserPosts(c.env.DB, userId, c.get("user"), limit, offset);
  // 附加作者信息 / 点赞数 / 评论数 / liked（批量查询，无 N+1）
  const enriched = await enrichPosts(c.env.DB, posts, c.get("user"));

  return c.json({ success: true, data: { posts: enriched, total: enriched.length } });
});

// ============================================================
//  GET /comments  — 用户的评论列表（公开 + 权限过滤 + enrichment）
// ============================================================

userRoutes.get("/comments", async (c) => {
  const userId = c.req.query("userId");
  if (!userId) return badRequest(c, "缺少 userId 参数");

  if (!(await userExists(c.env.DB, userId))) return notFound(c);

  const { limit, offset } = parsePagination(c);
  const comments = await listUserComments(c.env.DB, userId, c.get("user"), limit, offset);
  const enriched = await enrichPosts(c.env.DB, comments, c.get("user"));

  return c.json({ success: true, data: { comments: enriched, total: enriched.length } });
});

// ============================================================
//  GET /mention  — @ 联想候选用户名
//
//  只返回 userId + username，够输入框拼 `@名字` 就行；
//  不做模糊全文搜索，前缀匹配（LIKE 'q%'）才能走索引、结果也更可预期。
// ============================================================

userRoutes.get("/mention", async (c) => {
  const q = (c.req.query("q") ?? "").trim();
  // 空查询回空数组：避免刚打一个 @ 就把全站用户吐出去
  if (q.length === 0) return c.json({ success: true, data: [] });

  const keyword = q.slice(0, 20);
  // 转义 LIKE 通配符，防止用户输入 % 把全表捞出来
  const escaped = keyword.replace(/[\\%_]/g, (ch) => `\\${ch}`);

  const rows = await c.env.DB
    .prepare(
      `SELECT userId, username
       FROM user_profile
       WHERE isDeactivated = 0
         AND username LIKE ? ESCAPE '\\'
       ORDER BY LENGTH(username), username
       LIMIT 8`
    )
    .bind(`${escaped}%`)
    .all<{ userId: string; username: string }>();

  return c.json({ success: true, data: rows.results });
});

// ============================================================
//  PUT /username  — 修改用户名（每月最多 4 次）
// ============================================================

userRoutes.put("/username", requirePermission(PERM_MODIFY_OWN_USERNAME), async (c) => {
  const user = c.get("user")!;

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return badRequest(c, "请求体格式错误");
  }

  const username = typeof body.username === "string" ? body.username.trim() : "";

  // 长度校验
  if (username.length < USERNAME_MIN || username.length > USERNAME_MAX) {
    return badRequest(c, `用户名长度需在 ${USERNAME_MIN}-${USERNAME_MAX} 字之间`);
  }
  // 字符校验：仅中文、字母、数字、下划线
  if (!USERNAME_PATTERN.test(username)) {
    return badRequest(c, "用户名只能包含中文、字母、数字和下划线");
  }

  // 频率校验：最近 30 天内 >= 4 次则拒绝
  const recentCount = await countRecentUsernameChanges(c.env.DB, user.id);
  if (recentCount >= USERNAME_CHANGE_LIMIT) {
    return c.json(
      { success: false, error: { code: RATE_LIMITED.code, message: "每月最多修改 4 次用户名" } },
      RATE_LIMITED.statusCode as any
    );
  }

  // 唯一性校验 + 更新 + 写 user_log（updateUsername 内部完成）
  const ok = await updateUsername(c.env.DB, user.id, username);
  if (!ok) return badRequest(c, "用户名已被占用");

  return c.json({ success: true, data: { username } });
});

// ============================================================
//  PUT /avatar  — 修改头像（登录即可）
// ============================================================

userRoutes.put("/avatar", async (c) => {
  const user = c.get("user");
  if (!user) {
    return c.json(
      { success: false, error: { code: UNAUTHORIZED.code, message: UNAUTHORIZED.message } },
      UNAUTHORIZED.statusCode as any
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return badRequest(c, "请求体格式错误");
  }

  const avatarUrl = typeof body.avatarUrl === "string" ? body.avatarUrl.trim() : "";

  // URL 校验：接受 http(s) 绝对 URL 或 /api/image 代理地址（前端一般先经 /api/upload/image 上传）
  if (!avatarUrl || avatarUrl.length > AVATAR_URL_MAX || !isValidAvatarUrl(avatarUrl)) {
    return badRequest(c, "头像地址无效，需为 http/https URL 或 /api/image 代理地址");
  }

  const ok = await updateAvatar(c.env.DB, user.id, avatarUrl);
  if (!ok) return notFound(c);

  return c.json({ success: true, data: { avatarUrl } });
});

// ============================================================
//  POST /password  — 修改密码（Better Auth changePassword）
// ============================================================

userRoutes.post("/password", requirePermission(PERM_MODIFY_PASSWORD), async (c) => {
  const user = c.get("user")!;

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return badRequest(c, "请求体格式错误");
  }

  const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";

  if (!currentPassword) return badRequest(c, "请输入当前密码");
  if (newPassword.length < 8) return badRequest(c, "新密码至少 8 位");

  // Better Auth 的 changePassword 内部会校验当前密码并更新哈希；
  // 当前密码错误 / 其他异常时抛出，统一降级为 400
  try {
    const auth = createAuth(c.env);
    await auth.api.changePassword({
      body: { currentPassword, newPassword },
      headers: c.req.raw.headers,
    });
  } catch (err) {
    console.error("[User] changePassword failed:", err);
    return badRequest(c, "当前密码不正确或修改失败");
  }

  // 审计日志（不记录任何密码内容）
  await c.env.DB.prepare(
    "INSERT INTO user_log (id, userId, action, detail, createdAt) VALUES (?, ?, 'change_password', ?, ?)"
  )
    .bind(generateUUID(), user.id, "{}", nowISO())
    .run();

  return c.json({ success: true });
});

// ============================================================
//  POST /account/delete  — 自助注销账号（密码确认，彻底清理）
// ============================================================
//
// 注销后会立即释放学号与绑定邮箱，其他同学可重新注册；
// 已发布的帖子、评论保留，作者显示为「已注销用户」。

userRoutes.post("/account/delete", async (c) => {
  const user = c.get("user")!;

  // 管理员 / 版主不允许自助注销，否则站点可能没人管
  const adminBit = 1n << BigInt(PERM_EDIT_OTHERS_POST);
  if ((user.permissions & adminBit) !== 0n) {
    return badRequest(c, "管理员账号不能自助注销，请先移除管理权限");
  }

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return badRequest(c, "请求体格式错误");
  }

  const password = typeof body.password === "string" ? body.password : "";
  if (!password) return badRequest(c, "请输入密码以确认注销");

  const row = await c.env.DB.prepare("SELECT email FROM user WHERE id = ?")
    .bind(user.id)
    .first<{ email: string }>();
  if (!row) return notFound(c);

  // 借用 Better Auth 的登录能力校验密码：密码错会抛异常
  try {
    const auth = createAuth(c.env);
    await auth.api.signInEmail({ body: { email: row.email, password } });
  } catch {
    return badRequest(c, "密码不正确，无法注销");
  }

  const ok = await deactivateUser(c.env.DB, user.id);
  if (!ok) return notFound(c);

  return c.json({ success: true });
});

// ============================================================
//  PUT /badge  — 修改名字牌子（set_name_badge，0-7 字）
// ============================================================

userRoutes.put("/badge", requirePermission(PERM_SET_NAME_BADGE), async (c) => {
  const user = c.get("user")!;

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return badRequest(c, "请求体格式错误");
  }

  const badge = typeof body.badge === "string" ? body.badge.trim() : "";

  // 长度校验：0-7 字
  if (badge.length > BADGE_MAX) {
    return badRequest(c, `名字牌子最多 ${BADGE_MAX} 字`);
  }
  // 字符校验：不含换行与控制字符（\x00-\x1F、\x7F）
  if (/[\x00-\x1F\x7F]/.test(badge)) {
    return badRequest(c, "名字牌子不能包含换行或控制字符");
  }

  const now = nowISO();

  // 更新 user_profile.badge
  const result = await c.env.DB
    .prepare("UPDATE user_profile SET badge = ?, updatedAt = ? WHERE userId = ?")
    .bind(badge || null, now, user.id)
    .run();

  if (!result.meta.changes) return notFound(c);

  // 写 user_log
  await c.env.DB
    .prepare(
      "INSERT INTO user_log (id, userId, action, detail, createdAt) VALUES (?, ?, 'change_badge', ?, ?)"
    )
    .bind(generateUUID(), user.id, JSON.stringify({ badge }), now)
    .run();

  return c.json({ success: true, data: { badge } });
});

// ============================================================
//  GET /devices  — 查询当前用户的已绑定设备列表（需登录）
// ============================================================

userRoutes.get("/devices", async (c) => {
  const user = c.get("user");
  if (!user) return unauthorized(c);

  const currentDeviceId = c.get("deviceId") ?? c.req.header("X-Device-ID");
  const rawDevices = await listUserDevices(c.env.DB, user.id);

  const devices = rawDevices.map((d) => ({
    ...d,
    isCurrentDevice: Boolean(currentDeviceId && d.deviceId === currentDeviceId),
  }));

  return c.json({ success: true, data: { devices } });
});

// ============================================================
//  DELETE /devices/:deviceId  — 解绑 / 移除指定设备（需登录）
// ============================================================

userRoutes.delete("/devices/:deviceId", async (c) => {
  const user = c.get("user");
  if (!user) return unauthorized(c);

  const deviceId = c.req.param("deviceId");
  if (!deviceId) return badRequest(c, "缺少设备 ID");

  const success = await deleteUserDevice(c.env.DB, user.id, deviceId);
  if (!success) return notFound(c, "设备不存在或已被解绑");

  // 写 user_log
  await c.env.DB
    .prepare(
      "INSERT INTO user_log (id, userId, action, detail, createdAt) VALUES (?, ?, 'remove_device', ?, ?)"
    )
    .bind(generateUUID(), user.id, JSON.stringify({ deviceId }), nowISO())
    .run();

  return c.json({ success: true });
});

// ============================================================
//  POST /devices/:deviceId/main  — 设为主设备（需登录）
// ============================================================

userRoutes.post("/devices/:deviceId/main", async (c) => {
  const user = c.get("user");
  if (!user) return unauthorized(c);

  const deviceId = c.req.param("deviceId");
  if (!deviceId) return badRequest(c, "缺少设备 ID");

  const success = await setMainUserDevice(c.env.DB, user.id, deviceId);
  if (!success) return notFound(c, "设备不存在");

  return c.json({ success: true });
});

// ============================================================
//  GET /activity  — 我的活跃度与颜色档位
// ============================================================
//
// 返回当前余额、当前档位、五档价格表；
// 管理员返回 isStaff=true（前端提示固定紫色、不可购买）。

userRoutes.get("/activity", async (c) => {
  const user = c.get("user")!;

  // 懒补每日登录分：长期保持登录的用户不会重新走登录接口，
  // 这里按「今天是否已加过」的条件 UPDATE 兜底，重复调用不会多算。
  await touchDailyLogin(c.env.DB, user.id);

  const [info, permRow] = await Promise.all([
    getActivityInfo(c.env.DB, user.id),
    c.env.DB
      .prepare("SELECT permissions FROM user_profile WHERE userId = ?")
      .bind(user.id)
      .first<{ permissions: number | null }>(),
  ]);

  const isStaff = permRow
    ? hasPermission(BigInt(permRow.permissions ?? 0), MASK_ACCESS_ADMIN_PANEL)
    : false;

  return c.json({
    success: true,
    data: {
      activityPoints: info.activityPoints,
      colorTier: info.colorTier,
      isStaff,
      tiers: COLOR_TIERS.map((t) => ({
        tier: t.tier,
        key: t.key,
        label: t.label,
        price: t.price,
        color: t.color,
      })),
    },
  });
});

// ============================================================
//  POST /color  — 用活跃度购买颜色档位
// ============================================================
//
// 一次性消耗：扣除对应活跃度，档位直接变为目标档（降档同样需要付费）。
// 管理员/超管固定紫色，禁止购买。

userRoutes.post("/color", async (c) => {
  const user = c.get("user")!;

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return badRequest(c, "请求体格式错误");
  }

  // 管理员固定紫色，不参与购买
  const permRow = await c.env.DB
    .prepare("SELECT permissions FROM user_profile WHERE userId = ?")
    .bind(user.id)
    .first<{ permissions: number | null }>();
  if (permRow && hasPermission(BigInt(permRow.permissions ?? 0), MASK_ACCESS_ADMIN_PANEL)) {
    return badRequest(c, "管理员账号固定为紫色，无需购买颜色");
  }

  const tier = normalizeColorTier(body.tier);
  const result = await purchaseColorTier(c.env.DB, user.id, tier);

  if (!result.ok) {
    if (result.code === "INVALID_TIER") return badRequest(c, "颜色档位不合法");
    if (result.code === "ALREADY_CURRENT") return badRequest(c, "你已经在使用这个颜色");
    return badRequest(c, "活跃度不足，继续发帖、评论或被赞可以积累");
  }

  // 写 user_log 便于审计
  await c.env.DB
    .prepare(
      "INSERT INTO user_log (id, userId, action, detail, createdAt) VALUES (?, ?, 'purchase_color', ?, ?)"
    )
    .bind(
      generateUUID(),
      user.id,
      JSON.stringify({ tier: result.colorTier, activityPoints: result.activityPoints }),
      nowISO()
    )
    .run();

  return c.json({
    success: true,
    data: {
      activityPoints: result.activityPoints ?? 0,
      colorTier: result.colorTier ?? 0,
    },
  });
});

export default userRoutes;

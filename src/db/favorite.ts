/**
 * 收藏夹数据访问层
 *
 * 只做「谁收藏了什么」，内容本身仍在各自表里。
 * 目前只开放帖子收藏（targetType = 'post'）：收藏列表要直接复用推荐流的卡片，
 * 帖子是唯一能完整还原（标题 / 摘要 / 作者 / 计数）的类型。
 *
 * 表：user_favorite(userId, targetType, targetId) —— 唯一索引保证不重复。
 */

import { generateUUID } from "../utils/uuid";
import { nowISO } from "../utils/time";
import { computeNameColor, loadNameColors, type UserLevel } from "../utils/userLevel";
import { can } from "../utils/permission";
import type { CurrentUser } from "../utils/permission";
import { PERM_VIEW_ANONYMOUS_IDENTITY } from "../shared/permissions";

/** 收藏列表一次最多返回多少条 */
const PAGE_SIZE = 50;

/** 允许收藏的目标类型（新增类型时记得同步 favorite.ts 的组装分支） */
export const FAVORITE_TARGET_TYPES = ["post"] as const;
export type FavoriteTargetType = (typeof FAVORITE_TARGET_TYPES)[number];

/** 收藏列表里的一条（结构与推荐流 RecommendItem 一致，前端可直接复用 FeedItem） */
export interface FavoriteItem {
  type: "post";
  id: string;
  score: number;
  data: Record<string, unknown>;
}

export interface FavoriteAuthor {
  id: string;
  username: string;
  nameColor: string | null;
  badge: string | null;
  avatar: string | null;
}

/** 收藏 / 取消收藏（切换） */
export async function toggleFavorite(
  db: D1Database,
  targetType: string,
  targetId: string,
  userId: string
): Promise<{ favorited: boolean }> {
  const existing = await db
    .prepare(
      "SELECT id FROM user_favorite WHERE userId = ? AND targetType = ? AND targetId = ?"
    )
    .bind(userId, targetType, targetId)
    .first<{ id: string }>();

  if (existing) {
    await db.prepare("DELETE FROM user_favorite WHERE id = ?").bind(existing.id).run();
    return { favorited: false };
  }

  await db
    .prepare(
      "INSERT INTO user_favorite (id, userId, targetType, targetId, createdAt) VALUES (?, ?, ?, ?, ?)"
    )
    .bind(generateUUID(), userId, targetType, targetId, nowISO())
    .run();

  return { favorited: true };
}

/** 某条内容是否已被该用户收藏 */
export async function isFavorited(
  db: D1Database,
  targetType: string,
  targetId: string,
  userId: string
): Promise<boolean> {
  const row = await db
    .prepare(
      "SELECT id FROM user_favorite WHERE userId = ? AND targetType = ? AND targetId = ?"
    )
    .bind(userId, targetType, targetId)
    .first<{ id: string }>();
  return Boolean(row);
}

/** 批量查「这批内容里哪些已收藏」，返回 `${type}:${id}` 集合（列表页标记用） */
export async function listFavoritedKeys(
  db: D1Database,
  userId: string,
  targetType: string,
  targetIds: string[]
): Promise<Set<string>> {
  const set = new Set<string>();
  if (targetIds.length === 0) return set;

  const placeholders = targetIds.map(() => "?").join(",");
  const rows = await db
    .prepare(
      `SELECT targetId FROM user_favorite
       WHERE userId = ? AND targetType = ? AND targetId IN (${placeholders})`
    )
    .bind(userId, targetType, ...targetIds)
    .all<{ targetId: string }>();

  for (const row of rows.results) set.add(`${targetType}:${row.targetId}`);
  return set;
}

/**
 * 收藏列表（帖子）
 *
 * 已删除 / 已归档 / 私密帖不会出现在列表里，但收藏记录保留 ——
 * 内容恢复后收藏会自动回来，不用让用户重收一次。
 */
export async function listFavoritePosts(
  db: D1Database,
  userId: string,
  user: CurrentUser | null,
  limit: number = PAGE_SIZE
): Promise<FavoriteItem[]> {
  const favRows = await db
    .prepare(
      `SELECT targetId, createdAt FROM user_favorite
       WHERE userId = ? AND targetType = 'post'
       ORDER BY createdAt DESC LIMIT ?`
    )
    .bind(userId, limit)
    .all<{ targetId: string; createdAt: string }>();

  const ids = favRows.results.map((r) => r.targetId);
  if (ids.length === 0) return [];

  // 收藏时间用来兜底排序（帖子本身按 createdAt 排会被打乱收藏顺序）
  const favAt = new Map(favRows.results.map((r) => [r.targetId, r.createdAt]));

  const placeholders = ids.map(() => "?").join(",");
  const posts = await db
    .prepare(
      `SELECT id, authorId, authorVisible, title, content, visibility, isPinned, createdAt
       FROM post
       WHERE id IN (${placeholders})
         AND parentId IS NULL
         AND isDeleted = 0
         AND isArchived = 0
         AND visibility != 'private'`
    )
    .bind(...ids)
    .all<{
      id: string;
      authorId: string;
      authorVisible: number;
      title: string | null;
      content: string;
      visibility: string;
      isPinned: number;
      createdAt: string;
    }>();

  if (posts.results.length === 0) return [];

  const postIds = posts.results.map((p) => p.id);

  const [likeRows, commentRows, nameColors] = await Promise.all([
    db
      .prepare(
        `SELECT targetId, COUNT(*) AS count FROM likes
         WHERE targetType = 'post' AND targetId IN (${postIds.map(() => "?").join(",")})
         GROUP BY targetId`
      )
      .bind(...postIds)
      .all<{ targetId: string; count: number }>(),
    db
      .prepare(
        `SELECT parentId, COUNT(*) AS count FROM post
         WHERE parentId IN (${postIds.map(() => "?").join(",")}) AND isDeleted = 0
         GROUP BY parentId`
      )
      .bind(...postIds)
      .all<{ parentId: string; count: number }>(),
    loadNameColors(db),
  ]);

  const likeMap = new Map(likeRows.results.map((r) => [r.targetId, r.count]));
  const commentMap = new Map(commentRows.results.map((r) => [r.parentId, r.count]));
  const authors = await loadAuthors(
    db,
    posts.results.map((p) => p.authorId),
    nameColors
  );

  const items: FavoriteItem[] = posts.results.map((post) => {
    // 匿名帖：作者不可见且当前用户没有查看匿名身份权限 → 不返回作者信息
    const showAuthor =
      post.authorVisible === 1 || can(user, PERM_VIEW_ANONYMOUS_IDENTITY);

    return {
      type: "post" as const,
      id: post.id,
      score: 0,
      data: {
        id: post.id,
        title: post.title,
        content: post.content,
        authorId: post.authorId,
        author: showAuthor ? authors.get(post.authorId) ?? null : null,
        authorVisible: post.authorVisible === 1,
        isPinned: !!post.isPinned,
        likeCount: likeMap.get(post.id) ?? 0,
        commentCount: commentMap.get(post.id) ?? 0,
        followed: false,
        favorited: true,
        favoritedAt: favAt.get(post.id) ?? post.createdAt,
        createdAt: post.createdAt,
      },
    };
  });

  // 按收藏时间倒序（SQL 的 IN 不保证顺序）
  items.sort(
    (a, b) =>
      new Date(String(b.data.favoritedAt)).getTime() -
      new Date(String(a.data.favoritedAt)).getTime()
  );

  return items;
}

/** 批量查作者摘要（含按等级算出的名字颜色） */
async function loadAuthors(
  db: D1Database,
  authorIds: string[],
  nameColors: Record<UserLevel, string>
): Promise<Map<string, FavoriteAuthor>> {
  const map = new Map<string, FavoriteAuthor>();
  const unique = [...new Set(authorIds)];
  if (unique.length === 0) return map;

  const rows = await db
    .prepare(
      `SELECT p.userId, p.username, p.permissions, p.badge, p.colorTier, u.image AS avatar
       FROM user_profile p
       LEFT JOIN user u ON u.id = p.userId
       WHERE p.userId IN (${unique.map(() => "?").join(",")})`
    )
    .bind(...unique)
    .all<{
      userId: string;
      username: string;
      permissions: number;
      badge: string | null;
      colorTier: number | null;
      avatar: string | null;
    }>();

  for (const row of rows.results) {
    map.set(row.userId, {
      id: row.userId,
      username: row.username,
      nameColor: computeNameColor(
        BigInt(row.permissions),
        nameColors,
        undefined,
        row.colorTier ?? 0
      ),
      badge: row.badge,
      avatar: row.avatar,
    });
  }

  return map;
}

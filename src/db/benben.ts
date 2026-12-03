/**
 * 犇犇（短动态）数据访问层
 *
 * 「犇犇」= 没有标题的短动态，随手发一句话 / 最多三张图。
 * 内容本体仍然写 post 表（title 为 NULL、blockId 为 NULL），
 * post_meta 只放一行标记（kind='benben'），用来和信息流里其它帖子区分。
 *
 * 图片为什么不单独存 post_meta：
 *   详情页已经有完整的 Markdown 渲染 + 图片灯箱，正文里的 `![](url)` 天然就能显示。
 *   图片另存一份 JSON 就会出现「帖子被编辑过、图片列表还是旧的」这种漂移。
 *   所以发布时把图片拼进正文，读取时再从正文抽回来 —— 正文是唯一事实来源。
 *
 * 代价：正文列里混着 Markdown 图片语法，搜索 / 摘要要自己剥。
 * 这里导出 extractBenbenImages 供路由层用，前端列表也复用同一套规则（见 utils/markdownImages）。
 */

import type { PostInfo } from "./post";
import { nowISO } from "../utils/time";

// ============================================================
//  常量与类型
// ============================================================

/** post_meta.kind 里犇犇的取值 */
export const BENBEN_KIND = "benben";

/**
 * 排除犇犇的 SQL 条件
 *
 * 犇犇写的是 post 表（title 与 blockId 均为 NULL），所以任何「顶级帖子」查询
 * 都会顺手把它捞出来 —— 首页推荐、24h 热榜、搜索、个人主页的帖子列表都中招。
 * 犇犇有自己的信息流，不该混进「帖子」里，否则点进去会被弹回 /benben，
 * 列表里那条又凭空消失，看起来像 bug。
 *
 * 用 NOT EXISTS 而不是 NOT IN：post_meta 有 postId 主键，走索引即可。
 * 使用时把 post 换成对应查询的表名 / 别名。
 */
export const EXCLUDE_BENBEN_SQL =
  "NOT EXISTS (SELECT 1 FROM post_meta _b WHERE _b.postId = post.id AND _b.kind = 'benben')";

/** 犇犇的状态（目前只有发布态，留位给以后的审核 / 下沉） */
export const BENBEN_STATE = "published";

/** 一条犇犇 = 帖子本体 + 抽出来的图片 */
export interface BenbenPost extends PostInfo {
  images: string[];
}

/** 信息流口径 */
export type BenbenScope = "all" | "following";

/** Markdown 图片语法（URL 里常见的括号已排除，图床地址不含右括号） */
const MD_IMAGE = /!\[[^\]]*\]\(([^)\s]+)\)/g;

// ============================================================
//  Markdown 图片互转
// ============================================================

/** 从正文里抽出图片地址（去重、保序） */
export function extractBenbenImages(content: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const match of content.matchAll(MD_IMAGE)) {
    const url = match[1];
    if (url && !seen.has(url)) {
      seen.add(url);
      urls.push(url);
    }
  }
  return urls;
}

/** 把图片拼到正文后面（没图就原样返回） */
export function composeBenbenContent(text: string, images: string[]): string {
  if (!images.length) return text;
  const blocks = images.map((url) => `![](${url})`).join("\n");
  return `${text}\n\n${blocks}`;
}

// ============================================================
//  写入
// ============================================================

/**
 * 给帖子打上「犇犇」标记
 *
 * 帖子本体由调用方先走 createPost 建好。
 * data 留空对象：图片在正文里，这里不需要再存一份。
 */
export async function markBenben(db: D1Database, postId: string): Promise<void> {
  const now = nowISO();
  await db
    .prepare(
      `INSERT INTO post_meta (postId, kind, sub, state, data, createdAt, updatedAt)
       VALUES (?, ?, NULL, ?, '{}', ?, ?)
       ON CONFLICT(postId) DO UPDATE SET
         kind = excluded.kind,
         state = excluded.state,
         updatedAt = excluded.updatedAt`
    )
    .bind(postId, BENBEN_KIND, BENBEN_STATE, now, now)
    .run();
}

// ============================================================
//  读取
// ============================================================

/** 查询行结构 */
interface BenbenRow {
  id: string;
  parentId: string | null;
  authorId: string;
  authorVisible: number;
  title: string | null;
  content: string;
  visibility: string;
  blockId: string | null;
  isPinned: number;
  isArchived: number;
  createdAt: string;
  updatedAt: string;
}

/** 行 → BenbenPost */
function rowToPost(row: BenbenRow): BenbenPost {
  return {
    id: row.id,
    parentId: row.parentId,
    // 犇犇一律实名；真被改成不可见时也别把作者 ID 漏出去
    authorId: row.authorVisible ? row.authorId : null,
    title: row.title,
    content: row.content,
    visibility: row.visibility,
    blockId: row.blockId,
    isPinned: row.isPinned === 1,
    isArchived: row.isArchived === 1,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    images: extractBenbenImages(row.content),
  };
}

/**
 * 列出犇犇信息流
 *
 * @param scope   all = 全网犇犇；following = 我关注的（含我自己发的）
 * @param userId  当前登录用户（scope=following 时必传）
 */
export async function listBenben(
  db: D1Database,
  options: {
    scope: BenbenScope;
    userId: string | null;
    limit: number;
    offset: number;
  }
): Promise<BenbenPost[]> {
  const { scope, userId, limit, offset } = options;

  const conditions = [
    "m.kind = ?",
    "m.state = ?",
    "p.parentId IS NULL",
    "p.isDeleted = 0",
    "p.isArchived = 0",
    "p.visibility = 'public'",
  ];
  const binds: unknown[] = [BENBEN_KIND, BENBEN_STATE];

  if (scope === "following") {
    // 关注流连自己发的也算：不然刚发完刷新看不到，会以为发失败了
    conditions.push(
      "(p.authorId = ? OR p.authorId IN (SELECT followingId FROM follow WHERE followerId = ?))"
    );
    binds.push(userId, userId);
  }

  binds.push(limit, offset);

  const rows = await db
    .prepare(
      `SELECT p.id, p.parentId, p.authorId, p.authorVisible, p.title, p.content,
              p.visibility, p.blockId, p.isPinned, p.isArchived, p.createdAt, p.updatedAt
       FROM post_meta m
       JOIN post p ON p.id = m.postId
       WHERE ${conditions.join(" AND ")}
       ORDER BY p.createdAt DESC
       LIMIT ? OFFSET ?`
    )
    .bind(...binds)
    .all<BenbenRow>();

  return rows.results.map(rowToPost);
}

/**
 * 查一条帖子在 post_meta 里打的是什么 kind
 *
 * 详情页靠它判断：犇犇不该有帖子详情页（也没有楼层），要直接回到信息流。
 * 普通帖子返回 null。
 */
export async function getPostKind(db: D1Database, postId: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT kind FROM post_meta WHERE postId = ?")
    .bind(postId)
    .first<{ kind: string }>();
  return row?.kind ?? null;
}

/**
 * 我关注了多少人
 *
 * 关注流的空状态要区分「你还没关注任何人」和「关注的人还没发」，
 * 文案不一样，所以前端得知道这个数。
 */
export async function countFollowing(db: D1Database, userId: string): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM follow WHERE followerId = ?")
    .bind(userId)
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

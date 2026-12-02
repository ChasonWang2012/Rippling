/**
 * 分类信息数据访问层（B1 失物招领 / B2 二手市场）
 *
 * 底层表：post（内容本体）+ post_meta（结构化字段）
 *
 * 为什么复用 post 而不是另建业务表：
 *   - 评论、点赞、收藏、举报、@ 提醒、搜索、作者名色这一整套能力已经长在 post 上了，
 *     另建表就得把这些全部重写一遍，收益只有「首页流里不出现」这一点点。
 *   - 结构化字段单独放 post_meta，不污染 post 表结构。
 *
 * post_meta 三列的分工：
 *   kind   功能归属（lost_found / market）
 *   sub    子类型（失物招领：lost 寻物 / found 招领；二手：NULL）
 *   state  状态（失物招领：open 进行中 / done 已解决；二手：onsale 在售 / sold 已售）
 *   data   JSON 明细（地点、价格、成色、联系方式、封面图等）
 *
 * sub / state 单独存列而不是塞进 JSON，是为了列表筛选能走索引。
 */

import type { PostInfo } from "./post";
import { nowISO } from "../utils/time";

// ============================================================
//  类型定义
// ============================================================

/** 分类信息类型 */
export type ClassifiedKind = "lost_found" | "market";

/** 失物招领：寻物 / 招领 */
export type LostFoundSub = "lost" | "found";

/** 失物招领状态 */
export type LostFoundState = "open" | "done";

/** 二手市场状态 */
export type MarketState = "onsale" | "sold";

/** 二手成色 */
export type MarketCondition = "new" | "like_new" | "good" | "fair";

/** 失物招领明细 */
export interface LostFoundData {
  /** 地点（丢失 / 拾获地点） */
  place: string;
  /** 事情发生日期（YYYY-MM-DD，可不填） */
  happenedAt: string | null;
  /** 联系方式（可不填，留空就走站内评论交流） */
  contact: string | null;
  /** 封面图地址（可不填） */
  cover: string | null;
}

/** 二手市场明细 */
export interface MarketData {
  /** 价格（元，整数；0 表示免费送） */
  price: number;
  /** 成色 */
  condition: MarketCondition;
  /** 联系方式（可不填） */
  contact: string | null;
  /** 封面图地址（可不填） */
  cover: string | null;
}

/** 结构化明细（按 kind 区分） */
export type ClassifiedData = LostFoundData | MarketData;

/** 一条分类信息的元数据 */
export interface ClassifiedMeta {
  postId: string;
  kind: ClassifiedKind;
  /** 失物招领：lost / found；二手：null */
  sub: string | null;
  /** 状态，取值随 kind 不同 */
  state: string;
  data: ClassifiedData;
}

/** 列表项：帖子本体 + 结构化明细 */
export interface ClassifiedItem {
  post: PostInfo;
  meta: ClassifiedMeta;
}

/** 写入用的元数据（不含 postId） */
export interface ClassifiedMetaInput {
  kind: ClassifiedKind;
  sub: string | null;
  state: string;
  data: ClassifiedData;
}

// ============================================================
//  常量
// ============================================================

/** 分类信息的 kind 白名单（post_meta 里还有别的功能，读的时候要挑出来） */
const KINDS: readonly ClassifiedKind[] = ["lost_found", "market"];

/** 各类型的合法状态值 */
export const CLASSIFIED_STATES: Record<ClassifiedKind, readonly string[]> = {
  lost_found: ["open", "done"],
  market: ["onsale", "sold"],
};

/** 各类型的默认状态 */
export const CLASSIFIED_DEFAULT_STATE: Record<ClassifiedKind, string> = {
  lost_found: "open",
  market: "onsale",
};

/** 二手成色白名单 */
export const MARKET_CONDITIONS: readonly MarketCondition[] = [
  "new",
  "like_new",
  "good",
  "fair",
];

// ============================================================
//  内部辅助
// ============================================================

/** post_meta 行结构 */
interface MetaRow {
  postId: string;
  kind: string;
  sub: string | null;
  state: string;
  data: string;
}

/** 行 → 元数据对象（JSON 解析失败时退化成空对象，不炸整个列表） */
function rowToMeta(row: MetaRow): ClassifiedMeta {
  let data: ClassifiedData;
  try {
    data = JSON.parse(row.data) as ClassifiedData;
  } catch {
    data = {} as ClassifiedData;
  }
  return {
    postId: row.postId,
    kind: row.kind as ClassifiedKind,
    sub: row.sub,
    state: row.state,
    data,
  };
}

// ============================================================
//  写入
// ============================================================

/**
 * 写入（或覆盖）一条分类信息的元数据
 *
 * 帖子本体由调用方先走 createPost 创建，这里只补结构化字段。
 */
export async function setPostMeta(
  db: D1Database,
  postId: string,
  meta: ClassifiedMetaInput
): Promise<void> {
  const now = nowISO();
  await db
    .prepare(
      `INSERT INTO post_meta (postId, kind, sub, state, data, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(postId) DO UPDATE SET
         kind = excluded.kind,
         sub = excluded.sub,
         state = excluded.state,
         data = excluded.data,
         updatedAt = excluded.updatedAt`
    )
    .bind(postId, meta.kind, meta.sub, meta.state, JSON.stringify(meta.data), now, now)
    .run();
}

/**
 * 改状态（已找回 / 已售出等）
 *
 * @returns 是否真的改到了行
 */
export async function updatePostMetaState(
  db: D1Database,
  postId: string,
  state: string
): Promise<boolean> {
  const result = await db
    .prepare("UPDATE post_meta SET state = ?, updatedAt = ? WHERE postId = ?")
    .bind(state, nowISO(), postId)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

// ============================================================
//  读取
// ============================================================

/** 查一条帖子的结构化明细（不是分类信息就返回 null） */
export async function getPostMeta(
  db: D1Database,
  postId: string
): Promise<ClassifiedMeta | null> {
  const row = await db
    .prepare("SELECT postId, kind, sub, state, data FROM post_meta WHERE postId = ?")
    .bind(postId)
    .first<MetaRow>();
  if (!row) return null;
  // post_meta 是多个功能共用的表（犇犇也在这张表里打标记），
  // 这里只认分类信息的两种 kind —— 否则犇犇详情页会冒出一张空的「¥ / 成色良好」卡
  if (!KINDS.includes(row.kind as ClassifiedKind)) return null;
  return rowToMeta(row);
}

/**
 * 列出某类信息
 *
 * 只返回公开、未删除、未归档的顶级帖子（分类信息不支持私密 / 板块归属）。
 *
 * @param sub   子类型筛选（不传 = 全部）
 * @param state 状态筛选（不传 = 全部）
 */
export async function listClassified(
  db: D1Database,
  options: {
    kind: ClassifiedKind;
    sub?: string | null;
    state?: string | null;
    limit: number;
    offset: number;
  }
): Promise<ClassifiedItem[]> {
  const { kind, sub, state, limit, offset } = options;

  const conditions = [
    "m.kind = ?",
    "p.parentId IS NULL",
    "p.isDeleted = 0",
    "p.isArchived = 0",
    "p.visibility = 'public'",
  ];
  const binds: unknown[] = [kind];

  if (sub) {
    conditions.push("m.sub = ?");
    binds.push(sub);
  }
  if (state) {
    conditions.push("m.state = ?");
    binds.push(state);
  }

  binds.push(limit, offset);

  const rows = await db
    .prepare(
      `SELECT p.id, p.parentId, p.authorId, p.authorVisible, p.title, p.content,
              p.visibility, p.blockId, p.isPinned, p.isArchived, p.createdAt, p.updatedAt,
              m.postId AS metaPostId, m.kind, m.sub, m.state, m.data
       FROM post_meta m
       JOIN post p ON p.id = m.postId
       WHERE ${conditions.join(" AND ")}
       ORDER BY p.createdAt DESC
       LIMIT ? OFFSET ?`
    )
    .bind(...binds)
    .all<{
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
      metaPostId: string;
      kind: string;
      sub: string | null;
      state: string;
      data: string;
    }>();

  return rows.results.map((row) => ({
    post: {
      id: row.id,
      parentId: row.parentId,
      // 分类信息一律实名发布（作者可见）
      authorId: row.authorVisible ? row.authorId : null,
      title: row.title,
      content: row.content,
      visibility: row.visibility,
      blockId: row.blockId,
      isPinned: row.isPinned === 1,
      isArchived: row.isArchived === 1,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    },
    meta: rowToMeta({
      postId: row.metaPostId,
      kind: row.kind,
      sub: row.sub,
      state: row.state,
      data: row.data,
    }),
  }));
}

/** 某类信息的总条数（列表分页用） */
export async function countClassified(
  db: D1Database,
  options: { kind: ClassifiedKind; sub?: string | null; state?: string | null }
): Promise<number> {
  const conditions = [
    "m.kind = ?",
    "p.parentId IS NULL",
    "p.isDeleted = 0",
    "p.isArchived = 0",
    "p.visibility = 'public'",
  ];
  const binds: unknown[] = [options.kind];

  if (options.sub) {
    conditions.push("m.sub = ?");
    binds.push(options.sub);
  }
  if (options.state) {
    conditions.push("m.state = ?");
    binds.push(options.state);
  }

  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n
       FROM post_meta m
       JOIN post p ON p.id = m.postId
       WHERE ${conditions.join(" AND ")}`
    )
    .bind(...binds)
    .first<{ n: number }>();

  return Number(row?.n ?? 0);
}

/** 查一条分类信息的作者（状态切换鉴权用） */
export async function getClassifiedAuthor(
  db: D1Database,
  postId: string
): Promise<string | null> {
  const row = await db
    .prepare("SELECT authorId FROM post WHERE id = ? AND isDeleted = 0")
    .bind(postId)
    .first<{ authorId: string }>();
  return row?.authorId ?? null;
}

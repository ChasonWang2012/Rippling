/**
 * 工单数据访问层
 *
 * 底层表：ticket
 * 规则：普通用户只能看自己的工单，有 view_ticket 权限可看全部。
 *
 * 工单类型：
 *   - permission_request  权限申请
 *   - report              举报（帖子/评论/表白墙）
 *   - appeal              申诉（封禁等处罚）
 *   - verification        认证申请
 *   - block_create        创建板块申请
 *   - account_deletion    账号注销申请
 *   - timeline_submit     大事记提交审核
 */

import type { CurrentUser } from "../utils/permission";
import { can } from "../utils/permission";
import { PERM_VIEW_TICKET, PERM_HANDLE_TICKET } from "../shared/permissions";
import { generateUUID } from "../utils/uuid";
import { nowISO } from "../utils/time";

// ============================================================
//  类型定义
// ============================================================

/** 工单信息 */
export interface TicketInfo {
  id: string;
  type: string;
  title: string;
  content: string | null;
  status: string;
  submittedBy: string;
  assignedTo: string | null;
  result: string | null;
  /** 举报目标类型（post / comment / confession） */
  targetType: string | null;
  /** 举报目标 ID */
  targetId: string | null;
  /** 扩展信息（JSON 字符串，如 eventDate） */
  extraData: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 创建工单的输入参数 */
export interface CreateTicketData {
  type: string;
  title: string;
  content: string;
  submittedBy: string;
  targetType?: string | null;
  targetId?: string | null;
  /** 扩展信息对象，写入时序列化为 JSON */
  extraData?: Record<string, unknown> | null;
}

/** ticket 表行结构（内部复用） */
interface TicketRow {
  id: string;
  type: string;
  title: string;
  content: string | null;
  status: string;
  submittedBy: string;
  assignedTo: string | null;
  result: string | null;
  targetType: string | null;
  targetId: string | null;
  extraData: string | null;
  createdAt: string;
  updatedAt: string;
}

// ============================================================
//  写入函数
// ============================================================

/**
 * 创建工单
 *
 * @returns 新工单 ID
 */
export async function createTicket(
  db: D1Database,
  data: CreateTicketData
): Promise<string> {
  const id = generateUUID();
  const now = nowISO();

  await db
    .prepare(
      `INSERT INTO ticket (id, type, title, content, status, submittedBy, targetType, targetId, extraData, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      data.type,
      data.title,
      data.content,
      data.submittedBy,
      data.targetType ?? null,
      data.targetId ?? null,
      data.extraData ? JSON.stringify(data.extraData) : null,
      now,
      now
    )
    .run();

  return id;
}

// ============================================================
//  查询函数
// ============================================================

/**
 * 列出工单
 *
 * 普通用户只能看自己的；有 view_ticket 权限可看全部。
 */
export async function listTickets(
  db: D1Database,
  user: CurrentUser | null,
  status: string | null,
  limit: number,
  offset: number
): Promise<TicketInfo[]> {
  if (!user) return [];

  const hasViewAll = can(user, PERM_VIEW_TICKET);

  let sql: string;
  let params: unknown[];

  if (hasViewAll) {
    // 管理员：可看全部
    if (status) {
      sql = `SELECT * FROM ticket WHERE status = ? ORDER BY createdAt DESC LIMIT ? OFFSET ?`;
      params = [status, limit, offset];
    } else {
      sql = `SELECT * FROM ticket ORDER BY createdAt DESC LIMIT ? OFFSET ?`;
      params = [limit, offset];
    }
  } else {
    // 普通用户：只看自己的
    if (status) {
      sql = `SELECT * FROM ticket WHERE submittedBy = ? AND status = ? ORDER BY createdAt DESC LIMIT ? OFFSET ?`;
      params = [user.id, status, limit, offset];
    } else {
      sql = `SELECT * FROM ticket WHERE submittedBy = ? ORDER BY createdAt DESC LIMIT ? OFFSET ?`;
      params = [user.id, limit, offset];
    }
  }

  const rows = await db.prepare(sql).bind(...params).all<TicketRow>();

  return rows.results;
}

/**
 * 按类型列出工单（管理视图）
 *
 * 供管理员按工单类型筛选，可按 status 过滤（null 表示全部）。
 */
export async function listTicketsByType(
  db: D1Database,
  type: string,
  status: string | null,
  limit: number,
  offset: number
): Promise<TicketInfo[]> {
  let sql: string;
  let params: unknown[];

  if (status) {
    sql = `SELECT * FROM ticket WHERE type = ? AND status = ? ORDER BY createdAt DESC LIMIT ? OFFSET ?`;
    params = [type, status, limit, offset];
  } else {
    sql = `SELECT * FROM ticket WHERE type = ? ORDER BY createdAt DESC LIMIT ? OFFSET ?`;
    params = [type, limit, offset];
  }

  const rows = await db.prepare(sql).bind(...params).all<TicketRow>();

  return rows.results;
}

/**
 * 列出某用户自己提交的工单
 *
 * 按 createdAt 倒序。
 */
export async function getMyTickets(
  db: D1Database,
  userId: string,
  limit: number,
  offset: number
): Promise<TicketInfo[]> {
  const rows = await db
    .prepare(
      `SELECT * FROM ticket WHERE submittedBy = ? ORDER BY createdAt DESC LIMIT ? OFFSET ?`
    )
    .bind(userId, limit, offset)
    .all<TicketRow>();

  return rows.results;
}

/**
 * 获取用户最近一条认证工单
 *
 * 用于前端"申请认证"入口的智能跳转：
 * - 已通过：跳转工单详情
 * - 审核中：提示等待
 * - 被拒绝：跳转创建
 */
export async function getMyVerificationTicket(
  db: D1Database,
  userId: string
): Promise<TicketInfo | null> {
  const row = await db
    .prepare(
      `SELECT * FROM ticket WHERE submittedBy = ? AND type = 'verification' ORDER BY createdAt DESC LIMIT 1`
    )
    .bind(userId)
    .first<TicketRow>();
  return row || null;
}

/**
 * 列出最近提交的工单（管理面板聚合信息用）
 *
 * 不做权限检查，由路由层确认 access_admin_panel 后调用。
 */
export async function getRecentTickets(
  db: D1Database,
  limit = 5
): Promise<TicketInfo[]> {
  const safeLimit = Math.min(Math.max(limit, 1), 20);

  const rows = await db
    .prepare(`SELECT * FROM ticket ORDER BY createdAt DESC LIMIT ?`)
    .bind(safeLimit)
    .all<TicketRow>();

  return rows.results;
}

/**
 * 获取单个工单
 *
 * 普通用户只能看自己的；有 view_ticket 权限可看任意工单。
 */
export async function getTicketById(
  db: D1Database,
  id: string,
  user: CurrentUser | null
): Promise<TicketInfo | null> {
  if (!user) return null;

  const row = await db
    .prepare("SELECT * FROM ticket WHERE id = ?")
    .bind(id)
    .first<TicketRow>();

  if (!row) return null;

  // 权限检查：本人或有 view_ticket 权限
  const isOwner = row.submittedBy === user.id;
  const hasViewAll = can(user, PERM_VIEW_TICKET);

  if (!isOwner && !hasViewAll) return null;

  return row;
}

/**
 * 更新工单状态
 *
 * 需要 handle_ticket 权限。assignedTo 记录处理人。
 *
 * @returns false 表示无权限或工单不存在
 */
export async function updateTicketStatus(
  db: D1Database,
  id: string,
  status: string,
  result: string | null,
  assignedTo: string,
  user: CurrentUser | null
): Promise<boolean> {
  if (!can(user, PERM_HANDLE_TICKET)) return false;
  if (!user) return false;

  const exists = await db
    .prepare("SELECT id FROM ticket WHERE id = ?")
    .bind(id)
    .first();

  if (!exists) return false;

  const now = nowISO();

  await db
    .prepare("UPDATE ticket SET status = ?, result = ?, assignedTo = ?, updatedAt = ? WHERE id = ?")
    .bind(status, result, assignedTo, now, id)
    .run();

  return true;
}


// ============================================================
//  举报待办队列（管理面板「待办」Tab）
// ============================================================

/** 待处理举报的一条 */
export interface ReportQueueItem {
  id: string;
  /** 举报理由（工单标题） */
  title: string;
  /** 补充说明 */
  reason: string | null;
  status: string;
  targetType: string | null;
  targetId: string | null;
  /** 被举报内容摘要（截断后的纯文本） */
  targetExcerpt: string | null;
  /** 被举报内容作者 */
  targetAuthorId: string | null;
  targetAuthorName: string | null;
  /** 被举报内容是否还在（已被删除 / 不存在 → false） */
  targetAlive: boolean;
  /** 举报人 */
  reporterId: string;
  reporterName: string | null;
  createdAt: string;
}

/**
 * 待处理举报队列
 *
 * 只取 status = open 的 report 工单，顺带把被举报内容的摘要和作者带出来：
 * 管理员在列表里就能判断该不该点进去，不用一条条打开详情。
 *
 * 被举报内容可能已被作者自己删掉，此时 targetAlive = false，
 * 列表仍然展示（举报记录本身有留存价值），只是标注「内容已删除」。
 */
export async function listReportQueue(
  db: D1Database,
  limit: number
): Promise<ReportQueueItem[]> {
  const rows = await db
    .prepare(
      `SELECT t.id, t.title, t.content, t.status, t.targetType, t.targetId, t.createdAt,
              t.submittedBy AS reporterId, rp.username AS reporterName,
              COALESCE(p.content, cf.content) AS targetContent,
              COALESCE(p.authorId, cf.authorId) AS targetAuthorId,
              ap.username AS targetAuthorName,
              CASE
                WHEN p.id IS NOT NULL THEN p.isDeleted
                WHEN cf.id IS NOT NULL THEN cf.isDeleted
                ELSE 1
              END AS targetDeleted
       FROM ticket t
       LEFT JOIN post p ON t.targetType IN ('post', 'comment') AND p.id = t.targetId
       LEFT JOIN confession cf ON t.targetType = 'confession' AND cf.id = t.targetId
       LEFT JOIN user_profile rp ON rp.userId = t.submittedBy
       LEFT JOIN user_profile ap ON ap.userId = COALESCE(p.authorId, cf.authorId)
       WHERE t.type = 'report' AND t.status = 'open'
       ORDER BY t.createdAt ASC
       LIMIT ?`
    )
    .bind(limit)
    .all<{
      id: string;
      title: string;
      content: string | null;
      status: string;
      targetType: string | null;
      targetId: string | null;
      createdAt: string;
      reporterId: string;
      reporterName: string | null;
      targetContent: string | null;
      targetAuthorId: string | null;
      targetAuthorName: string | null;
      targetDeleted: number | null;
    }>();

  return rows.results.map((row) => ({
    id: row.id,
    title: row.title,
    reason: row.content,
    status: row.status,
    targetType: row.targetType,
    targetId: row.targetId,
    targetExcerpt: row.targetContent
      ? row.targetContent.replace(/\s+/g, " ").slice(0, 120)
      : null,
    targetAuthorId: row.targetAuthorId,
    targetAuthorName: row.targetAuthorName,
    targetAlive: row.targetDeleted !== 1,
    reporterId: row.reporterId,
    reporterName: row.reporterName,
    createdAt: row.createdAt,
  }));
}

/** 待处理举报总数（面板角标用） */
export async function countOpenReports(db: D1Database): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM ticket WHERE type = 'report' AND status = 'open'")
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

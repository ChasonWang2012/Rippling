/**
 * @ 提醒数据层
 *
 * 职责：把正文里的 `@用户名` 落成一条通知。
 * 查人与去重都在这里，路由层只管调用。
 *
 * 防骚扰约定：
 *   - 一次最多提醒 MENTION_LIMIT 人（utils/mention.ts）
 *   - 不提醒自己
 *   - 不重复提醒「已经被评论通知覆盖」的人（父级作者），避免一次评论两条通知
 *   - 已注销账号不提醒
 */

import { createNotification } from "./notification";
import { extractMentionNames, MENTION_LIMIT } from "../utils/mention";

/** 被 @ 到的用户 */
export interface MentionTarget {
  userId: string;
  username: string;
}

/**
 * 用户名 → 用户
 *
 * 用 IN 一次查完，不逐个查（一条评论最多 5 次 @，逐个查就是 5 次往返）。
 */
export async function resolveMentionTargets(
  db: D1Database,
  names: string[]
): Promise<MentionTarget[]> {
  if (names.length === 0) return [];

  const placeholders = names.map(() => "?").join(", ");
  const rows = await db
    .prepare(
      `SELECT userId, username
       FROM user_profile
       WHERE isDeactivated = 0
         AND LOWER(username) IN (${placeholders})`
    )
    .bind(...names.map((n) => n.toLowerCase()))
    .all<{ userId: string; username: string }>();

  const seen = new Set<string>();
  const targets: MentionTarget[] = [];

  for (const row of rows.results) {
    if (seen.has(row.userId)) continue;
    seen.add(row.userId);
    targets.push({ userId: row.userId, username: row.username });
  }

  return targets;
}

/** @ 提醒的写入参数 */
export interface NotifyMentionsOptions {
  /** 正文（含 @） */
  content: string;
  /** 谁发的 */
  fromUserId: string;
  /** 通知文案里的称呼（匿名发布时传「匿名用户」） */
  fromName: string;
  /** 跳转目标类型：帖子 / 评论 */
  targetType: "post" | "comment" | "timeline";
  /** 跳转目标 ID（一般是刚创建的那条内容本身） */
  targetId: string;
  /** 通知文案里的位置词，如「帖子」「评论」 */
  targetLabel: string;
  /** 已经收到过通知的人（父级作者 / 自己），不再重复提醒 */
  excludeUserIds?: string[];
}

/**
 * 解析正文里的 @ 并逐人写通知
 *
 * @returns 实际写入的通知条数（0 表示没人被 @ 或都被排除）
 */
export async function notifyMentions(
  db: D1Database,
  options: NotifyMentionsOptions
): Promise<number> {
  const names = extractMentionNames(options.content, MENTION_LIMIT);
  if (names.length === 0) return 0;

  const targets = await resolveMentionTargets(db, names);
  if (targets.length === 0) return 0;

  const exclude = new Set<string>([options.fromUserId, ...(options.excludeUserIds ?? [])]);
  const pending = targets.filter((t) => !exclude.has(t.userId));
  if (pending.length === 0) return 0;

  // 通知是「锦上添花」，单条失败不该让发帖/评论整体失败
  let created = 0;
  for (const target of pending) {
    try {
      await createNotification(db, {
        userId: target.userId,
        type: "mention",
        targetType: options.targetType,
        targetId: options.targetId,
        content: `${options.fromName} 在${options.targetLabel}里提到了你`,
      });
      created += 1;
    } catch (err) {
      console.error("[mention] 写通知失败:", target.userId, err);
    }
  }

  return created;
}

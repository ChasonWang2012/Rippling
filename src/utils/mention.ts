/**
 * @ 提醒解析
 *
 * 约定：正文里的 `@用户名` 视为一次提醒（不含空格，1~20 字，
 * 允许中英文、数字、下划线）。Markdown 里 `@` 不是语法字符，不会被解析器吞掉，
 * 所以前端原样显示、后端原样解析，不需要额外标记。
 *
 * 只负责「从文本里抠出名字」，落库与查人放在 db/mention.ts。
 */

/** 一次正文里最多提醒几个人（防止刷屏：一条评论 @ 全班） */
export const MENTION_LIMIT = 5;

/** 用户名长度上限（与 user_profile.username 的校验保持一致） */
const NAME_MAX = 20;

/**
 * 匹配 `@名字`
 *
 * 用「前一字符不能是字母数字」来排除邮箱（a@b.com）与网址里的 @，
 * 但允许 @ 出现在行首、空格后、标点后。
 */
const MENTION_RE = new RegExp(`(?<![A-Za-z0-9._%+-])@([A-Za-z0-9_\\u4e00-\\u9fa5]{1,${NAME_MAX}})`, "g");

/**
 * 从正文中提取被 @ 的用户名（去重、保序、限流）
 *
 * 大小写不敏感去重：@Zhang 与 @zhang 视为同一人，只提醒一次。
 */
export function extractMentionNames(content: string, limit = MENTION_LIMIT): string[] {
  if (!content || !content.includes("@")) return [];

  const names: string[] = [];
  const seen = new Set<string>();

  for (const match of content.matchAll(MENTION_RE)) {
    const name = match[1];
    if (!name) continue;

    const key = name.toLowerCase();
    if (seen.has(key)) continue;

    seen.add(key);
    names.push(name);

    if (names.length >= limit) break;
  }

  return names;
}

/**
 * @ 联想（输入框里打 @ 弹候选用户名）
 *
 * 评论框和发帖正文都用这套逻辑，避免两边各写一份正则。
 *
 * 触发规则：光标前形如 「行首 / 空格 / 左括号 + @ + 若干用户名允许字符」。
 * 只做前缀联想（服务端 LIKE 'q%'），所以候选能预测、请求也快。
 */

import { nextTick, ref, type Ref } from "vue";
import { searchMentionCandidates } from "../api/user";
import type { MentionCandidate } from "../types";

/** 输入框里 @ 后面允许的字符（与后端 utils/mention.ts 保持一致） */
const NAME_CHARS = "A-Za-z0-9_\\u4e00-\\u9fa5";

/** 光标前是否刚好停在一个未完成的 @ 上 */
const TRIGGER_RE = new RegExp(`(?:^|[\\s(（，,、])@([${NAME_CHARS}]{0,20})$`);

/** 联想请求的防抖时长（毫秒） */
const DEBOUNCE_MS = 180;

/**
 * @param content  输入框绑定的文本
 * @param textarea 输入框元素（用来读光标 / 回填光标）
 */
export function useMentionSuggest(
  content: Ref<string>,
  textarea: Ref<HTMLTextAreaElement | null>
) {
  /** 下拉是否展开 */
  const open = ref(false);
  const items = ref<MentionCandidate[]>([]);
  /** 键盘高亮的候选下标 */
  const active = ref(0);

  /** `@` 在文本中的位置（-1 表示没有进行中的联想） */
  let mentionStart = -1;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** 自增序号：只认最后一次请求的结果，防止慢响应覆盖新输入 */
  let seq = 0;

  function close(): void {
    open.value = false;
    items.value = [];
    active.value = 0;
    mentionStart = -1;
  }

  async function search(query: string): Promise<void> {
    if (!query) {
      // 只打了个 @：不请求，避免把全站用户名吐出来
      items.value = [];
      open.value = false;
      return;
    }

    const current = ++seq;
    try {
      const result = await searchMentionCandidates(query);
      if (current !== seq) return;
      items.value = result;
      active.value = 0;
      // 没搜到人就把下拉收起来，不留一个空框
      open.value = result.length > 0;
    } catch {
      if (current === seq) close();
    }
  }

  /** 输入 / 点击时调用：判断要不要弹联想 */
  function detect(): void {
    const el = textarea.value;
    if (!el) return;

    const caret = el.selectionStart ?? 0;
    const before = content.value.slice(0, caret);
    const match = before.match(TRIGGER_RE);

    if (!match) {
      close();
      return;
    }

    mentionStart = caret - match[1].length - 1;
    const query = match[1];

    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void search(query), DEBOUNCE_MS);
  }

  /** 选中某个候选：把 `@名字 ` 写回去 */
  function pick(item: MentionCandidate): void {
    const el = textarea.value;
    const caret = el?.selectionStart ?? content.value.length;
    const start = mentionStart >= 0 ? mentionStart : caret;

    const inserted = `@${item.username} `;
    content.value = content.value.slice(0, start) + inserted + content.value.slice(caret);

    close();

    const next = start + inserted.length;
    void nextTick(() => {
      el?.focus();
      el?.setSelectionRange(next, next);
    });
  }

  /**
   * 键盘处理
   *
   * @returns true 表示已消费该按键（调用方不要再做自己的处理）
   */
  function onKeydown(event: KeyboardEvent): boolean {
    if (!open.value || items.value.length === 0) return false;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      active.value = (active.value + 1) % items.value.length;
      return true;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      active.value = (active.value - 1 + items.value.length) % items.value.length;
      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      pick(items.value[active.value]);
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return true;
    }

    return false;
  }

  return { open, items, active, detect, pick, close, onKeydown };
}

/**
 * 今日运势分享卡（Canvas 绘制）
 *
 * 为什么在前端画：
 *   Worker 里没有 Canvas，引入外部图片服务又要多一次请求和一份存储；
 *   运势数据本来就在前端手里，本地画完直接下载/分享最快，也不占服务器资源。
 *
 * 输出：720×1024 的竖版卡（按 2 倍像素绘制，手机上看不糊）。
 */

import type { FortuneGroup, FortuneItem } from "../api/checkin";

/** 画卡需要的全部数据 */
export interface FortuneCardData {
  /** 昵称（展示颜色用 nameColor） */
  username: string;
  nameColor: string;
  /** 吉凶名，如「小吉」 */
  levelName: string;
  group: FortuneGroup;
  /** 一句点评 */
  comment: string;
  /** 公历日期文案，如 2026年12月1日 */
  fullDate: string;
  /** 星期，如 周二 */
  week: string;
  /** 农历文案，如 十月十七 */
  lunarText: string;
  yi: FortuneItem[];
  ji: FortuneItem[];
  streak: number;
  activityPoints: number;
  /** 站点名与域名（底部水印） */
  siteName: string;
  siteUrl: string;
}

/** 卡片逻辑尺寸（实际像素按 SCALE 放大） */
const W = 720;
const H = 1024;
const SCALE = 2;

/** 中文字体栈（iOS / Android / Windows 都能落到黑体） */
const FONT = '-apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';

/** 按分组取背景渐变（浅色纸感，和站点深浅色主题解耦） */
function background(group: FortuneGroup): [string, string] {
  if (group === "good") return ["#FFF8F3", "#FFF1F2"];
  if (group === "bad") return ["#F8FAFC", "#EEF2F7"];
  return ["#F6FBF7", "#ECFDF5"];
}

/** 吉凶主色（和站内一致：吉红、中平绿、凶走深灰） */
function levelColor(group: FortuneGroup): string {
  if (group === "good") return "#DC2626";
  if (group === "bad") return "#334155";
  return "#16A34A";
}

/** 把一段文字按最大宽度折行（逐字折，中英文混排都不会溢出） */
function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const chars = Array.from(text);
  const lines: string[] = [];
  let line = "";

  for (const ch of chars) {
    const next = line + ch;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = ch;
      if (lines.length === maxLines) break;
    } else {
      line = next;
    }
  }

  if (lines.length < maxLines && line) lines.push(line);

  // 超出部分用省略号收尾，保证卡片排版不被动撑开
  if (lines.length === maxLines) {
    const last = lines[maxLines - 1];
    if (ctx.measureText(last).width > maxWidth - 16) {
      lines[maxLines - 1] = last.slice(0, Math.max(0, last.length - 1)) + "…";
    }
  }

  return lines;
}

/** 圆角矩形路径（避免依赖 roundRect 的兼容性差异） */
function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 一条宜 / 忌占用的大致高度（主词 + 最多两行点评） */
function measureItem(ctx: CanvasRenderingContext2D, item: FortuneItem, width: number): number {
  ctx.font = `400 21px ${FONT}`;
  const lines = wrapText(ctx, item.tip, width, 2).length;
  return 46 + lines * 32;
}

/**
 * 画一列「宜 / 忌」
 *
 * @param rowGap 两条之间额外撑开的距离（由调用方按剩余空间算好，避免下半张卡空白）
 * @returns 这一列实际占用的高度
 */
function drawColumn(
  ctx: CanvasRenderingContext2D,
  label: string,
  labelColor: string,
  items: FortuneItem[],
  x: number,
  y: number,
  width: number,
  rowGap: number
): number {
  ctx.textAlign = "left";

  // 列标题：宜 / 忌
  ctx.fillStyle = labelColor;
  ctx.font = `700 30px ${FONT}`;
  ctx.fillText(label, x, y);

  // 标题下的短线
  ctx.strokeStyle = labelColor;
  ctx.globalAlpha = 0.25;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y + 16);
  ctx.lineTo(x + width, y + 16);
  ctx.stroke();
  ctx.globalAlpha = 1;

  let cursor = y + 62;

  for (const item of items) {
    // 主词
    ctx.fillStyle = "#0F172A";
    ctx.font = `700 34px ${FONT}`;
    ctx.fillText(item.name, x, cursor);
    cursor += 46;

    // 点评（最多两行）
    ctx.fillStyle = "#94A3B8";
    ctx.font = `400 21px ${FONT}`;
    for (const line of wrapText(ctx, item.tip, width, 2)) {
      ctx.fillText(line, x, cursor);
      cursor += 32;
    }

    cursor += rowGap;
  }

  return cursor - y - rowGap;
}
/**
 * 画好整张卡并返回 canvas
 *
 * @param data 运势数据
 * @param siteName 站点名（如「莲花中学」）
 */
export function renderFortuneCard(data: FortuneCardData): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;

  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.scale(SCALE, SCALE);

  // --- 背景 ---
  const [from, to] = background(data.group);
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, from);
  bg.addColorStop(1, to);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // 外框
  ctx.strokeStyle = "rgba(15, 23, 42, 0.08)";
  ctx.lineWidth = 2;
  roundRect(ctx, 24, 24, W - 48, H - 48, 28);
  ctx.stroke();

  const pad = 64;

  // --- 顶部：昵称 + 连签 ---
  ctx.textAlign = "left";
  ctx.fillStyle = data.nameColor || "#0F172A";
  ctx.font = `700 28px ${FONT}`;
  ctx.fillText(data.username, pad, 92);

  ctx.textAlign = "right";
  ctx.fillStyle = "#94A3B8";
  ctx.font = `500 22px ${FONT}`;
  ctx.fillText(`连签 ${data.streak} 天`, W - pad, 92);

  // --- 日期行 ---
  ctx.textAlign = "left";
  ctx.fillStyle = "#94A3B8";
  ctx.font = `400 22px ${FONT}`;
  ctx.fillText(`${data.fullDate} ${data.week} · ${data.lunarText}`, pad, 134);

  // --- 吉凶大标题 ---
  ctx.textAlign = "center";
  ctx.fillStyle = levelColor(data.group);
  ctx.font = `700 92px ${FONT}`;
  ctx.fillText(`§ ${data.levelName} §`, W / 2, 292);

  // --- 点评 ---
  ctx.fillStyle = "#475569";
  ctx.font = `400 24px ${FONT}`;
  let commentY = 352;
  for (const line of wrapText(ctx, data.comment, W - pad * 2, 2)) {
    ctx.fillText(line, W / 2, commentY);
    commentY += 38;
  }

  // --- 分隔线 ---
  ctx.strokeStyle = "rgba(15, 23, 42, 0.08)";
  ctx.lineWidth = 2;
  const dividerY = commentY + 8;
  ctx.beginPath();
  ctx.moveTo(pad, dividerY);
  ctx.lineTo(W - pad, dividerY);
  ctx.stroke();

  // --- 背景水印字（吉/平/凶），把下半张卡的空白填得有意境一点 ---
  const mark = data.group === "good" ? "吉" : data.group === "bad" ? "凶" : "平";
  ctx.save();
  ctx.globalAlpha = 0.05;
  ctx.fillStyle = levelColor(data.group);
  ctx.textAlign = "center";
  ctx.font = `700 420px ${FONT}`;
  ctx.fillText(mark, W / 2, H - 210);
  ctx.restore();

  // --- 宜忌两列 ---
  const colWidth = (W - pad * 2 - 48) / 2;
  const regionTop = dividerY + 64;
  // 页面底部预留水印区，宜忌在剩余空间里纵向居中，行距按余量撑开
  const regionBottom = H - 220;

  const maxItems = Math.max(data.yi.length, data.ji.length);
  const baseHeight = Math.max(
    data.yi.reduce((sum, item) => sum + measureItem(ctx, item, colWidth), 0),
    data.ji.reduce((sum, item) => sum + measureItem(ctx, item, colWidth), 0)
  ) + 62;

  // 每条之间最多多撑 64px，撑不满就整体居中，不会拉成一盘散沙
  const spare = Math.max(0, regionBottom - regionTop - baseHeight);
  const rowGap = Math.min(64, Math.floor(spare / Math.max(1, maxItems)));
  const usedHeight = baseHeight + rowGap * Math.max(0, maxItems - 1);
  const colTop = regionTop + Math.max(0, (regionBottom - regionTop - usedHeight) / 2) + 40;

  drawColumn(ctx, "宜", "#DC2626", data.yi, pad, colTop, colWidth, rowGap);
  drawColumn(ctx, "忌", "#64748B", data.ji, pad + colWidth + 48, colTop, colWidth, rowGap);

  // --- 底部水印 ---
  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(15, 23, 42, 0.32)";
  ctx.font = `500 20px ${FONT}`;
  ctx.fillText(data.siteName, W / 2, H - 96);

  ctx.fillStyle = "rgba(15, 23, 42, 0.22)";
  ctx.font = `400 18px ${FONT}`;
  ctx.fillText(data.siteUrl, W / 2, H - 64);

  return canvas;
}

/** 导出 PNG（分享用） */
export function fortuneCardToBlob(data: FortuneCardData): Promise<Blob | null> {
  const canvas = renderFortuneCard(data);
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/png", 0.95);
  });
}

/** 导出 dataURL（弹窗里直接当图片预览） */
export function fortuneCardToDataUrl(data: FortuneCardData): string {
  return renderFortuneCard(data).toDataURL("image/png");
}

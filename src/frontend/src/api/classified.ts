/**
 * 分类信息 API（/api/classified）
 *
 * 失物招领与二手市场共用一套接口，靠 kind 区分。
 * 详情页直接复用 /post/:id（帖子详情会附带 classified 字段）。
 */

import { apiGet, apiPost } from "./client";
import type { ClassifiedItem, ClassifiedKind, MarketCondition } from "../types";

/** 列表筛选参数 */
export interface ClassifiedListParams {
  kind: ClassifiedKind;
  /** 失物招领：lost / found（不传 = 全部） */
  sub?: string;
  /** 状态（不传 = 全部） */
  state?: string;
  limit?: number;
  offset?: number;
}

/** 列表返回 */
export interface ClassifiedListResult {
  items: ClassifiedItem[];
  total: number;
}

/** 列表 */
export function getClassifiedList(params: ClassifiedListParams): Promise<ClassifiedListResult> {
  return apiGet<ClassifiedListResult>("/api/classified", {
    params: {
      kind: params.kind,
      sub: params.sub,
      state: params.state,
      limit: params.limit ?? 20,
      offset: params.offset ?? 0,
    },
  });
}

/** 发布参数 */
export interface CreateClassifiedInput {
  kind: ClassifiedKind;
  /** 物品 / 商品名 */
  title: string;
  /** 详细描述（可不填） */
  content?: string;
  /** 失物招领：lost / found */
  sub?: string;
  /** 失物招领：地点 */
  place?: string;
  /** 失物招领：日期 YYYY-MM-DD */
  happenedAt?: string;
  /** 联系方式（两类共用） */
  contact?: string;
  /** 封面图地址（两类共用） */
  cover?: string;
  /** 二手：价格 */
  price?: number;
  /** 二手：成色 */
  condition?: MarketCondition;
  /** 图形验证码（与发帖同一套） */
  captchaToken?: string;
  captchaAnswer?: string;
}

/** 发布（返回新帖 ID，可直接跳 /post/:id） */
export function createClassified(input: CreateClassifiedInput): Promise<{ id: string }> {
  return apiPost<{ id: string }>("/api/classified", input);
}

/** 切换状态（进行中 ↔ 已解决 / 在售 ↔ 已售） */
export function setClassifiedState(
  postId: string,
  state: string
): Promise<{ postId: string; state: string }> {
  return apiPost<{ postId: string; state: string }>("/api/classified/state", { postId, state });
}

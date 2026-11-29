/**
 * 每日运势（参考洛谷「每日一签」）
 *
 * 设计要点：
 *   1. **确定性**：同一个人在同一天，无论刷新多少次、换设备打开，结果必须一致。
 *      所以用 hash(userId + date) 生成伪随机种子，而不是 Math.random()。
 *   2. **服务端生成**：前端拿到的就是最终结果，改不了「今天是大吉」。
 *   3. 七档运势 + 两条宜 + 两忌，宜/忌从各 100 条里抽，且互不重复。
 *
 * 颜色约定（用户要求）：
 *   凶（大凶/凶/小凶）→ 黑
 *   中平            → 绿
 *   吉（小吉/中吉/大吉）→ 红
 */

// ============================================================
//  运势档位
// ============================================================

/** 运势分组：决定颜色 */
export type FortuneGroup = "bad" | "neutral" | "good";

/** 一档运势 */
export interface FortuneLevel {
  /** 稳定标识，写库用 */
  key: string;
  /** 展示名 */
  name: string;
  /** 档位 0-6（越大越好） */
  tier: number;
  /** 分组（决定颜色） */
  group: FortuneGroup;
  /** 抽中权重 */
  weight: number;
  /** 批语 */
  comment: string;
}

/** 七档运势（权重合计 100） */
export const FORTUNE_LEVELS: readonly FortuneLevel[] = [
  {
    key: "da_xiong",
    name: "大凶",
    tier: 0,
    group: "bad",
    weight: 3,
    comment: "诸事不宜，今天能不出门就不出门。",
  },
  {
    key: "xiong",
    name: "凶",
    tier: 1,
    group: "bad",
    weight: 7,
    comment: "有点背，重要的事往后挪一挪。",
  },
  {
    key: "xiao_xiong",
    name: "小凶",
    tier: 2,
    group: "bad",
    weight: 12,
    comment: "略有小坎，绕开就好，别硬碰。",
  },
  {
    key: "zhong_ping",
    name: "中平",
    tier: 3,
    group: "neutral",
    weight: 34,
    comment: "平平淡淡才是真，按计划走就行。",
  },
  {
    key: "xiao_ji",
    name: "小吉",
    tier: 4,
    group: "good",
    weight: 24,
    comment: "有小惊喜，留意一下身边的人和事。",
  },
  {
    key: "zhong_ji",
    name: "中吉",
    tier: 5,
    group: "good",
    weight: 15,
    comment: "顺风顺水，适合把拖了很久的事推进。",
  },
  {
    key: "da_ji",
    name: "大吉",
    tier: 6,
    group: "good",
    weight: 5,
    comment: "今天你是天选之人，冲就完了。",
  },
] as const;

/** 分组 → 颜色（凶黑 / 中平绿 / 吉红，跟随用户约定） */
export const FORTUNE_COLORS: Record<FortuneGroup, string> = {
  bad: "#111827",
  neutral: "#16A34A",
  good: "#DC2626",
};

/** 运势档位颜色 */
export function fortuneColor(group: FortuneGroup): string {
  return FORTUNE_COLORS[group] ?? FORTUNE_COLORS.neutral;
}

// ============================================================
//  宜 / 忌 词库（各 100 条）
// ============================================================

/** 宜 */
export const YI_POOL: readonly string[] = [
  "早起",
  "早睡",
  "刷题",
  "背单词",
  "整理笔记",
  "预习",
  "复习",
  "交作业",
  "问老师",
  "泡图书馆",
  "跑步",
  "打球",
  "散步",
  "晒太阳",
  "喝热水",
  "喝奶茶",
  "吃水果",
  "按时吃饭",
  "午睡",
  "冥想",
  "听歌",
  "看番",
  "读闲书",
  "写日记",
  "拍照",
  "画画",
  "练字",
  "写代码",
  "调 bug",
  "重构",
  "写注释",
  "备份代码",
  "提交代码",
  "做计划",
  "列清单",
  "收拾书桌",
  "洗衣服",
  "剪头发",
  "换头像",
  "给朋友留言",
  "陪家人聊天",
  "向老师问好",
  "帮同学讲题",
  "参加社团",
  "报名比赛",
  "上台发言",
  "举手回答",
  "主动认错",
  "说谢谢",
  "说对不起",
  "夸夸别人",
  "点赞",
  "收藏好帖",
  "关注大佬",
  "逛表白墙",
  "发一条动态",
  "评论互动",
  "回答问题",
  "整理收藏夹",
  "清空回收站",
  "卸载没用的 App",
  "关掉通知",
  "早关手机",
  "断网一小时",
  "深呼吸",
  "拉伸",
  "做眼保健操",
  "洗个热水澡",
  "换床单",
  "整理书包",
  "检查作业",
  "定闹钟",
  "提前十分钟",
  "走楼梯",
  "骑车上学",
  "记路名",
  "数星星",
  "看云",
  "听雨",
  "吹风",
  "喂流浪猫",
  "浇花",
  "打扫教室",
  "擦黑板",
  "帮值日",
  "借书还书",
  "背古诗",
  "练口语",
  "算一道题",
  "复盘错题",
  "问一个为什么",
  "试新方法",
  "承认不会",
  "从头再来",
  "慢一点",
  "早点出门",
  "带伞",
  "带水杯",
  "微笑",
  "相信自己",
] as const;

/** 忌 */
export const JI_POOL: readonly string[] = [
  "熬夜",
  "赖床",
  "拖延",
  "抄作业",
  "临时抱佛脚",
  "考前翻新书",
  "通宵打游戏",
  "上课走神",
  "上课睡觉",
  "上课玩手机",
  "刷短视频",
  "无限下拉",
  "乱立 flag",
  "三分钟热度",
  "半途而废",
  "钻牛角尖",
  "死磕一个 bug",
  "不写注释",
  "直接改线上",
  "删库",
  "强推 force push",
  "忘记备份",
  "把密码写在纸上",
  "借号给别人",
  "点陌生链接",
  "信天上掉馅饼",
  "冲动消费",
  "手滑下单",
  "点外卖",
  "吃太辣",
  "空腹喝咖啡",
  "冰饮续命",
  "暴饮暴食",
  "吃夜宵",
  "边吃边跑",
  "久坐不动",
  "翘体育课",
  "逃课",
  "迟到",
  "忘带作业",
  "忘带校卡",
  "丢三落四",
  "借钱不还",
  "传闲话",
  "背后议论",
  "起外号",
  "发脾气",
  "顶撞老师",
  "和父母吵架",
  "冷战",
  "内耗",
  "自我否定",
  "和别人比较",
  "攀比",
  "玻璃心",
  "阴阳怪气",
  "刷屏",
  "抬杠",
  "张口就杠",
  "说脏话",
  "造谣",
  "传谣",
  "抄答案",
  "作弊",
  "找人代写",
  "违规电器",
  "翻墙外出",
  "攀爬栏杆",
  "楼道追逐",
  "上课吃零食",
  "乱扔垃圾",
  "刻桌子",
  "涂鸦墙壁",
  "熄灯后讲话",
  "半夜洗头",
  "湿着头发睡觉",
  "蒙头睡",
  "熬夜看番",
  "追剧到天亮",
  "通宵复习",
  "考前焦虑",
  "考前对答案",
  "考后对答案",
  "纠结分数",
  "反复刷新",
  "刷到凌晨",
  "深夜 emo",
  "深夜下单",
  "深夜发长消息",
  "已读不回",
  "突然表白",
  "冲动表白",
  "反复横跳",
  "半夜改需求",
  "拍脑袋决定",
  "一心多用",
  "边写作业边看剧",
  "边走路边看手机",
  "硬撑",
  "明日复明日",
] as const;

// ============================================================
//  伪随机
// ============================================================

/** 字符串 → 32 位种子（xmur3） */
function hashSeed(str: string): number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i += 1) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

/** mulberry32：小而稳的 PRNG，返回 [0,1) */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 从数组里不重复地抽 n 个（Fisher-Yates 部分洗牌） */
function pickDistinct(pool: readonly string[], n: number, rnd: () => number): string[] {
  const arr = pool.slice();
  const out: string[] = [];
  const count = Math.min(n, arr.length);
  for (let i = 0; i < count; i += 1) {
    const j = i + Math.floor(rnd() * (arr.length - i));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
    out.push(arr[i]);
  }
  return out;
}

// ============================================================
//  抽签
// ============================================================

/** 一条完整运势 */
export interface DailyFortune {
  /** 日期 YYYY-MM-DD（北京时间） */
  date: string;
  /** 档位（0-6） */
  tier: number;
  /** 档位稳定标识 */
  levelKey: string;
  /** 展示名，如「中吉」 */
  levelName: string;
  /** 分组 */
  group: FortuneGroup;
  /** 颜色 */
  color: string;
  /** 批语 */
  comment: string;
  /** 两条宜 */
  yi: string[];
  /** 两忌 */
  ji: string[];
}

/** 按权重抽一档 */
function drawLevel(rnd: () => number): FortuneLevel {
  const total = FORTUNE_LEVELS.reduce((sum, lv) => sum + lv.weight, 0);
  let roll = rnd() * total;
  for (const lv of FORTUNE_LEVELS) {
    roll -= lv.weight;
    if (roll < 0) return lv;
  }
  return FORTUNE_LEVELS[FORTUNE_LEVELS.length - 1];
}

/**
 * 生成某人某天的运势
 *
 * @param userId 用户 ID（游客可传 `guest:<ip>` 之类的稳定标识）
 * @param date   YYYY-MM-DD
 */
export function drawFortune(userId: string, date: string): DailyFortune {
  // 加固定盐，避免与其它用同类 hash 的地方撞种子
  const rnd = mulberry32(hashSeed(`fortune|${userId}|${date}`));
  const level = drawLevel(rnd);
  const yi = pickDistinct(YI_POOL, 2, rnd);
  const ji = pickDistinct(JI_POOL, 2, rnd);

  return {
    date,
    tier: level.tier,
    levelKey: level.key,
    levelName: level.name,
    group: level.group,
    color: fortuneColor(level.group),
    comment: level.comment,
    yi,
    ji,
  };
}

/** 按 key 找回档位（写库后读回时用） */
export function findFortuneLevel(key: string): FortuneLevel | null {
  return FORTUNE_LEVELS.find((lv) => lv.key === key) ?? null;
}

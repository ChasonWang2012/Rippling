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

/** 一条宜 / 忌 */
export interface FortuneItem {
  /** 主词，如「开电脑」 */
  name: string;
  /** 一句点评，如「电脑的状态也很好」 */
  tip: string;
}

/** 宜（100 条） */
export const YI_POOL: readonly FortuneItem[] = [
  { name: "早起", tip: "一天突然变长了" },
  { name: "早睡", tip: "明天的你会谢谢今晚的你" },
  { name: "刷题", tip: "手感是刷出来的" },
  { name: "背单词", tip: "记不住就先混个脸熟" },
  { name: "整理笔记", tip: "乱笔记等于没笔记" },
  { name: "预习", tip: "上课能听懂一半" },
  { name: "复习", tip: "老知识也会过期" },
  { name: "交作业", tip: "别等课代表来催" },
  { name: "问老师", tip: "老师其实很乐意讲" },
  { name: "泡图书馆", tip: "空调和专注都是免费的" },
  { name: "跑步", tip: "跑到喘就对了" },
  { name: "打球", tip: "输赢都算运动" },
  { name: "散步", tip: "走着走着就想通了" },
  { name: "晒太阳", tip: "免费补钙还补心情" },
  { name: "喝热水", tip: "万能，信一次" },
  { name: "喝奶茶", tip: "少糖也算养生" },
  { name: "吃水果", tip: "比薯片体面" },
  { name: "按时吃饭", tip: "胃不记账，但它记得" },
  { name: "午睡", tip: "二十分钟换一下午" },
  { name: "冥想", tip: "什么都不想也是本事" },
  { name: "听歌", tip: "音量别超过耳朵的极限" },
  { name: "看番", tip: "一集就好，说好了" },
  { name: "读闲书", tip: "无用之书最养人" },
  { name: "写日记", tip: "今天值得一行字" },
  { name: "拍照", tip: "留住此刻的光" },
  { name: "画画", tip: "画歪了也是风格" },
  { name: "练字", tip: "字好看的人运气不差" },
  { name: "写代码", tip: "让它先跑起来" },
  { name: "调 bug", tip: "报错信息里藏着答案" },
  { name: "重构", tip: "先跑通，再变美" },
  { name: "写注释", tip: "三个月后的你会哭" },
  { name: "备份代码", tip: "一秒钟买平安" },
  { name: "提交代码", tip: "别攒一大坨再推" },
  { name: "做计划", tip: "写下来才算数" },
  { name: "列清单", tip: "划掉一条爽一次" },
  { name: "收拾书桌", tip: "桌面清爽脑子也清爽" },
  { name: "洗衣服", tip: "别等没得穿" },
  { name: "剪头发", tip: "换个发型换种心情" },
  { name: "换头像", tip: "小改变也是改变" },
  { name: "给朋友留言", tip: "一句在吗就够了" },
  { name: "陪家人聊天", tip: "他们等的就是这通电话" },
  { name: "向老师问好", tip: "一声老师好很便宜" },
  { name: "帮同学讲题", tip: "讲明白才算真会" },
  { name: "参加社团", tip: "总有件事让你期待周三" },
  { name: "报名比赛", tip: "报名就已经赢一半" },
  { name: "上台发言", tip: "腿抖也把话说完" },
  { name: "举手回答", tip: "答错也比沉默强" },
  { name: "主动认错", tip: "越早越轻" },
  { name: "说谢谢", tip: "两个字很值钱" },
  { name: "说对不起", tip: "说出来就轻了" },
  { name: "夸夸别人", tip: "夸人不花钱" },
  { name: "点赞", tip: "顺手给人一点光" },
  { name: "收藏好帖", tip: "收藏夹是你的第二大脑" },
  { name: "关注大佬", tip: "看别人怎么走路" },
  { name: "逛表白墙", tip: "当个快乐的吃瓜群众" },
  { name: "发一条动态", tip: "有人会认真看" },
  { name: "评论互动", tip: "论坛是聊出来的" },
  { name: "回答问题", tip: "你的经验正好有人要" },
  { name: "整理收藏夹", tip: "收藏不整理等于没收藏" },
  { name: "清空回收站", tip: "删掉就真的轻了" },
  { name: "卸载没用的 App", tip: "手机也该减负" },
  { name: "关掉通知", tip: "世界不会因此停转" },
  { name: "早关手机", tip: "屏幕之外才是生活" },
  { name: "断网一小时", tip: "一小时而已，试试" },
  { name: "深呼吸", tip: "三口气能救一场脾气" },
  { name: "拉伸", tip: "久坐的身体会感谢你" },
  { name: "做眼保健操", tip: "眼睛只有一双" },
  { name: "洗个热水澡", tip: "冲掉一身疲惫" },
  { name: "换床单", tip: "今晚会睡得像新生" },
  { name: "整理书包", tip: "明早少慌十分钟" },
  { name: "检查作业", tip: "交之前再看一眼" },
  { name: "定闹钟", tip: "别信自己的生物钟" },
  { name: "提前十分钟", tip: "从容是练出来的" },
  { name: "走楼梯", tip: "电梯永远在维修" },
  { name: "骑车上学", tip: "风比闹钟清醒" },
  { name: "记路名", tip: "认路的人不慌" },
  { name: "数星星", tip: "城市里也能找到几颗" },
  { name: "看云", tip: "天空每天都在更新" },
  { name: "听雨", tip: "雨声是最好的白噪音" },
  { name: "吹风", tip: "吹吹就清醒了" },
  { name: "喂流浪猫", tip: "它会记住你的脚步" },
  { name: "浇花", tip: "活物需要被照顾" },
  { name: "打扫教室", tip: "谁扫都一样，不如你先" },
  { name: "擦黑板", tip: "粉笔灰里也有成就感" },
  { name: "帮值日", tip: "搭把手的事" },
  { name: "借书还书", tip: "图书馆的书在等人" },
  { name: "背古诗", tip: "古人的句子治今人的病" },
  { name: "练口语", tip: "大声读出来才算会" },
  { name: "算一道题", tip: "一道就够，别贪" },
  { name: "复盘错题", tip: "错题本比新题值钱" },
  { name: "问一个为什么", tip: "好奇心别让它生锈" },
  { name: "试新方法", tip: "老办法老结果" },
  { name: "承认不会", tip: "说出来就有人教" },
  { name: "从头再来", tip: "第二次通常更快" },
  { name: "慢一点", tip: "快是慢的天敌" },
  { name: "早点出门", tip: "路上不赶才安全" },
  { name: "带伞", tip: "看天不如带伞" },
  { name: "带水杯", tip: "省下的钱能买奶茶" },
  { name: "微笑", tip: "不花钱的社交货币" },
  { name: "相信自己", tip: "至少今天先信一次" },
] as const;

/** 忌（100 条） */
export const JI_POOL: readonly FortuneItem[] = [
  { name: "熬夜", tip: "明天的债今天先欠着" },
  { name: "赖床", tip: "再睡五分钟就是半小时" },
  { name: "拖延", tip: "拖到最后一刻最累" },
  { name: "抄作业", tip: "抄来的答案不会陪你考试" },
  { name: "临时抱佛脚", tip: "佛也临时才想起你" },
  { name: "考前翻新书", tip: "翻到哪页考哪页的玄学" },
  { name: "通宵打游戏", tip: "赢了段位输了白天" },
  { name: "上课走神", tip: "回过神来已经下课" },
  { name: "上课睡觉", tip: "桌子不适合当枕头" },
  { name: "上课玩手机", tip: "抬头就错过了重点" },
  { name: "刷短视频", tip: "一刷两小时，啥也没剩" },
  { name: "无限下拉", tip: "没有底，别找底" },
  { name: "乱立 flag", tip: "立了就倒，倒了再立" },
  { name: "三分钟热度", tip: "热情来得快去得更快" },
  { name: "半途而废", tip: "差的那一步最可惜" },
  { name: "钻牛角尖", tip: "换个角度比使劲强" },
  { name: "死磕一个 bug", tip: "睡一觉它自己就好了" },
  { name: "不写注释", tip: "未来的你会骂现在的你" },
  { name: "直接改线上", tip: "生产环境不背这个锅" },
  { name: "删库", tip: "手别抖，真的别抖" },
  { name: "强推 force push", tip: "队友的活儿也一起没了" },
  { name: "忘记备份", tip: "数据只值一个备份的距离" },
  { name: "把密码写在纸上", tip: "便利贴是公开的" },
  { name: "借号给别人", tip: "出了事都算你的" },
  { name: "点陌生链接", tip: "好奇心会收费" },
  { name: "信天上掉馅饼", tip: "掉下来的通常是陷阱" },
  { name: "冲动消费", tip: "购物车放三天再看" },
  { name: "手滑下单", tip: "付款前再看一眼价格" },
  { name: "点外卖", tip: "食堂的饭在等你" },
  { name: "吃太辣", tip: "嘴过瘾，胃遭罪" },
  { name: "空腹喝咖啡", tip: "心悸不是浪漫" },
  { name: "冰饮续命", tip: "续的是命还是咳" },
  { name: "暴饮暴食", tip: "撑是最难受的饱" },
  { name: "吃夜宵", tip: "半夜的香，早上的悔" },
  { name: "边吃边跑", tip: "消化系统不接受加速" },
  { name: "久坐不动", tip: "站起来走两步，就两步" },
  { name: "翘体育课", tip: "身体是唯一的本钱" },
  { name: "逃课", tip: "逃一次就有第二次" },
  { name: "迟到", tip: "一分钟也是迟到" },
  { name: "忘带作业", tip: "写了等于没写" },
  { name: "忘带校卡", tip: "门口那一关过不去" },
  { name: "丢三落四", tip: "东西会替你记住教训" },
  { name: "借钱不还", tip: "人情比钱贵" },
  { name: "传闲话", tip: "说出去的话收不回来" },
  { name: "背后议论", tip: "当事人总会知道" },
  { name: "起外号", tip: "好笑的是你，难受的是他" },
  { name: "发脾气", tip: "火发完，事还在" },
  { name: "顶撞老师", tip: "赢了嘴，输了机会" },
  { name: "和父母吵架", tip: "他们只是不会表达" },
  { name: "冷战", tip: "谁都不说话，谁都不好受" },
  { name: "内耗", tip: "自己跟自己打，最累" },
  { name: "自我否定", tip: "你比你以为的能扛" },
  { name: "和别人比较", tip: "尺子不一样，量不出高低" },
  { name: "攀比", tip: "比赢了也不快乐" },
  { name: "玻璃心", tip: "碎一次粘一次，太费劲" },
  { name: "阴阳怪气", tip: "好好说话更省力" },
  { name: "刷屏", tip: "你的热情别人的负担" },
  { name: "抬杠", tip: "赢了话题输了好感" },
  { name: "张口就杠", tip: "先听完再说" },
  { name: "说脏话", tip: "脏的是自己的嘴" },
  { name: "造谣", tip: "编的每一个字都要还" },
  { name: "传谣", tip: "转发前先想一想" },
  { name: "抄答案", tip: "答案对了，脑子空着" },
  { name: "作弊", tip: "侥幸一次，心虚一学期" },
  { name: "找人代写", tip: "交出去的不是你的东西" },
  { name: "违规电器", tip: "跳闸是小事，起火不是" },
  { name: "翻墙外出", tip: "校门有它的道理" },
  { name: "攀爬栏杆", tip: "摔下来没有重来" },
  { name: "楼道追逐", tip: "拐角看不见人" },
  { name: "上课吃零食", tip: "声音比你想的大" },
  { name: "乱扔垃圾", tip: "捡的人不该是你同学" },
  { name: "刻桌子", tip: "桌子没惹你" },
  { name: "涂鸦墙壁", tip: "墙不会擦，但会被记住" },
  { name: "熄灯后讲话", tip: "有人真的想睡" },
  { name: "半夜洗头", tip: "吹不干就是头疼" },
  { name: "湿着头发睡觉", tip: "明天早上会后悔" },
  { name: "蒙头睡", tip: "缺氧的觉越睡越累" },
  { name: "熬夜看番", tip: "下一集永远有下一集" },
  { name: "追剧到天亮", tip: "剧情不会跑，天亮会" },
  { name: "通宵复习", tip: "记住的少，忘掉的多" },
  { name: "考前焦虑", tip: "焦虑不涨分" },
  { name: "考前对答案", tip: "只会更慌" },
  { name: "考后对答案", tip: "分已经定了" },
  { name: "纠结分数", tip: "纠结改不了红叉" },
  { name: "反复刷新", tip: "刷新不产生新消息" },
  { name: "刷到凌晨", tip: "手机比你先睡" },
  { name: "深夜 emo", tip: "夜里的话不算数" },
  { name: "深夜下单", tip: "明早的你想退款" },
  { name: "深夜发长消息", tip: "白天再看一遍再发" },
  { name: "已读不回", tip: "回一个字也比不回强" },
  { name: "突然表白", tip: "惊喜和惊吓一线之隔" },
  { name: "冲动表白", tip: "想清楚再开口" },
  { name: "反复横跳", tip: "选一个，走下去" },
  { name: "半夜改需求", tip: "谁都不想的" },
  { name: "拍脑袋决定", tip: "拍完脑袋会疼" },
  { name: "一心多用", tip: "同时做三件，一件没成" },
  { name: "边写作业边看剧", tip: "两样都做不好" },
  { name: "边走路边看手机", tip: "前面可能有台阶" },
  { name: "硬撑", tip: "撑不住的时候要说话" },
  { name: "明日复明日", tip: "明日何其多" },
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
function pickDistinct<T>(pool: readonly T[], n: number, rnd: () => number): T[] {
  const arr = pool.slice();
  const out: T[] = [];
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
  /** 两条宜（词 + 点评） */
  yi: FortuneItem[];
  /** 两忌（词 + 点评） */
  ji: FortuneItem[];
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

/** 按主词找回宜/忌条目（库里只存主词，读回时补回点评） */
export function findFortuneItem(name: string, pool: readonly FortuneItem[]): FortuneItem {
  return pool.find((item) => item.name === name) ?? { name, tip: "" };
}

/** 按 key 找回档位（写库后读回时用） */
export function findFortuneLevel(key: string): FortuneLevel | null {
  return FORTUNE_LEVELS.find((lv) => lv.key === key) ?? null;
}

/**
 * 路由配置（History 模式）
 *
 * 结构：
 *   - 主布局路由（AppLayout：顶栏 + 内容区 + 底部导航）
 *   - 登录 / 注册 / 404 独立于布局之外
 *
 * meta 说明：
 *   - title：页面标题（AppHeader 与 document.title 使用）
 *   - showTabbar：是否显示底部导航（默认 true）
 *   - requiresAuth：需要登录（游客访问跳 /login）
 *   - showBack：顶栏显示返回按钮
 */

import { createRouter, createWebHistory } from "vue-router";
import { getLoginWallMode, isSiteInitialized } from "../api/bootstrap";
import { wallAllowsPath } from "../utils/loginWall";
import type { RouteRecordRaw } from "vue-router";
import AppLayout from "../components/layout/AppLayout.vue";
import { useAuthStore } from "../stores/auth";
import { useThemeStore } from "../stores/theme";

// 主布局页面（首屏依赖，直接静态导入）
import HomeView from "../views/HomeView.vue";
import BlocksView from "../views/BlocksView.vue";
import AppsView from "../views/AppsView.vue";
import UserProfileView from "../views/UserProfileView.vue";

// 次级页面（懒加载，减小首屏体积）
const PostDetailView = () => import("../views/PostDetailView.vue");
const PostCreateView = () => import("../views/PostCreateView.vue");
const CommentDetailView = () => import("../views/CommentDetailView.vue");
const SearchView = () => import("../views/SearchView.vue");
const LoginView = () => import("../views/LoginView.vue");
const RegisterView = () => import("../views/RegisterView.vue");
const NotificationView = () => import("../views/NotificationView.vue");
const SettingsView = () => import("../views/SettingsView.vue");
const FavoritesView = () => import("../views/FavoritesView.vue");
const CheckinRankView = () => import("../views/CheckinRankView.vue");
const AdminView = () => import("../views/AdminView.vue");
const TimelineView = () => import("../views/TimelineView.vue");
const TimelineDetailView = () => import("../views/TimelineDetailView.vue");
const ConfessionView = () => import("../views/ConfessionView.vue");
const ConfessionDetailView = () => import("../views/ConfessionDetailView.vue");
const LostFoundView = () => import("../views/LostFoundView.vue");
const MarketView = () => import("../views/MarketView.vue");
const ClassifiedCreateView = () => import("../views/ClassifiedCreateView.vue");
const BenbenView = () => import("../views/BenbenView.vue");
const BenbenCreateView = () => import("../views/BenbenCreateView.vue");
const VoteView = () => import("../views/VoteView.vue");
const VoteDetailView = () => import("../views/VoteDetailView.vue");
const BlockDetailView = () => import("../views/BlockDetailView.vue");
const TicketListView = () => import("../views/TicketListView.vue");
const TicketDetailView = () => import("../views/TicketDetailView.vue");
const TicketCreateView = () => import("../views/TicketCreateView.vue");
const AdminLogView = () => import("../views/AdminLogView.vue");
const QuestionBoxView = () => import("../views/QuestionBoxView.vue");
const FollowListView = () => import("../views/FollowListView.vue");
const NotFoundView = () => import("../views/NotFoundView.vue");
const SetupView = () => import("../views/SetupView.vue");

const routes: RouteRecordRaw[] = [
  // 初始化向导（独立于主布局，首次部署时使用）
  {
    path: "/setup",
    name: "setup",
    component: SetupView,
    meta: { title: "初始化" },
  },

  // 登录 / 注册独立于主布局
  {
    path: "/login",
    name: "login",
    component: LoginView,
    meta: { title: "登录" },
  },
  {
    path: "/register",
    name: "register",
    component: RegisterView,
    meta: { title: "注册" },
  },

  // 主布局路由
  {
    path: "/",
    component: AppLayout,
    children: [
      {
        path: "",
        name: "home",
        component: HomeView,
        meta: { title: "首页" },
      },
      {
        path: "blocks",
        name: "blocks",
        component: BlocksView,
        meta: { title: "板块" },
      },
      {
        path: "apps",
        name: "apps",
        component: AppsView,
        meta: { title: "应用" },
      },
      {
        // 我的页面：无路由参数时 UserProfileView 取当前登录用户 ID
        path: "profile",
        name: "profile",
        component: UserProfileView,
        meta: { title: "我的" },
      },
      {
        path: "user/:id",
        name: "user-profile",
        component: UserProfileView,
        meta: { title: "用户主页", showBack: true, showTabbar: false },
      },
      {
        path: "user/:id/following",
        name: "user-following",
        component: FollowListView,
        meta: { title: "关注", showBack: true, showTabbar: false },
      },
      {
        path: "user/:id/followers",
        name: "user-followers",
        component: FollowListView,
        meta: { title: "粉丝", showBack: true, showTabbar: false },
      },
      {
        // 注意：静态段 "post/create" 由 Vue Router 4 的打分机制保证
        // 优先于下方 "post/:id" 匹配，无需担心被详情路由吞掉
        path: "post/create",
        name: "post-create",
        component: PostCreateView,
        meta: { title: "发帖", showBack: true, showTabbar: false, requiresAuth: true },
      },
      {
        path: "post/:id",
        name: "post-detail",
        component: PostDetailView,
        meta: { title: "帖子详情", showBack: true, showTabbar: false },
      },
      {
        path: "comment/:id",
        name: "comment-detail",
        component: CommentDetailView,
        meta: { title: "评论详情", showBack: true, showTabbar: false },
      },
      {
        path: "search",
        name: "search",
        component: SearchView,
        meta: { title: "搜索", showBack: true, showTabbar: false },
      },
      {
        path: "notifications",
        // 兼容任务约定的 /notification 路径
        alias: "notification",
        name: "notifications",
        component: NotificationView,
        meta: { title: "通知", showBack: true, requiresAuth: true },
      },
      {
        path: "favorites",
        name: "favorites",
        component: FavoritesView,
        meta: { title: "我的收藏", showBack: true, requiresAuth: true },
      },
      {
        path: "checkin-rank",
        name: "checkin-rank",
        component: CheckinRankView,
        meta: { title: "打卡排行榜", showBack: true },
      },
      {
        path: "settings",
        name: "settings",
        component: SettingsView,
        meta: { title: "设置", showBack: true, requiresAuth: true },
      },
      {
        // access_admin_panel 权限校验在 AdminView 内完成（无权限 Toast + 跳首页）
        path: "admin",
        name: "admin",
        component: AdminView,
        meta: { title: "管理面板", showBack: true, requiresAuth: true },
      },
      {
        path: "timeline",
        name: "timeline",
        component: TimelineView,
        meta: { title: "大事记", showBack: true },
      },
      {
        path: "timeline/:id",
        name: "timeline-detail",
        component: TimelineDetailView,
        meta: { title: "大事记详情", showBack: true, showTabbar: false },
      },
      {
        path: "confession",
        name: "confession",
        component: ConfessionView,
        meta: { title: "表白墙", showBack: true },
      },
      {
        path: "confession/:id",
        name: "confession-detail",
        component: ConfessionDetailView,
        meta: { title: "表白详情", showBack: true, showTabbar: false },
      },
      {
        path: "lost-found",
        name: "lost-found",
        component: LostFoundView,
        meta: { title: "失物招领", showBack: true },
      },
      {
        path: "lost-found/new",
        name: "lost-found-new",
        component: ClassifiedCreateView,
        props: { kind: "lost_found" },
        meta: { title: "发布失物招领", showBack: true, requiresAuth: true },
      },
      {
        path: "market",
        name: "market",
        component: MarketView,
        meta: { title: "二手市场", showBack: true },
      },
      {
        path: "market/new",
        name: "market-new",
        component: ClassifiedCreateView,
        props: { kind: "market" },
        meta: { title: "发布二手物品", showBack: true, requiresAuth: true },
      },
      {
        // 犇犇：没有标题的短动态。底部导航有独立入口，所以不挂在某个 Tab 下面
        path: "benben",
        name: "benben",
        component: BenbenView,
        meta: { title: "犇犇" },
      },
      {
        path: "benben/new",
        name: "benben-new",
        component: BenbenCreateView,
        meta: { title: "发犇犇", showBack: true, showTabbar: false, requiresAuth: true },
      },
      {
        path: "vote",
        name: "vote",
        component: VoteView,
        meta: { title: "投票", showBack: true },
      },
      {
        path: "vote/:id",
        name: "vote-detail",
        component: VoteDetailView,
        meta: { title: "投票详情", showBack: true, showTabbar: false },
      },
      {
        path: "block/:id",
        name: "block-detail",
        component: BlockDetailView,
        meta: { title: "板块详情", showBack: true, showTabbar: false },
      },
      {
        path: "tickets",
        // 兼容任务约定的 /ticket/my 与 /ticket/list 路径
        //（全部工单由页面内 Tab 切换，需 view_ticket 权限）
        alias: ["ticket/my", "ticket/list"],
        name: "ticket-list",
        component: TicketListView,
        meta: { title: "我的工单", showBack: true, requiresAuth: true },
      },
      {
        // 静态段 "ticket/create" 由打分机制保证优先于 "ticket/:id"
        path: "ticket/create",
        name: "ticket-create",
        component: TicketCreateView,
        meta: { title: "提交工单", showBack: true, showTabbar: false, requiresAuth: true },
      },
      {
        path: "ticket/:id",
        name: "ticket-detail",
        component: TicketDetailView,
        meta: { title: "工单详情", showBack: true, showTabbar: false, requiresAuth: true },
      },
      {
        path: "admin-log",
        name: "admin-log",
        component: AdminLogView,
        meta: { title: "管理日志", showBack: true },
      },
      {
        path: "question-box/:userId",
        name: "question-box",
        component: QuestionBoxView,
        meta: { title: "提问箱", showBack: true, showTabbar: false },
      },
    ],
  },

  // 404 兜底
  {
    path: "/:pathMatch(.*)*",
    name: "not-found",
    component: NotFoundView,
    meta: { title: "页面不存在" },
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(_to, _from, savedPosition) {
    return savedPosition ?? { top: 0 };
  },
});

// 全局前置守卫：初始化检查 + 登录校验 + 页面标题
router.beforeEach(async (to) => {
  // 初始化状态检查
  //
  // 以前这里每次导航都 fetch 一次 /api/setup/status —— 站内点一下就是一个
  // 跨境往返。现在走 bootstrap：有快照时同步返回，没有才请求一次并记住。
  try {
    const initialized = await isSiteInitialized();

    // 已初始化 → 访问 /setup 时跳转首页
    if (initialized && to.path === "/setup") {
      return "/";
    }
    // 未初始化 → 访问其他页面时跳转 /setup
    if (!initialized && to.path !== "/setup") {
      return "/setup";
    }
  } catch (error) {
    // 接口失败（如数据库未迁移）时不拦截，页面自行处理
    console.error("检查初始化状态失败:", error);
  }

  const auth = useAuthStore();

  // 已登录的人不该再停在登录/注册页（登录成功后由页面自己 replace，这里兜个底）
  if ((to.path === "/login" || to.path === "/register") && auth.loaded && auth.isLoggedIn) {
    return "/";
  }

  // 登录墙：整站按档位拦（none 不拦；soft 放单条帖子详情；hard 只放登录/注册/初始化）
  try {
    const mode = await getLoginWallMode();
    if (!wallAllowsPath(mode, to.path) && auth.loaded && !auth.isLoggedIn) {
      return { path: "/login", query: { redirect: to.fullPath } };
    }
  } catch (error) {
    // 拿不到档位时别把人锁在外面：交给页面自己处理（后端仍然是权威）
    console.error("读取登录墙档位失败:", error);
  }

  // 单页的登录要求（/settings、/admin 这类，比墙更严）
  if (to.meta.requiresAuth && auth.loaded && !auth.isLoggedIn) {
    return { path: "/login", query: { redirect: to.fullPath } };
  }
  return true;
});

router.afterEach((to) => {
  const title = to.meta.title as string | undefined;
  // 站点名使用主题 store（/api/config 动态读取，未加载时回退 Rippling）
  const { siteName } = useThemeStore();
  document.title = title ? `${title} · ${siteName}` : siteName;
});

export default router;

import React, { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  ArrowLeft,
  ChevronRight,
  ExternalLink,
  FlaskConical,
  GitFork,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Plus,
  Shield,
  ShieldAlert,
  Sun,
  SunMoon,
  Users,
  X,
} from 'lucide-react'
import { api } from './api'
import { AdminUsersView } from './components/AdminUsersView'
import { AIProvidersView } from './components/AIProvidersView'
import { AuditLogsView } from './components/AuditLogsView'
import { AuthView } from './components/AuthView'
import { BrandLogo } from './components/BrandLogo'
import { ChatsView } from './components/ChatsView'
import { OverviewView } from './components/OverviewView'
import { ReaderFrontView, type ReaderTab } from './components/ReaderFrontView'
import { RuleEditor } from './components/RuleEditor'
import { RulesView } from './components/RulesView'
import { SandboxView } from './components/SandboxView'
import { SettingsView } from './components/SettingsView'
import { StandaloneArticlePage } from './components/StandaloneArticlePage'
import { SystemView } from './components/SystemView'
import type { AuthStatus, ChatItem, MetaData, OverviewData, RuleSummary } from './types'
import { useAdminTheme } from './utils/useAdminTheme'

type AppMode = 'front' | 'admin' | 'article'

type PageKey =
  | 'overview'
  | 'rules'
  | 'audit'
  | 'sandbox'
  | 'ai_providers'
  | 'users'
  | 'chats'
  | 'system'
  | 'settings'

const PAGE_LABELS: Record<PageKey, string> = {
  overview: '运行概览',
  rules: '转发规则',
  audit: 'AI 审查日志',
  sandbox: '规则沙盒',
  ai_providers: 'AI 渠道与认证',
  users: '用户与订阅看板',
  chats: '聊天管理',
  system: '系统与日志',
  settings: '站点、邮件与安全',
}

function resolveInitialLocation(): { mode: AppMode; frontTab: ReaderTab; articleId: string | null } {
  const rawPath = window.location.pathname || '/'
  const path = rawPath.toLowerCase()
  if (path.startsWith('/admin')) {
    return { mode: 'admin', frontTab: 'stream', articleId: null }
  }
  if (path.startsWith('/article/')) {
    const id = decodeURIComponent(rawPath.slice('/article/'.length).replace(/\/+$/, ''))
    if (id) {
      return { mode: 'article', frontTab: 'stream', articleId: id }
    }
  }
  if (path.startsWith('/briefing')) {
    return { mode: 'front', frontTab: 'briefing', articleId: null }
  }
  if (path.startsWith('/bookmarks')) {
    return { mode: 'front', frontTab: 'bookmarks', articleId: null }
  }
  if (path.startsWith('/channels')) {
    return { mode: 'front', frontTab: 'channels', articleId: null }
  }
  return { mode: 'front', frontTab: 'stream', articleId: null }
}

export default function App() {
  const initialLoc = resolveInitialLocation()
  const [mode, setMode] = useState<AppMode>(initialLoc.mode)
  const [frontTab, setFrontTab] = useState<ReaderTab>(initialLoc.frontTab)
  const [articleId, setArticleId] = useState<string | null>(initialLoc.articleId)

  const [auth, setAuth] = useState<AuthStatus | null>(null)
  const { adminThemePref, adminTheme, setAdminThemePref } = useAdminTheme()
  const [page, setPage] = useState<PageKey>('overview')
  const [auditFilter, setAuditFilter] = useState<string>('all')
  const [editingRuleId, setEditingRuleId] = useState<number | null>(null)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  const [overview, setOverview] = useState<OverviewData | null>(null)
  const [rules, setRules] = useState<RuleSummary[]>([])
  const [chats, setChats] = useState<ChatItem[]>([])
  const [meta, setMeta] = useState<MetaData | null>(null)

  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null)

  const notify = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type })
    window.setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev))
    }, 3500)
  }, [])

  const loadAuth = useCallback(async () => {
    try {
      const status = await api.getAuthStatus()
      setAuth(status)
    } catch {
      setAuth({ initialized: true, authenticated: false, username: null, version: '' })
    }
  }, [])

  const loadWorkspaceData = useCallback(async () => {
    try {
      const [ov, rl, ch, mt] = await Promise.all([
        api.getOverview(),
        api.listRules(),
        api.listChats(),
        api.getMeta(),
      ])
      setOverview(ov)
      setRules(rl)
      setChats(ch)
      setMeta(mt)
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载数据失败', 'error')
    }
  }, [notify])

  useEffect(() => {
    loadAuth()
  }, [loadAuth])

  const isAdmin = Boolean(auth?.authenticated && (auth.role || 'admin') === 'admin')

  useEffect(() => {
    if (mode === 'admin' && isAdmin) {
      loadWorkspaceData()
    }
  }, [mode, isAdmin, loadWorkspaceData])

  useEffect(() => {
    const onPopState = () => {
      const loc = resolveInitialLocation()
      setMode(loc.mode)
      setFrontTab(loc.frontTab)
      setArticleId(loc.articleId)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const switchToAdmin = () => {
    setMode('admin')
    try {
      window.history.pushState(null, '', '/admin')
    } catch {
      // ignore
    }
  }

  const switchToFront = (targetTab: ReaderTab = 'stream') => {
    setFrontTab(targetTab)
    setMode('front')
    setMobileMenuOpen(false)
    try {
      window.history.pushState(null, '', targetTab === 'briefing' ? '/briefing' : '/')
    } catch {
      // ignore
    }
  }

  const handleLogout = async () => {
    await api.logout()
    setAuth((prev) =>
      prev
        ? {
            ...prev,
            authenticated: false,
            username: null,
            email: null,
            email_verified: false,
            role: null,
            display_name: null,
          }
        : prev,
    )
    setEditingRuleId(null)
    notify('已退出登录')
  }

  const toastBanner = toast && (
    <div
      className={`fixed bottom-16 md:bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl shadow-lg text-sm font-medium border ${
        toast.type === 'error'
          ? 'bg-rose-600 text-white border-rose-700'
          : 'bg-slate-900 text-white border-slate-800'
      }`}
    >
      {toast.msg}
    </div>
  )

  // ==================== STANDALONE IMMERSIVE ARTICLE TAB (/article/:id) ====================
  if (mode === 'article' && articleId) {
    return (
      <>
        <StandaloneArticlePage
          articleId={articleId}
          auth={auth}
          onBackToHome={() => {
            setArticleId(null)
            switchToFront('stream')
          }}
          notify={notify}
        />
        {toastBanner}
      </>
    )
  }

  // ==================== PUBLIC READER FRONTEND ====================
  if (mode === 'front') {
    return (
      <>
        <ReaderFrontView
          auth={auth}
          isAdmin={isAdmin}
          initialTab={frontTab}
          onAuthUpdated={(next) => setAuth(next)}
          onLogout={handleLogout}
          onOpenAdmin={switchToAdmin}
          notify={notify}
        />
        {toastBanner}
      </>
    )
  }

  // ==================== ADMIN BACKEND CONSOLE ====================
  if (!auth) {
    return (
      <div
        className="admin-shell min-h-screen flex items-center justify-center bg-[#f6f8fa] text-sm text-slate-500"
        data-admin-theme={adminTheme}
      >
        正在连接管理后台...
      </div>
    )
  }

  if (!auth.authenticated) {
    return (
      <div className="admin-shell min-h-screen" data-admin-theme={adminTheme}>
        <AuthView
          initialized={auth.initialized}
          emailEnabled={Boolean(auth.email_enabled)}
          version={auth.version}
          onAuthenticated={(nextAuth) => setAuth(nextAuth)}
          onBackToFront={() => switchToFront('stream')}
        />
        {toastBanner}
      </div>
    )
  }

  if (!isAdmin) {
    return (
      <div
        className="admin-shell min-h-screen flex items-center justify-center bg-[#f6f8fa] px-4"
        data-admin-theme={adminTheme}
      >
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm p-8 text-center space-y-5">
          <div className="flex justify-center">
            <BrandLogo size={44} variant="admin" className="rounded-[12px]" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-slate-900">当前账号为前台阅读成员</h1>
            <p className="text-sm text-slate-500 leading-relaxed">
              您已登录为 <strong className="text-slate-700">{auth.email || auth.username}</strong>
              ，管理后台仅限管理员访问。
            </p>
          </div>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => switchToFront('stream')}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium transition"
            >
              返回前台信息流
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium transition"
            >
              切换管理员账号
            </button>
          </div>
        </div>
        {toastBanner}
      </div>
    )
  }

  const pendingReviews = overview?.audit?.pending_review || 0
  const configuredAIProviders = (overview?.ai_providers || []).filter((p) => p.configured).length
  const sessionReady = Boolean(
    overview?.sessions?.user_session?.exists || overview?.sessions?.bot_session?.exists,
  )

  const navItems: Array<{
    key: PageKey
    label: string
    icon: React.ComponentType<{ className?: string }>
    badge?: number
    badgeCls?: string
  }> = [
    { key: 'overview', label: '运行概览', icon: LayoutDashboard },
    {
      key: 'rules',
      label: '转发规则',
      icon: GitFork,
      badge: rules.length > 0 ? rules.length : undefined,
      badgeCls: 'bg-slate-100 text-slate-600',
    },
    {
      key: 'audit',
      label: 'AI 审查日志',
      icon: ShieldAlert,
      badge: pendingReviews > 0 ? pendingReviews : undefined,
      badgeCls: 'bg-violet-600 text-white',
    },
    { key: 'sandbox', label: '规则沙盒', icon: FlaskConical },
    {
      key: 'ai_providers',
      label: 'AI 渠道与认证',
      icon: KeyRound,
      badge: configuredAIProviders > 0 ? configuredAIProviders : undefined,
      badgeCls: 'bg-emerald-50 text-emerald-700',
    },
    { key: 'users', label: '用户与订阅看板', icon: Users },
    { key: 'chats', label: '聊天管理', icon: MessageSquare },
    { key: 'system', label: '系统与日志', icon: Activity },
    { key: 'settings', label: '站点、邮件与安全', icon: Shield },
  ]

  const navigate = (target: PageKey) => {
    if (target === 'audit' && page !== 'audit') {
      setAuditFilter('all')
    }
    setPage(target)
    setEditingRuleId(null)
    setMobileMenuOpen(false)
  }

  const openAuditWithFilter = (filter = 'all') => {
    setAuditFilter(filter)
    setPage('audit')
    setEditingRuleId(null)
    setMobileMenuOpen(false)
  }

  const openRule = (id: number) => {
    setPage('rules')
    setEditingRuleId(id)
    setMobileMenuOpen(false)
  }

  const openCreateFromAnywhere = () => {
    setPage('rules')
    setEditingRuleId(null)
    setShowCreateModal(true)
    setMobileMenuOpen(false)
  }

  const adminThemeSwitcher = (
    <div
      className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 bg-slate-50 text-xs"
      role="group"
      aria-label="切换管理后台浅色与深色模式"
    >
      {(
        [
          ['auto', '自动', SunMoon],
          ['light', '浅色', Sun],
          ['dark', '黑夜', Moon],
        ] as const
      ).map(([pref, label, Icon]) => {
        const active = adminThemePref === pref
        return (
          <button
            key={pref}
            type="button"
            onClick={() => setAdminThemePref(pref)}
            title={
              pref === 'auto'
                ? `自动日夜模式（当前：${adminTheme === 'dark' ? '黑夜' : '浅色'}）`
                : `切换后台为${label}模式`
            }
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium transition ${
              active
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">{label}</span>
          </button>
        )
      })}
    </div>
  )

  return (
    <div className="admin-shell min-h-screen flex bg-[#f6f8fa]" data-admin-theme={adminTheme}>
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:flex-col w-60 bg-white border-r border-slate-200 shrink-0 sticky top-0 h-screen">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-slate-100">
          <BrandLogo size={32} variant="admin" className="shadow-xs rounded-[9px]" />
          <div className="min-w-0">
            <div className="text-sm font-bold tracking-tight text-slate-900 truncate">
              TelegramForwarder
            </div>
            <div className="text-[11px] text-slate-400">Admin Console · v{auth.version || '2.0'}</div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          <button
            onClick={() => switchToFront('stream')}
            className="w-full flex items-center gap-2 px-3 py-2 mb-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回前台信息流
          </button>

          {navItems.map((item) => {
            const Icon = item.icon
            const active = page === item.key
            return (
              <button
                key={item.key}
                onClick={() => navigate(item.key)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                  active
                    ? 'bg-sky-50 text-sky-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-sky-600' : 'text-slate-400'}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[11px] font-semibold tabular-nums ${
                      item.badgeCls || 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            )
          })}

          <div className="pt-3 mt-3 border-t border-slate-100">
            <a
              href="/rss/dashboard"
              target="_blank"
              rel="noreferrer"
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium text-slate-500 hover:bg-slate-50 hover:text-slate-800 transition"
            >
              <span>经典 RSS 后台</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </nav>

        <div className="p-3 border-t border-slate-100 flex items-center justify-between">
          <div className="text-xs text-slate-500 truncate px-2">
            管理员：<span className="font-medium text-slate-800">{auth.username}</span>
          </div>
          <button
            onClick={handleLogout}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition"
            title="退出登录"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Desktop Top Status Bar */}
        <header className="hidden md:flex h-14 bg-white/90 backdrop-blur border-b border-slate-200 px-8 items-center justify-between sticky top-0 z-20">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <span>管理后台</span>
            <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
            <span className="font-semibold text-slate-800">{PAGE_LABELS[page]}</span>
            {page === 'rules' && editingRuleId !== null && (
              <>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                <span className="font-semibold text-sky-600 tabular-nums">规则 #{editingRuleId}</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {adminThemeSwitcher}
            <button
              onClick={() => navigate('ai_providers')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100 transition"
              title="管理各家 AI API 与 OpenAI OAuth 登录"
            >
              <KeyRound className="w-3.5 h-3.5 text-emerald-600" />
              AI 渠道 {configuredAIProviders}
            </button>

            <button
              onClick={() => navigate('system')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
                sessionReady
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100/70'
                  : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
              title="查看 Telegram 会话与系统监控"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  sessionReady ? 'bg-emerald-500' : 'bg-amber-400'
                }`}
              />
              {sessionReady ? 'TG 会话就绪' : '未检测到会话'}
            </button>

            {pendingReviews > 0 && (
              <button
                onClick={() => openAuditWithFilter('pending_review')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-violet-50 border border-violet-200 text-violet-700 hover:bg-violet-100 text-xs font-medium transition"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                待审核 {pendingReviews}
              </button>
            )}

            <button
              onClick={openCreateFromAnywhere}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium shadow-xs transition"
            >
              <Plus className="w-3.5 h-3.5" />
              新建规则
            </button>
          </div>
        </header>

        {/* Mobile Header */}
        <header className="md:hidden h-14 bg-white border-b border-slate-200 px-4 flex items-center justify-between sticky top-0 z-20">
          <div className="flex items-center gap-2">
            <BrandLogo size={28} variant="admin" />
            <span className="text-sm font-bold text-slate-900">管理后台</span>
          </div>
          <div className="flex items-center gap-1.5">
            {adminThemeSwitcher}
            <button
              onClick={() => switchToFront('stream')}
              className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium"
            >
              前台
            </button>
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="p-2 rounded-lg text-slate-600 hover:bg-slate-100"
              aria-label="打开菜单"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </header>

        {mobileMenuOpen && (
          <div className="md:hidden fixed top-14 left-0 right-0 z-30 bg-white border-b border-slate-200 px-3 py-2 space-y-1 shadow-lg max-h-[calc(100vh-3.5rem)] overflow-y-auto">
            {navItems.map((item) => {
              const Icon = item.icon
              return (
                <button
                  key={item.key}
                  onClick={() => navigate(item.key)}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-sm font-medium ${
                    page === item.key ? 'bg-sky-50 text-sky-700' : 'text-slate-600'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4" />
                    {item.label}
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[11px] font-semibold tabular-nums ${
                        item.badgeCls || 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              )
            })}
            <button
              onClick={handleLogout}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm text-rose-600"
            >
              <LogOut className="w-4 h-4" />
              退出登录
            </button>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-5 md:p-8 max-w-6xl w-full mx-auto">
          {page === 'overview' && (
            <OverviewView
              overview={overview}
              onOpenRule={openRule}
              onGoRules={() => navigate('rules')}
              onGoAudit={openAuditWithFilter}
              onGoSandbox={() => navigate('sandbox')}
              onGoAIProviders={() => navigate('ai_providers')}
              onGoSystem={() => navigate('system')}
              onCreateRule={openCreateFromAnywhere}
            />
          )}

          {page === 'rules' && editingRuleId === null && (
            <RulesView
              rules={rules}
              chats={chats}
              meta={meta}
              showCreateModal={showCreateModal}
              onOpenCreateModal={() => setShowCreateModal(true)}
              onCloseCreateModal={() => setShowCreateModal(false)}
              onSelectRule={openRule}
              onRefresh={loadWorkspaceData}
              notify={notify}
            />
          )}

          {page === 'rules' && editingRuleId !== null && (
            <RuleEditor
              ruleId={editingRuleId}
              allRules={rules}
              chats={chats}
              meta={meta}
              onBack={() => setEditingRuleId(null)}
              onRefreshList={loadWorkspaceData}
              notify={notify}
            />
          )}

          {page === 'audit' && (
            <AuditLogsView
              key={auditFilter}
              initialFilter={auditFilter}
              onRefreshOverview={loadWorkspaceData}
              notify={notify}
            />
          )}

          {page === 'sandbox' && (
            <SandboxView
              rules={rules}
              onRefreshOverview={loadWorkspaceData}
              notify={notify}
            />
          )}

          {page === 'ai_providers' && (
            <AIProvidersView onRefreshWorkspace={loadWorkspaceData} notify={notify} />
          )}

          {page === 'users' && (
            <AdminUsersView adminEmail={auth.email} notify={notify} />
          )}

          {page === 'chats' && (
            <ChatsView chats={chats} onRefresh={loadWorkspaceData} notify={notify} />
          )}

          {page === 'system' && (
            <SystemView onGoAIProviders={() => navigate('ai_providers')} notify={notify} />
          )}

          {page === 'settings' && (
            <SettingsView
              username={auth.username || 'admin'}
              auth={auth}
              onAuthUpdated={(next) => setAuth(next)}
              onRefreshAll={loadWorkspaceData}
              notify={notify}
            />
          )}
        </main>
      </div>

      {toastBanner}
    </div>
  )
}

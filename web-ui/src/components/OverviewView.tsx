import React from 'react'
import {
  Activity,
  ArrowRight,
  Bell,
  Database,
  FlaskConical,
  GitFork,
  MessageSquare,
  Plus,
  Rss,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import type { OverviewData, RuleSummary } from '../types'

interface OverviewViewProps {
  overview: OverviewData | null
  onOpenRule: (ruleId: number) => void
  onGoRules: () => void
  onGoAudit: (filter?: string) => void
  onGoSandbox: () => void
  onGoAIProviders: () => void
  onGoSystem: () => void
  onCreateRule: () => void
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

const MODE_LABELS: Record<string, string> = {
  blacklist: '黑名单',
  whitelist: '白名单',
  blacklist_then_whitelist: '黑→白',
  whitelist_then_blacklist: '白→黑',
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  overview,
  onOpenRule,
  onGoRules,
  onGoAudit,
  onGoSandbox,
  onGoAIProviders,
  onGoSystem,
  onCreateRule,
}) => {
  if (!overview) {
    return <div className="py-16 text-center text-sm text-slate-500">正在加载概览数据...</div>
  }

  const { stats, audit, sessions, ai_providers, recent_rules } = overview

  const forwardedTotal = audit.forwarded + audit.tagged_ai + audit.approved
  const blockedTotal =
    audit.blocked_ai +
    audit.blocked_keyword +
    audit.blocked_media +
    audit.blocked_dedup +
    audit.rejected
  const configuredProviders = ai_providers.filter((p) => p.configured)

  const cards = [
    {
      label: '转发规则',
      value: stats.total_rules,
      sub: `${stats.enabled_rules} 启用 · ${stats.disabled_rules} 暂停`,
      icon: GitFork,
      accent: 'text-sky-600 bg-sky-50',
      onClick: onGoRules,
    },
    {
      label: 'AI 审查 & 去重',
      value: stats.ai_filter_rules,
      sub: `${stats.ai_filter_rules} 条 AI 审查 · ${stats.dedup_rules} 条指纹去重`,
      icon: ShieldCheck,
      accent: 'text-violet-600 bg-violet-50',
      onClick: onGoRules,
    },
    {
      label: '审计处理消息',
      value: audit.total,
      sub: `放行 ${forwardedTotal} · 拦截 ${blockedTotal} · 待审 ${audit.pending_review}`,
      icon: ShieldAlert,
      accent: 'text-emerald-600 bg-emerald-50',
      onClick: () => onGoAudit('all'),
    },
    {
      label: 'AI 改写与总结',
      value: stats.ai_rules,
      sub: `${stats.total_keywords} 关键词 · ${stats.total_replaces} 替换`,
      icon: Sparkles,
      accent: 'text-amber-600 bg-amber-50',
      onClick: onGoRules,
    },
    {
      label: '外部推送与 RSS',
      value: stats.push_rules + stats.rss_rules,
      sub: `${stats.push_rules} 推送规则 · ${stats.rss_rules} RSS 订阅`,
      icon: stats.rss_rules > 0 ? Rss : Bell,
      accent: 'text-rose-600 bg-rose-50',
      onClick: onGoRules,
    },
    {
      label: '已绑定聊天 & 库',
      value: stats.total_chats,
      sub: `源/目标频道 · SQLite ${formatBytes(stats.db_size_bytes)}`,
      icon: stats.total_chats > 0 ? MessageSquare : Database,
      accent: 'text-slate-700 bg-slate-100',
      onClick: onGoSystem,
    },
  ]

  const breakdownSegments = [
    { label: '正常转发', value: audit.forwarded + audit.approved, color: 'bg-emerald-500', dot: 'bg-emerald-500' },
    { label: 'AI 打标放行', value: audit.tagged_ai, color: 'bg-amber-400', dot: 'bg-amber-400' },
    { label: 'AI 审查拦截', value: audit.blocked_ai + audit.rejected, color: 'bg-rose-500', dot: 'bg-rose-500' },
    { label: '待人工审核', value: audit.pending_review, color: 'bg-violet-500', dot: 'bg-violet-500' },
    {
      label: '关键词/媒体/去重',
      value: audit.blocked_keyword + audit.blocked_media + audit.blocked_dedup,
      color: 'bg-indigo-400',
      dot: 'bg-indigo-400',
    },
  ]
  const barTotal = Math.max(
    1,
    breakdownSegments.reduce((acc, s) => acc + s.value, 0),
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">运行概览</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            实时读取 SQLite 配置与 AI 审查审计库，所有修改立即对转发引擎生效
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={onGoSandbox}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium transition"
          >
            <FlaskConical className="w-4 h-4 text-violet-600" />
            规则沙盒测试
          </button>
          <button
            onClick={onCreateRule}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium shadow-sm transition"
          >
            <Plus className="w-4 h-4" />
            新建转发规则
          </button>
        </div>
      </div>

      {/* Pending Review Alert Banner */}
      {audit.pending_review > 0 && (
        <div className="bg-violet-50 border border-violet-200 rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-violet-600 text-white flex items-center justify-center shrink-0">
              <ShieldAlert className="w-4.5 h-4.5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-violet-950">
                有 <span className="tabular-nums font-bold">{audit.pending_review}</span> 条消息命中 AI 风险审查，等待人工复核
              </div>
              <div className="text-xs text-violet-700 mt-0.5">
                可在审查日志中查看 AI 风险评分与原因，并标记放行或确认拦截
              </div>
            </div>
          </div>
          <button
            onClick={() => onGoAudit('pending_review')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-medium shadow-sm transition whitespace-nowrap"
          >
            前往人工审核
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {cards.map((card) => {
          const Icon = card.icon
          return (
            <button
              type="button"
              key={card.label}
              onClick={card.onClick}
              className="text-left bg-white border border-slate-200 rounded-2xl p-5 flex items-start justify-between hover:border-slate-300 hover:shadow-xs transition"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-500">{card.label}</p>
                <p className="text-3xl font-bold tracking-tight text-slate-900 mt-1.5 tabular-nums">
                  {card.value}
                </p>
                <p className="text-xs text-slate-500 mt-1.5 truncate">{card.sub}</p>
              </div>
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${card.accent}`}>
                <Icon className="w-5 h-5" />
              </div>
            </button>
          )
        })}
      </div>

      {/* Audit Breakdown + System Readiness */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">内容过滤与 AI 审查分布</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                汇总所有经过过滤链（关键词 / 媒体 / 去重 / AI 审查）的审计记录
              </p>
            </div>
            <button
              onClick={() => onGoAudit('all')}
              className="text-xs font-medium text-sky-600 hover:text-sky-700 whitespace-nowrap"
            >
              审计详情 →
            </button>
          </div>

          {audit.total === 0 ? (
            <div className="py-6 px-4 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-500">
              暂无消息审计记录。可前往「规则沙盒」执行一次模拟测试并勾选写入审计日志。
            </div>
          ) : (
            <div className="space-y-3">
              <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden flex">
                {breakdownSegments.map((seg) =>
                  seg.value > 0 ? (
                    <div
                      key={seg.label}
                      className={`${seg.color} h-full transition-all`}
                      style={{ width: `${(seg.value / barTotal) * 100}%` }}
                      title={`${seg.label}: ${seg.value}`}
                    />
                  ) : null,
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
                {breakdownSegments.map((seg) => (
                  <div
                    key={seg.label}
                    className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 text-xs"
                  >
                    <span className="inline-flex items-center gap-1.5 text-slate-600 truncate">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${seg.dot}`} />
                      <span className="truncate">{seg.label}</span>
                    </span>
                    <span className="font-semibold text-slate-900 tabular-nums ml-2">
                      {seg.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-sky-600" />
              <h3 className="text-sm font-semibold text-slate-900">运行环境与 AI 通道</h3>
            </div>
            <button
              onClick={onGoSystem}
              className="text-xs font-medium text-sky-600 hover:text-sky-700 whitespace-nowrap"
            >
              管理 →
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-100">
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                <span
                  className={`w-2 h-2 rounded-full ${
                    sessions.user_session.exists ? 'bg-emerald-500' : 'bg-amber-400'
                  }`}
                />
                User 会话
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {sessions.user_session.exists
                  ? `已就绪 (${formatBytes(sessions.user_session.size_bytes)})`
                  : '未检测到 user.session'}
              </div>
            </div>

            <div className="px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-100">
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                <span
                  className={`w-2 h-2 rounded-full ${
                    sessions.bot_session.exists ? 'bg-emerald-500' : 'bg-amber-400'
                  }`}
                />
                Bot 会话
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {sessions.bot_session.exists
                  ? `已就绪 (${formatBytes(sessions.bot_session.size_bytes)})`
                  : '未检测到 bot.session'}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">AI 渠道与 OAuth 认证</span>
              <button
                onClick={onGoAIProviders}
                className="font-semibold text-sky-600 hover:text-sky-700 tabular-nums"
              >
                {configuredProviders.length} / {ai_providers.length} 已配置 →
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ai_providers.slice(0, 10).map((p) => (
                <span
                  key={p.id || p.name}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium whitespace-nowrap ${
                    p.configured
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-slate-100 text-slate-400'
                  }`}
                >
                  {p.name}
                </span>
              ))}
              {ai_providers.length > 10 && (
                <button
                  onClick={onGoAIProviders}
                  className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-sky-50 text-sky-700 hover:bg-sky-100 whitespace-nowrap"
                >
                  +{ai_providers.length - 10} 更多
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Recent Rules */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">最近规则</h3>
            <p className="text-xs text-slate-500 mt-0.5">点击任意规则进入全量可视化配置</p>
          </div>
          <button
            onClick={onGoRules}
            className="text-sm font-medium text-sky-600 hover:text-sky-700 transition whitespace-nowrap"
          >
            查看全部 →
          </button>
        </div>

        {recent_rules.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">
            暂无转发规则，点击右上角「新建转发规则」开始配置。
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {recent_rules.map((rule: RuleSummary) => (
              <div
                key={rule.id}
                onClick={() => onOpenRule(rule.id)}
                className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50 cursor-pointer transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      rule.enable_rule ? 'bg-emerald-500' : 'bg-slate-300'
                    }`}
                  />
                  <span className="text-xs font-semibold text-slate-400 tabular-nums shrink-0">
                    #{rule.id}
                  </span>
                  <div className="flex items-center gap-2 text-sm font-medium text-slate-800 min-w-0">
                    <span className="truncate max-w-[160px] sm:max-w-[200px]">
                      {rule.source_chat?.name || rule.source_chat_id}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate max-w-[160px] sm:max-w-[200px]">
                      {rule.target_chat?.name || rule.target_chat_id}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-medium whitespace-nowrap">
                    {MODE_LABELS[rule.forward_mode] || rule.forward_mode}
                  </span>
                  {rule.enable_ai_filter && (
                    <span className="px-2 py-0.5 rounded-md bg-violet-50 text-violet-700 font-medium whitespace-nowrap">
                      AI审查
                    </span>
                  )}
                  {rule.enable_dedup && (
                    <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 font-medium whitespace-nowrap">
                      去重
                    </span>
                  )}
                  {rule.counts.keywords > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 tabular-nums whitespace-nowrap">
                      词 {rule.counts.keywords}
                    </span>
                  )}
                  {rule.is_ai && (
                    <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 font-medium whitespace-nowrap">
                      AI改写
                    </span>
                  )}
                  {rule.enable_push && (
                    <span className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 font-medium whitespace-nowrap">
                      推送
                    </span>
                  )}
                  {rule.rss_enabled && (
                    <span className="px-2 py-0.5 rounded-md bg-orange-50 text-orange-700 font-medium whitespace-nowrap">
                      RSS
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

import React, { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react'
import { api } from '../api'
import type { AuditLogItem, AuditSummary } from '../types'

interface AuditLogsViewProps {
  initialFilter?: string
  onRefreshOverview: () => void
  notify: (msg: string, type?: 'success' | 'error') => void
}

const STATUS_META: Record<string, { label: string; cls: string }> = {
  forwarded: { label: '已转发', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  tagged_ai: { label: 'AI 打标放行', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  pending_review: { label: '待人工审核', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
  approved: { label: '人工已放行', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  rejected: { label: '人工已拒绝', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
  blocked_ai: { label: 'AI 审查拦截', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  blocked_keyword: { label: '关键词拦截', cls: 'bg-orange-50 text-orange-700 border-orange-200' },
  blocked_media: { label: '媒体过滤拦截', cls: 'bg-teal-50 text-teal-700 border-teal-200' },
  blocked_dedup: { label: '智能去重拦截', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  error: { label: '处理异常', cls: 'bg-rose-100 text-rose-800 border-rose-300' },
}

export const AuditLogsView: React.FC<AuditLogsViewProps> = ({
  initialFilter = 'all',
  onRefreshOverview,
  notify,
}) => {
  const [statusFilter, setStatusFilter] = useState(initialFilter)
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<AuditLogItem[]>([])
  const [summary, setSummary] = useState<AuditSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [decidingId, setDecidingId] = useState<number | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.listAuditLogs({
        status_filter: statusFilter,
        q: query.trim() || undefined,
        page: 1,
        page_size: 50,
      })
      setItems(res.items)
      setSummary(res.summary)
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载审计日志失败', 'error')
    } finally {
      setLoading(false)
    }
  }, [statusFilter, query, notify])

  useEffect(() => {
    load()
  }, [load])

  const handleDecision = async (logId: number, action: 'approve' | 'reject') => {
    setDecidingId(logId)
    try {
      await api.decideAuditLog(logId, action)
      notify(action === 'approve' ? '已标记为人工放行' : '已标记为拒绝拦截')
      load()
      onRefreshOverview()
    } catch (err) {
      notify(err instanceof Error ? err.message : '操作失败', 'error')
    } finally {
      setDecidingId(null)
    }
  }

  const handleClear = async () => {
    if (!window.confirm('确定清空当前筛选条件下的审计记录吗？')) return
    try {
      const res = await api.clearAuditLogs(statusFilter)
      notify(`已清理 ${res.deleted} 条记录`)
      load()
      onRefreshOverview()
    } catch (err) {
      notify(err instanceof Error ? err.message : '清理失败', 'error')
    }
  }

  const filterTabs = [
    { id: 'all', label: '全部记录', count: summary?.total ?? 0 },
    { id: 'pending_review', label: 'AI 待审队列', count: summary?.pending_review ?? 0 },
    { id: 'blocked_ai', label: 'AI 拦截', count: summary?.blocked_ai ?? 0 },
    { id: 'blocked_keyword', label: '关键词拦截', count: summary?.blocked_keyword ?? 0 },
    { id: 'blocked_dedup', label: '去重拦截', count: summary?.blocked_dedup ?? 0 },
    { id: 'forwarded', label: '已转发', count: summary?.forwarded ?? 0 },
    { id: 'error', label: '异常报错', count: summary?.error ?? 0 },
  ]

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">AI 审查与转发审计日志</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            追踪每一条消息的转发、AI 审查风险评分、拦截原因与人工待审决策
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={load}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700 transition"
          >
            <RefreshCw className="w-4 h-4" />
            刷新
          </button>
          <button
            onClick={handleClear}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-sm font-medium text-rose-700 transition"
          >
            <Trash2 className="w-4 h-4" />
            清空当前
          </button>
        </div>
      </div>

      {/* Filter Pills + Search */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {filterTabs.map((t) => {
            const active = statusFilter === t.id
            return (
              <button
                key={t.id}
                onClick={() => setStatusFilter(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition ${
                  active
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                <span>{t.label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-md text-[11px] tabular-nums ${
                    active
                      ? 'bg-white/20 text-white'
                      : t.id === 'pending_review' && t.count > 0
                        ? 'bg-violet-600 text-white'
                        : 'bg-white text-slate-500'
                  }`}
                >
                  {t.count}
                </span>
              </button>
            )
          })}
        </div>

        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索原文内容、AI 判定理由或频道名..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/30"
          />
        </div>
      </div>

      {/* Logs Feed */}
      <div className="space-y-3">
        {loading ? (
          <div className="bg-white border border-slate-200 rounded-2xl py-16 text-center text-sm text-slate-500">
            正在加载审计记录...
          </div>
        ) : items.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl py-16 text-center space-y-2">
            <ShieldAlert className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-medium text-slate-600">当前筛选下暂无审计记录</p>
            <p className="text-xs text-slate-400">
              消息经过转发引擎或在「规则沙盒」勾选记录到审计日志后，将在此实时展示
            </p>
          </div>
        ) : (
          items.map((item) => {
            const meta = STATUS_META[item.status] || {
              label: item.status,
              cls: 'bg-slate-100 text-slate-700 border-slate-200',
            }
            const score = item.ai_score
            const scoreColor =
              score === null
                ? 'bg-slate-300'
                : score >= 75
                  ? 'bg-rose-500'
                  : score >= 45
                    ? 'bg-amber-500'
                    : 'bg-emerald-500'

            return (
              <div
                key={item.id}
                className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3 hover:border-slate-300 transition"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className={`px-2.5 py-0.5 rounded-lg border font-medium whitespace-nowrap ${meta.cls}`}>
                      {meta.label}
                    </span>
                    {item.rule_id && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-semibold tabular-nums">
                        规则 #{item.rule_id}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                      <span>{item.source_chat_name || '未知源'}</span>
                      <ArrowRight className="w-3 h-3 text-slate-400" />
                      <span>{item.target_chat_name || '未知目标'}</span>
                    </span>
                    {item.filter_stage && (
                      <span className="text-slate-400">· {item.filter_stage}</span>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs text-slate-400 tabular-nums">
                    <Clock className="w-3.5 h-3.5" />
                    {item.created_at} UTC
                  </span>
                </div>

                {(score !== null || item.ai_reason || item.ai_category) && (
                  <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 text-xs">
                      <AlertTriangle className="w-4 h-4 text-violet-600 shrink-0" />
                      {item.ai_category && (
                        <span className="px-2 py-0.5 rounded bg-violet-100 text-violet-800 font-semibold">
                          {item.ai_category}
                        </span>
                      )}
                      <span className="text-slate-700">{item.ai_reason || 'AI 审查完成'}</span>
                    </div>
                    {score !== null && (
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-slate-500">风险分</span>
                        <div className="w-20 h-2 bg-slate-200 rounded-full overflow-hidden">
                          <div className={`h-full ${scoreColor}`} style={{ width: `${score}%` }} />
                        </div>
                        <span className="text-xs font-bold text-slate-800 tabular-nums">{score}</span>
                      </div>
                    )}
                  </div>
                )}

                <div className="text-sm text-slate-700 bg-slate-50/50 rounded-xl p-3 border border-slate-100 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                  {item.original_text || '（无文本内容 / 纯媒体消息）'}
                </div>

                {item.error_message && (
                  <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                    错误详情：{item.error_message}
                  </div>
                )}

                {item.status === 'pending_review' && (
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      disabled={decidingId === item.id}
                      onClick={() => handleDecision(item.id, 'reject')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-xs font-medium text-slate-700 transition"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      确认拦截
                    </button>
                    <button
                      disabled={decidingId === item.id}
                      onClick={() => handleDecision(item.id, 'approve')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium transition"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      标记放行
                    </button>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

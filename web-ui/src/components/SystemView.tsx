import React, { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  RefreshCw,
  Terminal,
  XCircle,
} from 'lucide-react'
import { api } from '../api'
import type { SystemStatusData } from '../types'

interface SystemViewProps {
  onGoAIProviders: () => void
  notify: (msg: string, type?: 'success' | 'error') => void
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export const SystemView: React.FC<SystemViewProps> = ({ onGoAIProviders, notify }) => {
  const [status, setStatus] = useState<SystemStatusData | null>(null)
  const [logLines, setLogLines] = useState<string[]>([])
  const [logExists, setLogExists] = useState(false)
  const [logLevel, setLogLevel] = useState('')
  const [logQuery, setLogQuery] = useState('')
  const [loadingLogs, setLoadingLogs] = useState(false)

  const loadStatus = useCallback(async () => {
    try {
      const st = await api.getSystemStatus()
      setStatus(st)
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载系统状态失败', 'error')
    }
  }, [notify])

  const loadLogs = useCallback(async () => {
    setLoadingLogs(true)
    try {
      const res = await api.getSystemLogs({
        lines: 180,
        level: logLevel || undefined,
        q: logQuery.trim() || undefined,
      })
      setLogExists(res.exists)
      setLogLines(res.lines || [])
    } catch (err) {
      notify(err instanceof Error ? err.message : '读取系统日志失败', 'error')
    } finally {
      setLoadingLogs(false)
    }
  }, [logLevel, logQuery, notify])

  useEffect(() => {
    loadStatus()
  }, [loadStatus])

  useEffect(() => {
    loadLogs()
  }, [loadLogs])

  const configuredProviders = (status?.providers || []).filter((p) => p.configured)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">系统监控与运行日志</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            查看 Telegram Session 健康状态、系统运行参数与实时转发日志
          </p>
        </div>
        <button
          onClick={() => {
            loadStatus()
            loadLogs()
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs sm:text-sm font-medium text-slate-700"
        >
          <RefreshCw className="w-4 h-4" />
          刷新全部
        </button>
      </div>

      {/* Status Row */}
      {status && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Telegram Sessions */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Activity className="w-4 h-4 text-sky-600" />
              Telegram 会话状态
            </div>
            {(
              [
                ['User Session', status.sessions.user_session],
                ['Bot Session', status.sessions.bot_session],
              ] as const
            ).map(([title, s]) => (
              <div
                key={title}
                className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-100 text-xs"
              >
                <div>
                  <div className="font-semibold text-slate-800">{title}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {s.exists ? `${formatBytes(s.size_bytes)} · ${s.updated_at}` : '尚未生成 session 文件'}
                  </div>
                </div>
                {s.exists ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700 font-medium whitespace-nowrap">
                    <CheckCircle2 className="w-4 h-4" />
                    就绪
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-600 font-medium whitespace-nowrap">
                    <XCircle className="w-4 h-4" />
                    未初始化
                  </span>
                )}
              </div>
            ))}
          </div>

          {/* AI Providers Summary */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between space-y-3">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <KeyRound className="w-4 h-4 text-violet-600" />
                  已接入 AI 服务商
                </div>
                <span className="text-xs font-semibold text-slate-600 tabular-nums">
                  {configuredProviders.length} / {status.providers.length}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {configuredProviders.length === 0 ? (
                  <p className="text-xs text-slate-400">尚未配置任何 AI API Key 或 OpenAI OAuth</p>
                ) : (
                  configuredProviders.map((p) => (
                    <span
                      key={p.id}
                      className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-medium whitespace-nowrap"
                    >
                      {p.name}
                    </span>
                  ))
                )}
              </div>
            </div>

            <button
              onClick={onGoAIProviders}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium"
            >
              管理各家 API 与 OpenAI OAuth
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Runtime Info */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2.5 text-xs">
            <div className="text-sm font-semibold text-slate-900 pb-1">运行参数与存储</div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-500">系统版本</span>
              <span className="font-mono font-medium text-slate-800">v{status.version}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-500">系统时区</span>
              <span className="font-medium text-slate-800">{status.timezone}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-500">RSS / UFB 模块</span>
              <span className="font-medium text-slate-800">
                RSS: {status.rss_enabled ? '开' : '关'} · UFB: {status.ufb_enabled ? '开' : '关'}
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-500">SQLite 数据库</span>
              <span className="font-medium text-slate-800 tabular-nums">
                {formatBytes(status.db_size_bytes)}
              </span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-slate-500">日志文件体积</span>
              <span className="font-medium text-slate-800 tabular-nums">
                {formatBytes(status.log_size_bytes)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Live Log Viewer */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-slate-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              实时运行日志（logs/telegram_forwarder.log）
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={logLevel}
              onChange={(e) => setLogLevel(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="">全部级别</option>
              <option value="INFO">INFO</option>
              <option value="WARNING">WARNING</option>
              <option value="ERROR">ERROR</option>
            </select>
            <input
              type="text"
              value={logQuery}
              onChange={(e) => setLogQuery(e.target.value)}
              placeholder="过滤日志关键词..."
              className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg w-44"
            />
            <button
              onClick={loadLogs}
              disabled={loadingLogs}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingLogs ? 'animate-spin' : ''}`} />
              刷新
            </button>
          </div>
        </div>

        <div className="bg-slate-950 text-slate-200 p-4 font-mono text-xs leading-relaxed max-h-[420px] overflow-auto">
          {!logExists ? (
            <div className="text-slate-400 py-8 text-center">
              当前尚未生成 logs/telegram_forwarder.log（转发主进程启动后将实时写入）。
            </div>
          ) : logLines.length === 0 ? (
            <div className="text-slate-400 py-8 text-center">没有符合过滤条件的日志行</div>
          ) : (
            logLines.map((line, i) => {
              const cls = line.includes('ERROR')
                ? 'text-rose-400'
                : line.includes('WARNING')
                  ? 'text-amber-300'
                  : 'text-slate-200'
              return (
                <div key={i} className={`whitespace-pre-wrap break-all ${cls}`}>
                  {line}
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}

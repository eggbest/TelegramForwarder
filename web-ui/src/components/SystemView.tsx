import React, { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  CheckCircle2,
  Cpu,
  Plus,
  RefreshCw,
  Save,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react'
import { api } from '../api'
import type { AIConfigData, SystemStatusData } from '../types'

interface SystemViewProps {
  notify: (msg: string, type?: 'success' | 'error') => void
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export const SystemView: React.FC<SystemViewProps> = ({ notify }) => {
  const [status, setStatus] = useState<SystemStatusData | null>(null)
  const [aiConfig, setAiConfig] = useState<AIConfigData | null>(null)
  const [modelsMap, setModelsMap] = useState<Record<string, string[]>>({})
  const [newProvider, setNewProvider] = useState('')
  const [newModelInputs, setNewModelInputs] = useState<Record<string, string>>({})
  const [savingModels, setSavingModels] = useState(false)

  // Live logs
  const [logLines, setLogLines] = useState<string[]>([])
  const [logExists, setLogExists] = useState(false)
  const [logLevel, setLogLevel] = useState('')
  const [logQuery, setLogQuery] = useState('')
  const [loadingLogs, setLoadingLogs] = useState(false)

  const loadAll = useCallback(async () => {
    try {
      const [st, ai] = await Promise.all([api.getSystemStatus(), api.getAIConfig()])
      setStatus(st)
      setAiConfig(ai)
      setModelsMap(ai.models_by_provider || {})
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载系统状态失败', 'error')
    }
  }, [notify])

  const loadLogs = useCallback(async () => {
    setLoadingLogs(true)
    try {
      const res = await api.getSystemLogs({
        lines: 160,
        level: logLevel || undefined,
        q: logQuery.trim() || undefined,
      })
      setLogExists(res.exists)
      setLogLines(res.lines)
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载日志失败', 'error')
    } finally {
      setLoadingLogs(false)
    }
  }, [logLevel, logQuery, notify])

  useEffect(() => {
    loadAll()
  }, [loadAll])

  useEffect(() => {
    loadLogs()
  }, [loadLogs])

  const addModelToProvider = (provider: string) => {
    const val = (newModelInputs[provider] || '').trim()
    if (!val) return
    setModelsMap((prev) => ({
      ...prev,
      [provider]: Array.from(new Set([...(prev[provider] || []), val])),
    }))
    setNewModelInputs((prev) => ({ ...prev, [provider]: '' }))
  }

  const removeModel = (provider: string, model: string) => {
    setModelsMap((prev) => ({
      ...prev,
      [provider]: (prev[provider] || []).filter((m) => m !== model),
    }))
  }

  const addProviderGroup = () => {
    const p = newProvider.trim()
    if (!p || modelsMap[p]) return
    setModelsMap((prev) => ({ ...prev, [p]: [] }))
    setNewProvider('')
  }

  const saveModels = async () => {
    setSavingModels(true)
    try {
      await api.updateAIModels(modelsMap)
      notify('AI 模型列表已写入 config/ai_models.json')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'error')
    } finally {
      setSavingModels(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">AI 模型与系统监控</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            管理可选 AI 模型库、查看 Telegram Session 健康状态与实时运行日志
          </p>
        </div>
        <button
          onClick={() => {
            loadAll()
            loadLogs()
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700"
        >
          <RefreshCw className="w-4 h-4" />
          刷新状态
        </button>
      </div>

      {/* System Health Cards */}
      {status && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Activity className="w-4 h-4 text-sky-600" />
              Telegram 会话状态
            </div>
            <div className="space-y-2 text-xs">
              {[
                { name: 'User Session', info: status.sessions.user_session },
                { name: 'Bot Session', info: status.sessions.bot_session },
              ].map((s) => (
                <div key={s.name} className="flex items-center justify-between">
                  <span className="text-slate-600">{s.name}</span>
                  {s.info.exists ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      就绪 ({formatBytes(s.info.size_bytes)})
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-amber-600 font-medium">
                      <XCircle className="w-3.5 h-3.5" />
                      未初始化
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Cpu className="w-4 h-4 text-violet-600" />
              AI 厂商凭据检测（.env）
            </div>
            <div className="flex flex-wrap gap-1.5">
              {status.providers.map((p) => (
                <span
                  key={p.name}
                  className={`px-2 py-1 rounded-lg text-xs font-medium border ${
                    p.configured
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-slate-50 text-slate-400 border-slate-200'
                  }`}
                >
                  {p.name} {p.configured ? '✓' : '未配置'}
                </span>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2 text-xs">
            <div className="text-sm font-semibold text-slate-900 mb-1">运行参数</div>
            <div className="flex justify-between text-slate-600">
              <span>版本 / 时区</span>
              <span className="font-medium text-slate-800">
                v{status.version} · {status.timezone}
              </span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>默认 AI 模型</span>
              <span className="font-medium text-slate-800">{aiConfig?.default_model || '-'}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>数据库 / 日志体积</span>
              <span className="font-medium text-slate-800 tabular-nums">
                {formatBytes(status.db_size_bytes)} / {formatBytes(status.log_size_bytes)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* AI Models Manager */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">AI 模型库管理（config/ai_models.json）</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              自定义各厂商可选模型名称，保存后在规则编辑器的 AI 审查与改写下拉列表中即刻可用
            </p>
          </div>
          <button
            onClick={saveModels}
            disabled={savingModels}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-medium transition"
          >
            <Save className="w-3.5 h-3.5" />
            {savingModels ? '保存中...' : '保存模型配置'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Object.entries(modelsMap).map(([provider, models]) => (
            <div key={provider} className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/40">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-800">{provider}</span>
                <button
                  type="button"
                  onClick={() =>
                    setModelsMap((prev) => {
                      const next = { ...prev }
                      delete next[provider]
                      return next
                    })
                  }
                  className="p-1 text-slate-400 hover:text-rose-600"
                  title="移除厂商分组"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {models.map((m) => (
                  <span
                    key={m}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs text-slate-700"
                  >
                    {m}
                    <button
                      type="button"
                      onClick={() => removeModel(provider, m)}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newModelInputs[provider] || ''}
                  onChange={(e) =>
                    setNewModelInputs((prev) => ({ ...prev, [provider]: e.target.value }))
                  }
                  placeholder="新增模型 ID，如 gemini-2.5-flash"
                  className="flex-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
                <button
                  type="button"
                  onClick={() => addModelToProvider(provider)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 text-white text-xs hover:bg-slate-700"
                >
                  添加
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="flex gap-2 max-w-sm pt-1">
          <input
            type="text"
            value={newProvider}
            onChange={(e) => setNewProvider(e.target.value)}
            placeholder="新增厂商分组（如 openrouter）"
            className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
          />
          <button
            type="button"
            onClick={addProviderGroup}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Plus className="w-3.5 h-3.5" />
            添加分组
          </button>
        </div>
      </div>

      {/* Live System Log Tail */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-slate-700" />
            <h3 className="text-sm font-semibold text-slate-900">实时运行日志</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={logLevel}
              onChange={(e) => setLogLevel(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50"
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
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 w-44"
            />
            <button
              onClick={loadLogs}
              disabled={loadingLogs}
              className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
            >
              刷新日志
            </button>
          </div>
        </div>
        <div className="bg-slate-950 text-slate-200 p-4 font-mono text-xs leading-relaxed max-h-80 overflow-y-auto">
          {!logExists ? (
            <div className="text-slate-500">尚未生成 logs/telegram_forwarder.log（Bot 运行后会自动写入）。</div>
          ) : logLines.length === 0 ? (
            <div className="text-slate-500">当前过滤条件下无匹配日志行。</div>
          ) : (
            logLines.map((line, i) => (
              <div
                key={i}
                className={
                  line.includes('ERROR')
                    ? 'text-rose-400'
                    : line.includes('WARNING')
                      ? 'text-amber-300'
                      : 'text-slate-300'
                }
              >
                {line}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

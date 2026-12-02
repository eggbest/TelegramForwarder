import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  CloudDownload,
  Copy,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  LogOut,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wifi,
  X,
  XCircle,
} from 'lucide-react'
import { api } from '../api'
import type { AIConfigData, AIProviderStatus, OpenAIOAuthStatus } from '../types'

interface AIProvidersViewProps {
  onRefreshWorkspace: () => void
  notify: (msg: string, type?: 'success' | 'error') => void
}

type SubTab = 'providers' | 'oauth' | 'models'
type OAuthMethod = 'device' | 'pkce' | 'import'

const GROUP_LABELS: Record<string, string> = {
  all: '全部',
  configured: '已配置',
  global: '国际大厂',
  china: '国产模型',
  aggregator: '聚合/中转',
  local: '本地部署',
  oauth: 'OAuth 订阅',
}

const PROTOCOL_LABELS: Record<string, string> = {
  openai: 'OpenAI',
  openai_oauth: 'OpenAI OAuth',
  anthropic: 'Anthropic 原生',
  gemini: 'Gemini SDK/兼容',
  openai_compatible: 'OpenAI 兼容',
}

function formatExpiry(ts: number): string {
  if (!ts) return '未知'
  try {
    return new Date(ts * 1000).toLocaleString('zh-CN', { hour12: false })
  } catch {
    return String(ts)
  }
}

export const AIProvidersView: React.FC<AIProvidersViewProps> = ({
  onRefreshWorkspace,
  notify,
}) => {
  const [subTab, setSubTab] = useState<SubTab>('providers')
  const [config, setConfig] = useState<AIConfigData | null>(null)
  const [loading, setLoading] = useState(true)

  // Default model & custom searchable picker
  const [defaultModel, setDefaultModel] = useState('')
  const [savingDefault, setSavingDefault] = useState(false)
  const [modelPickerOpen, setModelPickerOpen] = useState(false)
  const [modelPickerSearch, setModelPickerSearch] = useState('')
  const modelPickerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!modelPickerOpen) return
    const onDocClick = (e: MouseEvent) => {
      if (modelPickerRef.current && !modelPickerRef.current.contains(e.target as Node)) {
        setModelPickerOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [modelPickerOpen])

  // Providers filter & drafts
  const [groupFilter, setGroupFilter] = useState('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [drafts, setDrafts] = useState<
    Record<string, { api_key: string; base_url: string; auth_mode: string; showKey: boolean }>
  >({})
  const [savingId, setSavingId] = useState<string | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [fetchingId, setFetchingId] = useState<string | null>(null)
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; latency_ms: number; message: string }>
  >({})

  // Custom provider modal
  const [showAddModal, setShowAddModal] = useState(false)
  const [customId, setCustomId] = useState('')
  const [customName, setCustomName] = useState('')
  const [customBaseUrl, setCustomBaseUrl] = useState('')
  const [customApiKey, setCustomApiKey] = useState('')
  const [customProtocol, setCustomProtocol] = useState('openai_compatible')
  const [customModelsText, setCustomModelsText] = useState('')
  const [creatingCustom, setCreatingCustom] = useState(false)

  // OpenAI OAuth state
  const [oauthMethod, setOauthMethod] = useState<OAuthMethod>('device')
  const [deviceInfo, setDeviceInfo] = useState<{
    device_auth_id: string
    user_code: string
    verification_url: string
    interval: number
    client_id: string
  } | null>(null)
  const [devicePolling, setDevicePolling] = useState(false)
  const [deviceStatusMsg, setDeviceStatusMsg] = useState('')
  const pollTimerRef = useRef<number | null>(null)

  const [pkceInfo, setPkceInfo] = useState<{
    authorize_url: string
    state: string
    redirect_uri: string
  } | null>(null)
  const [pkceCallbackInput, setPkceCallbackInput] = useState('')
  const [pkceBusy, setPkceBusy] = useState(false)

  const [importJson, setImportJson] = useState('')
  const [importAccess, setImportAccess] = useState('')
  const [importRefresh, setImportRefresh] = useState('')
  const [importAccountId, setImportAccountId] = useState('')
  const [importBusy, setImportBusy] = useState(false)
  const [oauthActionBusy, setOauthActionBusy] = useState(false)

  // Models catalog editor
  const [modelsMap, setModelsMap] = useState<Record<string, string[]>>({})
  const [newProviderGroup, setNewProviderGroup] = useState('')
  const [newModelInputs, setNewModelInputs] = useState<Record<string, string>>({})
  const [savingModels, setSavingModels] = useState(false)

  const stopDevicePolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
    setDevicePolling(false)
  }, [])

  useEffect(() => {
    return () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current)
      }
    }
  }, [])

  const loadConfig = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api.getAIConfig()
      setConfig(data)
      setDefaultModel(data.default_model || '')
      setModelsMap(data.models_by_provider || {})
      setDrafts((prev) => {
        const next: Record<string, { api_key: string; base_url: string; auth_mode: string; showKey: boolean }> = {}
        for (const p of data.providers) {
          next[p.id] = {
            api_key: '',
            base_url: p.base_url || '',
            auth_mode: p.auth_mode || 'api_key',
            showKey: prev[p.id]?.showKey || false,
          }
        }
        return next
      })
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载 AI 渠道配置失败', 'error')
    } finally {
      setLoading(false)
    }
  }, [notify])

  useEffect(() => {
    loadConfig()
  }, [loadConfig])

  const allModelNames = useMemo(() => {
    const set = new Set<string>()
    Object.values(modelsMap).forEach((list) => list.forEach((m) => set.add(m)))
    return Array.from(set)
  }, [modelsMap])

  const providers = config?.providers || []
  const oauthStatus: OpenAIOAuthStatus | undefined = config?.openai_oauth
  const configuredCount = providers.filter((p) => p.configured).length

  const groupedModelOptions = useMemo(() => {
    const configuredSet = new Set(providers.filter((p) => p.configured).map((p) => p.id))
    const q = modelPickerSearch.trim().toLowerCase()
    const entries = Object.entries(modelsMap)
      .map(([groupKey, list]) => {
        const matched = q
          ? list.filter((m) => m.toLowerCase().includes(q) || groupKey.toLowerCase().includes(q))
          : list
        return {
          groupKey,
          configured: configuredSet.has(groupKey),
          models: matched,
        }
      })
      .filter((g) => g.models.length > 0)

    entries.sort((a, b) => {
      if (a.configured !== b.configured) return a.configured ? -1 : 1
      return a.groupKey.localeCompare(b.groupKey)
    })
    return entries
  }, [modelsMap, providers, modelPickerSearch])

  const filteredProviders = useMemo(() => {
    return providers.filter((p) => {
      if (groupFilter === 'configured' && !p.configured) return false
      if (groupFilter !== 'all' && groupFilter !== 'configured') {
        if (groupFilter === 'aggregator') {
          if (p.group !== 'aggregator' && p.group !== 'custom') return false
        } else if (p.group !== groupFilter) {
          return false
        }
      }
      if (!searchQuery.trim()) return true
      const q = searchQuery.trim().toLowerCase()
      return (
        p.id.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.default_base_url.toLowerCase().includes(q)
      )
    })
  }, [providers, groupFilter, searchQuery])

  const handleSaveDefaultModel = async () => {
    if (!defaultModel.trim()) return
    setSavingDefault(true)
    try {
      const res = await api.updateDefaultModel(defaultModel.trim())
      setDefaultModel(res.default_model)
      notify(`全局默认模型已更新为 ${res.default_model}`)
      onRefreshWorkspace()
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存默认模型失败', 'error')
    } finally {
      setSavingDefault(false)
    }
  }

  const updateDraft = (
    pid: string,
    patch: Partial<{ api_key: string; base_url: string; auth_mode: string; showKey: boolean }>,
  ) => {
    setDrafts((prev) => ({
      ...prev,
      [pid]: {
        api_key: prev[pid]?.api_key || '',
        base_url: prev[pid]?.base_url || '',
        auth_mode: prev[pid]?.auth_mode || 'api_key',
        showKey: prev[pid]?.showKey || false,
        ...patch,
      },
    }))
  }

  const handleSaveProvider = async (p: AIProviderStatus, clearKey = false) => {
    const d = drafts[p.id]
    setSavingId(p.id)
    try {
      await api.updateAIProvider(p.id, {
        api_key: !clearKey && d?.api_key.trim() ? d.api_key.trim() : undefined,
        clear_api_key: clearKey,
        base_url: d?.base_url ?? p.base_url,
        auth_mode: p.supports_oauth ? d?.auth_mode || p.auth_mode : undefined,
        enabled: true,
      })
      notify(clearKey ? `已清空 ${p.name} 的 Web 面板密钥` : `${p.name} 配置已保存并实时生效`)
      await loadConfig()
      onRefreshWorkspace()
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'error')
    } finally {
      setSavingId(null)
    }
  }

  const handleTestProvider = async (p: AIProviderStatus) => {
    setTestingId(p.id)
    try {
      const res = await api.testAIProvider(p.id)
      setTestResults((prev) => ({ ...prev, [p.id]: res }))
      if (res.ok) notify(`${p.name} 连通正常 (${res.latency_ms}ms)`)
      else notify(`${p.name} 测试失败：${res.message}`, 'error')
    } catch (err) {
      const msg = err instanceof Error ? err.message : '连通测试失败'
      setTestResults((prev) => ({ ...prev, [p.id]: { ok: false, latency_ms: 0, message: msg } }))
      notify(msg, 'error')
    } finally {
      setTestingId(null)
    }
  }

  const handleFetchModels = async (p: AIProviderStatus) => {
    setFetchingId(p.id)
    try {
      const res = await api.fetchAIProviderModels(p.id, true)
      notify(`已从 ${p.name} 拉取并同步 ${res.models.length} 个模型到目录`)
      await loadConfig()
      onRefreshWorkspace()
    } catch (err) {
      notify(err instanceof Error ? err.message : '拉取模型列表失败', 'error')
    } finally {
      setFetchingId(null)
    }
  }

  const handleDeleteCustom = async (p: AIProviderStatus) => {
    if (!window.confirm(`确定删除自定义服务商「${p.name} (${p.id})」吗？`)) return
    try {
      await api.deleteCustomProvider(p.id)
      notify(`已删除自定义渠道 ${p.name}`)
      await loadConfig()
      onRefreshWorkspace()
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  const handleCreateCustom = async (e: React.FormEvent) => {
    e.preventDefault()
    setCreatingCustom(true)
    try {
      const models = customModelsText
        .split(/[\r\n,，]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      await api.createCustomProvider({
        id: customId.trim(),
        name: customName.trim(),
        base_url: customBaseUrl.trim(),
        api_key: customApiKey.trim(),
        protocol: customProtocol,
        models,
      })
      notify(`已新增自定义渠道「${customName.trim()}」`)
      setShowAddModal(false)
      setCustomId('')
      setCustomName('')
      setCustomBaseUrl('')
      setCustomApiKey('')
      setCustomModelsText('')
      await loadConfig()
      onRefreshWorkspace()
    } catch (err) {
      notify(err instanceof Error ? err.message : '创建失败', 'error')
    } finally {
      setCreatingCustom(false)
    }
  }

  // -------------------- OpenAI OAuth Handlers --------------------

  const handleStartDeviceAuth = async () => {
    stopDevicePolling()
    setOauthActionBusy(true)
    setDeviceStatusMsg('')
    try {
      const res = await api.startOpenAIDeviceAuth()
      setDeviceInfo(res)
      setDeviceStatusMsg('请打开下方 OpenAI 设备授权页并输入设备码，系统正在自动轮询状态...')
      setDevicePolling(true)
      const intervalMs = Math.max(4, res.interval || 5) * 1000
      pollTimerRef.current = window.setInterval(async () => {
        try {
          const pollRes = await api.pollOpenAIDeviceAuth(res.device_auth_id, res.user_code, res.client_id)
          if (pollRes.status === 'connected') {
            stopDevicePolling()
            setDeviceInfo(null)
            setDeviceStatusMsg('')
            notify('OpenAI OAuth 设备码登录成功！')
            await loadConfig()
            onRefreshWorkspace()
          }
        } catch (err) {
          stopDevicePolling()
          setDeviceStatusMsg(err instanceof Error ? err.message : '轮询中断')
        }
      }, intervalMs)
    } catch (err) {
      notify(err instanceof Error ? err.message : '获取设备码失败', 'error')
    } finally {
      setOauthActionBusy(false)
    }
  }

  const handlePollDeviceOnce = async () => {
    if (!deviceInfo) return
    try {
      const res = await api.pollOpenAIDeviceAuth(
        deviceInfo.device_auth_id,
        deviceInfo.user_code,
        deviceInfo.client_id,
      )
      if (res.status === 'connected') {
        stopDevicePolling()
        setDeviceInfo(null)
        setDeviceStatusMsg('')
        notify('OpenAI OAuth 登录成功！')
        await loadConfig()
        onRefreshWorkspace()
      } else {
        setDeviceStatusMsg(res.message || '尚未在浏览器确认，请完成后再试')
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : '检查状态失败', 'error')
    }
  }

  const handleStartPKCE = async () => {
    setPkceBusy(true)
    try {
      const res = await api.startOpenAIPKCE()
      setPkceInfo(res)
      notify('已生成 OpenAI OAuth 授权链接')
    } catch (err) {
      notify(err instanceof Error ? err.message : '生成授权链接失败', 'error')
    } finally {
      setPkceBusy(false)
    }
  }

  const handleExchangePKCE = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pkceCallbackInput.trim()) return
    setPkceBusy(true)
    try {
      await api.exchangeOpenAIPKCE(pkceCallbackInput.trim(), pkceInfo?.state)
      notify('OpenAI OAuth 授权登录成功！')
      setPkceCallbackInput('')
      setPkceInfo(null)
      await loadConfig()
      onRefreshWorkspace()
    } catch (err) {
      notify(err instanceof Error ? err.message : '换取 Token 失败', 'error')
    } finally {
      setPkceBusy(false)
    }
  }

  const handleImportOAuth = async (e: React.FormEvent) => {
    e.preventDefault()
    setImportBusy(true)
    try {
      await api.importOpenAIOAuth({
        raw_json: importJson.trim() || undefined,
        access_token: importAccess.trim() || undefined,
        refresh_token: importRefresh.trim() || undefined,
        account_id: importAccountId.trim() || undefined,
      })
      notify('OpenAI OAuth 凭据导入成功！')
      setImportJson('')
      setImportAccess('')
      setImportRefresh('')
      setImportAccountId('')
      await loadConfig()
      onRefreshWorkspace()
    } catch (err) {
      notify(err instanceof Error ? err.message : '导入失败', 'error')
    } finally {
      setImportBusy(false)
    }
  }

  const handleRefreshOAuth = async () => {
    setOauthActionBusy(true)
    try {
      await api.refreshOpenAIOAuth()
      notify('OpenAI OAuth Token 已刷新')
      await loadConfig()
    } catch (err) {
      notify(err instanceof Error ? err.message : '刷新失败', 'error')
    } finally {
      setOauthActionBusy(false)
    }
  }

  const handleLogoutOAuth = async () => {
    if (!window.confirm('确定退出当前 OpenAI OAuth 登录并清除本地保存的 Token 吗？')) return
    setOauthActionBusy(true)
    try {
      await api.logoutOpenAIOAuth()
      notify('已退出 OpenAI OAuth 登录')
      await loadConfig()
      onRefreshWorkspace()
    } catch (err) {
      notify(err instanceof Error ? err.message : '退出失败', 'error')
    } finally {
      setOauthActionBusy(false)
    }
  }

  // -------------------- Models Catalog Handlers --------------------

  const addModelToProvider = (provider: string) => {
    const val = (newModelInputs[provider] || '').trim()
    if (!val) return
    setModelsMap((prev) => {
      const list = prev[provider] || []
      if (list.includes(val)) return prev
      return { ...prev, [provider]: [...list, val] }
    })
    setNewModelInputs((prev) => ({ ...prev, [provider]: '' }))
  }

  const removeModelFromProvider = (provider: string, model: string) => {
    setModelsMap((prev) => ({
      ...prev,
      [provider]: (prev[provider] || []).filter((m) => m !== model),
    }))
  }

  const addProviderGroup = () => {
    const key = newProviderGroup.trim().toLowerCase()
    if (!key) return
    if (modelsMap[key]) {
      notify('该服务商分组已存在', 'error')
      return
    }
    setModelsMap((prev) => ({ ...prev, [key]: [] }))
    setNewProviderGroup('')
  }

  const handleSaveModels = async () => {
    setSavingModels(true)
    try {
      const res = await api.updateAIModels(modelsMap)
      setModelsMap(res.models_by_provider)
      notify('模型目录已保存到 config/ai_models.json')
      onRefreshWorkspace()
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存模型目录失败', 'error')
    } finally {
      setSavingModels(false)
    }
  }

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text)
    notify(`已复制${label}`)
  }

  if (loading && !config) {
    return <div className="py-16 text-center text-sm text-slate-500">正在加载 AI 渠道与认证中心...</div>
  }

  return (
    <div className="space-y-6">
      <datalist id="all-ai-models-list">
        {allModelNames.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">AI 渠道与认证中心</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            支持 16 家主流大模型 API、自定义中转站与 OpenAI OAuth (ChatGPT 订阅) 登录，所有修改即时生效
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium shadow-sm transition whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            添加自定义渠道
          </button>
        </div>
      </div>

      {/* Global Default Model Bar + Sub-tabs */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 text-xs sm:text-sm font-medium w-full lg:w-auto">
          <button
            onClick={() => setSubTab('providers')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition whitespace-nowrap ${
              subTab === 'providers' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            各家 API 渠道
            <span className="px-1.5 py-0.2 rounded-md bg-emerald-50 text-emerald-700 text-[11px] font-semibold tabular-nums">
              {configuredCount}/{providers.length}
            </span>
          </button>
          <button
            onClick={() => setSubTab('oauth')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition whitespace-nowrap ${
              subTab === 'oauth' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            OpenAI OAuth
            <span
              className={`px-1.5 py-0.2 rounded-md text-[11px] font-semibold ${
                oauthStatus?.connected
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-slate-200/80 text-slate-500'
              }`}
            >
              {oauthStatus?.connected ? '已登录' : '未登录'}
            </span>
          </button>
          <button
            onClick={() => setSubTab('models')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition whitespace-nowrap ${
              subTab === 'models' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            模型目录 ({allModelNames.length})
          </button>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full lg:w-auto lg:justify-end">
          <span className="text-xs font-medium text-slate-500 whitespace-nowrap">全局默认模型</span>
          <div ref={modelPickerRef} className="relative flex-1 sm:flex-initial sm:w-60 min-w-0">
            <div className="relative flex items-center">
              <input
                type="text"
                value={defaultModel}
                onFocus={() => {
                  setModelPickerSearch('')
                  setModelPickerOpen(true)
                }}
                onChange={(e) => {
                  setDefaultModel(e.target.value)
                  setModelPickerSearch(e.target.value)
                  setModelPickerOpen(true)
                }}
                placeholder="搜索或输入模型名（如 gpt-4o-mini）"
                className="w-full pl-3 pr-8 py-1.5 text-xs sm:text-sm border border-slate-300 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/25 focus:border-sky-500"
              />
              <button
                type="button"
                onClick={() => {
                  setModelPickerSearch('')
                  setModelPickerOpen((o) => !o)
                }}
                aria-label="展开全部可用模型"
                className="absolute right-2 p-0.5 text-slate-400 hover:text-slate-700"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>

            {modelPickerOpen && (
              <div className="absolute right-0 mt-1.5 w-80 max-w-[90vw] bg-white border border-slate-200 rounded-2xl shadow-xl z-40 overflow-hidden">
                <div className="p-2 border-b border-slate-100 flex items-center gap-2">
                  <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <input
                    type="text"
                    value={modelPickerSearch}
                    onChange={(e) => setModelPickerSearch(e.target.value)}
                    placeholder={`筛选 ${allModelNames.length} 个模型（优先显示已配置渠道）...`}
                    className="flex-1 text-xs bg-transparent focus:outline-none text-slate-800"
                  />
                  {modelPickerSearch && (
                    <button
                      type="button"
                      onClick={() => setModelPickerSearch('')}
                      className="text-[11px] text-slate-400 hover:text-slate-700"
                    >
                      清空
                    </button>
                  )}
                </div>
                <div className="max-h-72 overflow-y-auto p-1.5 space-y-2">
                  {groupedModelOptions.length === 0 ? (
                    <div className="py-4 text-center text-xs text-slate-400">
                      未匹配目录模型，可直接输入自定义模型名并点击「设为默认」
                    </div>
                  ) : (
                    groupedModelOptions.map((g) => (
                      <div key={g.groupKey} className="space-y-0.5">
                        <div className="px-2 py-1 flex items-center justify-between text-[11px] font-semibold text-slate-400 uppercase">
                          <span>{g.groupKey}</span>
                          {g.configured && (
                            <span className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 normal-case">
                              已配置
                            </span>
                          )}
                        </div>
                        {g.models.map((m) => (
                          <button
                            key={`${g.groupKey}-${m}`}
                            type="button"
                            onClick={() => {
                              setDefaultModel(m)
                              setModelPickerOpen(false)
                            }}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center justify-between transition ${
                              defaultModel === m
                                ? 'bg-sky-50 text-sky-700'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <span className="truncate">{m}</span>
                            {defaultModel === m && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                          </button>
                        ))}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
          <button
            onClick={handleSaveDefaultModel}
            disabled={savingDefault}
            className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium whitespace-nowrap shrink-0"
          >
            {savingDefault ? '保存中' : '设为默认'}
          </button>
        </div>
      </div>

      {/* ==================== TAB 1: PROVIDERS GRID ==================== */}
      {subTab === 'providers' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(GROUP_LABELS).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setGroupFilter(key)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition whitespace-nowrap ${
                    groupFilter === key
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索服务商、协议或接口地址..."
                className="w-full pl-9 pr-3 py-1.5 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredProviders.map((p) => {
              const d = drafts[p.id] || {
                api_key: '',
                base_url: p.base_url || '',
                auth_mode: p.auth_mode || 'api_key',
                showKey: false,
              }
              const testRes = testResults[p.id]
              const isOAuthOnly = p.id === 'openai_oauth'
              const isOpenAIOAuthMode = p.id === 'openai' && d.auth_mode === 'oauth'

              return (
                <div
                  key={p.id}
                  className={`bg-white border rounded-2xl p-5 space-y-4 transition ${
                    p.configured ? 'border-emerald-200/90' : 'border-slate-200'
                  }`}
                >
                  {/* Card Top */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold text-slate-900">{p.name}</h3>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-medium whitespace-nowrap">
                          {PROTOCOL_LABELS[p.protocol] || p.protocol}
                        </span>
                        {p.configured ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold whitespace-nowrap">
                            <CheckCircle2 className="w-3 h-3" />
                            {p.source === 'oauth'
                              ? 'OAuth 已登录'
                              : p.source === 'web'
                                ? '已配置 · 面板'
                                : p.source === 'env'
                                  ? '已配置 · .env'
                                  : '已启用'}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-400 text-[11px] whitespace-nowrap">
                            未配置
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">{p.description}</p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {p.docs_url && (
                        <a
                          href={p.docs_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-sky-600 hover:bg-sky-50 whitespace-nowrap"
                        >
                          Key
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      {p.is_custom && (
                        <button
                          onClick={() => handleDeleteCustom(p)}
                          className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title="删除自定义渠道"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* OpenAI Dual Auth Mode Switcher */}
                  {p.id === 'openai' && (
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/80 text-xs">
                      <span className="font-medium text-slate-700">认证方式</span>
                      <div className="inline-flex rounded-lg bg-white border border-slate-200 p-0.5">
                        <button
                          type="button"
                          onClick={() => updateDraft(p.id, { auth_mode: 'api_key' })}
                          className={`px-2.5 py-1 rounded-md font-medium transition ${
                            d.auth_mode !== 'oauth'
                              ? 'bg-sky-600 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          API Key
                        </button>
                        <button
                          type="button"
                          onClick={() => updateDraft(p.id, { auth_mode: 'oauth' })}
                          className={`px-2.5 py-1 rounded-md font-medium transition ${
                            d.auth_mode === 'oauth'
                              ? 'bg-emerald-600 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          OpenAI OAuth
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Body Inputs */}
                  {isOAuthOnly || isOpenAIOAuthMode ? (
                    <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-200/80 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs">
                          <div className="font-semibold text-emerald-950">
                            {oauthStatus?.connected
                              ? `已绑定 ChatGPT 账号：${oauthStatus.email || oauthStatus.account_id || 'OAuth 用户'}`
                              : '尚未登录 OpenAI OAuth 账号'}
                          </div>
                          <div className="text-[11px] text-emerald-700 mt-0.5">
                            {oauthStatus?.connected
                              ? `订阅类型：${oauthStatus.plan_type || 'ChatGPT'} · 到期：${formatExpiry(oauthStatus.expires_at)}`
                              : '支持设备码登录（推荐 VPS）、浏览器 PKCE 登录及 auth.json 导入'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSubTab('oauth')}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium whitespace-nowrap"
                        >
                          {oauthStatus?.connected ? '管理 OAuth' : '前往 OAuth 登录'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-xs font-medium text-slate-600">
                            API Key {p.allow_empty_key ? '（本地部署可留空）' : ''}
                          </label>
                          {p.has_api_key && (
                            <span className="text-[11px] text-slate-400 font-mono">
                              当前: {p.api_key_masked}
                            </span>
                          )}
                        </div>
                        <div className="relative">
                          <input
                            type={d.showKey ? 'text' : 'password'}
                            value={d.api_key}
                            onChange={(e) => updateDraft(p.id, { api_key: e.target.value })}
                            placeholder={
                              p.has_api_key
                                ? '已配置密钥（留空则保持不变，输入新值可覆盖）'
                                : p.allow_empty_key
                                  ? '本地 Ollama 默认无需密钥'
                                  : `输入 ${p.name} API Key...`
                            }
                            className="w-full pl-3 pr-9 py-2 text-xs sm:text-sm border border-slate-300 rounded-xl bg-slate-50/50 focus:bg-white"
                          />
                          <button
                            type="button"
                            onClick={() => updateDraft(p.id, { showKey: !d.showKey })}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                            title={d.showKey ? '隐藏' : '显示'}
                          >
                            {d.showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          API Base URL
                          {p.id === 'gemini' && (
                            <span className="text-[11px] text-slate-400 font-normal ml-1">
                              （留空走官方 Gemini SDK，填写则走 OpenAI 兼容协议）
                            </span>
                          )}
                        </label>
                        <input
                          type="text"
                          value={d.base_url}
                          onChange={(e) => updateDraft(p.id, { base_url: e.target.value })}
                          placeholder={p.default_base_url || 'https://api.example.com/v1'}
                          className="w-full px-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-xl bg-slate-50/50 focus:bg-white font-mono"
                        />
                      </div>
                    </div>
                  )}

                  {/* Test Result Inline */}
                  {testRes && (
                    <div
                      className={`px-3 py-2 rounded-xl text-xs flex items-center justify-between gap-2 border ${
                        testRes.ok
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-rose-50 border-rose-200 text-rose-800'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        {testRes.ok ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span className="truncate">{testRes.message}</span>
                      </span>
                      {testRes.latency_ms > 0 && (
                        <span className="tabular-nums font-semibold shrink-0">{testRes.latency_ms}ms</span>
                      )}
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={testingId === p.id}
                        onClick={() => handleTestProvider(p)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Wifi className="w-3.5 h-3.5 text-sky-600" />
                        {testingId === p.id ? '测试中...' : '测试连通'}
                      </button>
                      {!isOAuthOnly && (
                        <button
                          type="button"
                          disabled={fetchingId === p.id}
                          onClick={() => handleFetchModels(p)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          title="从远程 /models 接口拉取模型并写入模型目录"
                        >
                          <CloudDownload className="w-3.5 h-3.5 text-violet-600" />
                          {fetchingId === p.id ? '拉取中...' : '同步模型'}
                        </button>
                      )}
                      {p.source === 'web' && !isOAuthOnly && (
                        <button
                          type="button"
                          onClick={() => handleSaveProvider(p, true)}
                          className="px-2 py-1.5 rounded-lg text-xs text-rose-600 hover:bg-rose-50 whitespace-nowrap"
                        >
                          清空密钥
                        </button>
                      )}
                    </div>

                    {!isOAuthOnly && (
                      <button
                        type="button"
                        disabled={savingId === p.id}
                        onClick={() => handleSaveProvider(p, false)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-medium whitespace-nowrap"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {savingId === p.id ? '保存中...' : '保存配置'}
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: OPENAI OAUTH LOGIN ==================== */}
      {subTab === 'oauth' && (
        <div className="space-y-5">
          {/* Status Card */}
          <div
            className={`rounded-2xl border p-5 flex flex-wrap items-center justify-between gap-4 ${
              oauthStatus?.connected
                ? 'bg-emerald-50/70 border-emerald-200'
                : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-start gap-3.5">
              <div
                className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                  oauthStatus?.connected
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900">
                    OpenAI OAuth (ChatGPT / Codex 订阅登录)
                  </h3>
                  <span
                    className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                      oauthStatus?.connected
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {oauthStatus?.connected ? '已连接' : '未登录'}
                  </span>
                </div>
                {oauthStatus?.connected ? (
                  <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-xs text-emerald-900">
                    <div>
                      账号邮箱：<span className="font-semibold">{oauthStatus.email || '未返回'}</span>
                    </div>
                    <div>
                      订阅计划：<span className="font-semibold uppercase">{oauthStatus.plan_type || 'ChatGPT'}</span>
                    </div>
                    <div>
                      Account ID：<span className="font-mono">{oauthStatus.account_id || '默认工作区'}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>Token 到期：</span>
                      <span className={`font-medium tabular-nums whitespace-nowrap ${oauthStatus.is_expired ? 'text-rose-700' : ''}`}>
                        {formatExpiry(oauthStatus.expires_at)}
                      </span>
                      {oauthStatus.has_refresh_token && (
                        <span className="px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800 text-[10px] font-medium whitespace-nowrap">
                          自动续期
                        </span>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 mt-1">
                    使用你的 ChatGPT Plus / Pro / Team 账号直接通过 OAuth 2.0 登录，无需单独充值 OpenAI API Key，即可在转发规则与 AI 审查中调用 Codex / GPT-5 系列模型。
                  </p>
                )}
              </div>
            </div>

            {oauthStatus?.connected && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={testingId === 'openai_oauth'}
                  onClick={() => {
                    const p = providers.find((x) => x.id === 'openai_oauth')
                    if (p) handleTestProvider(p)
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-50 text-xs font-medium"
                >
                  <Wifi className="w-3.5 h-3.5" />
                  {testingId === 'openai_oauth' ? '测试中...' : '测试连通性'}
                </button>
                {oauthStatus.has_refresh_token && (
                  <button
                    type="button"
                    disabled={oauthActionBusy}
                    onClick={handleRefreshOAuth}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    刷新 Token
                  </button>
                )}
                <button
                  type="button"
                  disabled={oauthActionBusy}
                  onClick={handleLogoutOAuth}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-medium"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  退出登录
                </button>
              </div>
            )}
          </div>

          {testResults['openai_oauth'] && (
            <div
              className={`px-4 py-3 rounded-xl text-xs border flex items-center justify-between ${
                testResults['openai_oauth'].ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              <span>{testResults['openai_oauth'].message}</span>
              {testResults['openai_oauth'].latency_ms > 0 && (
                <span className="font-semibold tabular-nums">{testResults['openai_oauth'].latency_ms}ms</span>
              )}
            </div>
          )}

          {/* 3 Login Methods */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 text-xs font-medium w-full sm:w-auto">
                {(
                  [
                    ['device', '方式 1：设备码登录（推荐）'],
                    ['pkce', '方式 2：浏览器 OAuth'],
                    ['import', '方式 3：导入 auth.json'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    onClick={() => setOauthMethod(k)}
                    className={`px-3 py-1.5 rounded-lg transition whitespace-nowrap ${
                      oauthMethod === k
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-slate-400">
                凭据仅保存于服务端 ./db/ai_providers.json（已加入 .gitignore）
              </span>
            </div>

            <div className="p-5">
              {/* Method 1: Device Auth */}
              {oauthMethod === 'device' && (
                <div className="space-y-4">
                  <p className="text-xs text-slate-600 leading-relaxed">
                    最适合 Docker / 云服务器无头环境：点击下方按钮向 OpenAI 获取一次性设备码，随后在任意浏览器打开{' '}
                    <code className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800">
                      https://auth.openai.com/codex/device
                    </code>{' '}
                    输入验证码完成授权，面板会自动完成 Token 换取与保存。
                    <span className="text-slate-400 block mt-1">
                      提示：需在 ChatGPT 账号「Settings → Security」中开启设备码登录；如未开启请直接使用「方式 2：浏览器 OAuth (PKCE)」。
                    </span>
                  </p>

                  {!deviceInfo ? (
                    <button
                      type="button"
                      disabled={oauthActionBusy}
                      onClick={handleStartDeviceAuth}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-medium shadow-sm"
                    >
                      <Sparkles className="w-4 h-4" />
                      {oauthActionBusy ? '正在请求 OpenAI 设备码...' : '获取 OpenAI 设备登录码'}
                    </button>
                  ) : (
                    <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <div>
                          <div className="text-xs text-slate-500">请在 OpenAI 授权页面输入以下设备码：</div>
                          <div className="mt-1.5 flex items-center gap-3">
                            <span className="text-2xl sm:text-3xl font-bold tracking-[0.2em] text-slate-900 font-mono select-all">
                              {deviceInfo.user_code}
                            </span>
                            <button
                              type="button"
                              onClick={() => copyText(deviceInfo.user_code, '设备码')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              复制
                            </button>
                          </div>
                        </div>

                        <a
                          href={deviceInfo.verification_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium shadow-sm"
                        >
                          打开 OpenAI 授权页
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 text-xs">
                        <span className="text-slate-600 flex items-center gap-2">
                          {devicePolling && (
                            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                          )}
                          {deviceStatusMsg || '等待浏览器授权...'}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handlePollDeviceOnce}
                            className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 font-medium"
                          >
                            立即检查状态
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              stopDevicePolling()
                              setDeviceInfo(null)
                            }}
                            className="px-3 py-1.5 rounded-lg text-slate-500 hover:text-slate-800"
                          >
                            取消
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Method 2: Browser PKCE */}
              {oauthMethod === 'pkce' && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-800">第 1 步：生成 PKCE 授权链接并登录 ChatGPT</div>
                    <p className="text-xs text-slate-500">
                      点击按钮生成符合 OpenAI 官方 OAuth 2.0 + PKCE (S256) 规范的授权地址，在新窗口登录并同意授权。
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={pkceBusy}
                        onClick={handleStartPKCE}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium"
                      >
                        <Link2 className="w-4 h-4" />
                        {pkceBusy ? '生成中...' : '生成 OpenAI OAuth 授权链接'}
                      </button>
                      {pkceInfo && (
                        <>
                          <a
                            href={pkceInfo.authorize_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium"
                          >
                            打开 OpenAI 登录页
                            <ExternalLink className="w-4 h-4" />
                          </a>
                          <button
                            type="button"
                            onClick={() => copyText(pkceInfo.authorize_url, '授权链接')}
                            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            复制链接
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <form onSubmit={handleExchangePKCE} className="space-y-2 pt-3 border-t border-slate-100">
                    <div className="text-xs font-semibold text-slate-800">
                      第 2 步：粘贴跳转后的回调 URL 完成登录
                    </div>
                    <p className="text-xs text-slate-500">
                      授权完成后浏览器会跳转到{' '}
                      <code className="px-1 py-0.5 rounded bg-slate-100">
                        http://localhost:1455/auth/callback?code=...&state=...
                      </code>
                      （远程部署时页面显示无法访问属正常现象），请直接复制浏览器地址栏中的<strong>完整链接</strong>粘贴到下方：
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        required
                        value={pkceCallbackInput}
                        onChange={(e) => setPkceCallbackInput(e.target.value)}
                        placeholder="粘贴 http://localhost:1455/auth/callback?code=...&state=... 或纯 code"
                        className="flex-1 px-3.5 py-2 text-xs sm:text-sm border border-slate-300 rounded-xl font-mono"
                      />
                      <button
                        type="submit"
                        disabled={pkceBusy}
                        className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-medium whitespace-nowrap"
                      >
                        {pkceBusy ? '换取中...' : '完成授权登录'}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* Method 3: Import auth.json / Manual Token */}
              {oauthMethod === 'import' && (
                <form onSubmit={handleImportOAuth} className="space-y-4">
                  <p className="text-xs text-slate-500">
                    如果你已在本机通过 Codex CLI 登录过，可直接粘贴{' '}
                    <code className="px-1.5 py-0.5 rounded bg-slate-100">~/.codex/auth.json</code>{' '}
                    文件内容，或手动填入 Access Token / Refresh Token：
                  </p>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      粘贴 ~/.codex/auth.json 内容（推荐）
                    </label>
                    <textarea
                      rows={4}
                      value={importJson}
                      onChange={(e) => setImportJson(e.target.value)}
                      placeholder={'{\n  "tokens": {\n    "access_token": "eyJ...",\n    "refresh_token": "rt_...",\n    "account_id": "..."\n  }\n}'}
                      className="w-full px-3.5 py-2.5 text-xs font-mono border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        或手动填入 Access Token
                      </label>
                      <input
                        type="password"
                        value={importAccess}
                        onChange={(e) => setImportAccess(e.target.value)}
                        placeholder="eyJhbGciOi..."
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Refresh Token（可选，用于自动续期）
                      </label>
                      <input
                        type="password"
                        value={importRefresh}
                        onChange={(e) => setImportRefresh(e.target.value)}
                        placeholder="rt_..."
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        ChatGPT-Account-ID（可选，自动从 JWT 解析）
                      </label>
                      <input
                        type="text"
                        value={importAccountId}
                        onChange={(e) => setImportAccountId(e.target.value)}
                        placeholder="留空自动解析"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl font-mono"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={importBusy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-medium"
                    >
                      <Upload className="w-4 h-4" />
                      {importBusy ? '导入中...' : '导入并连接 OAuth'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: MODELS CATALOG ==================== */}
      {subTab === 'models' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                AI 模型目录（config/ai_models.json）
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                管理各服务商下可供规则与 AI 审查选择的模型名称，也可在「各家 API 渠道」点击「同步模型」自动拉取
              </p>
            </div>
            <button
              onClick={handleSaveModels}
              disabled={savingModels}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs sm:text-sm font-medium shadow-sm"
            >
              <Save className="w-4 h-4" />
              {savingModels ? '保存中...' : '保存模型目录'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {Object.entries(modelsMap).map(([provider, models]) => (
              <div key={provider} className="border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    {provider}
                  </span>
                  <span className="text-[11px] text-slate-400 tabular-nums">{models.length} 个模型</span>
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                  {models.length === 0 ? (
                    <span className="text-xs text-slate-400">暂无模型</span>
                  ) : (
                    models.map((m) => (
                      <span
                        key={m}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-xs"
                      >
                        {m}
                        <button
                          onClick={() => removeModelFromProvider(provider, m)}
                          className="text-slate-400 hover:text-rose-600"
                          title="移除"
                        >
                          ×
                        </button>
                      </span>
                    ))
                  )}
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newModelInputs[provider] || ''}
                    onChange={(e) =>
                      setNewModelInputs((prev) => ({ ...prev, [provider]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        addModelToProvider(provider)
                      }
                    }}
                    placeholder={`添加 ${provider} 模型名...`}
                    className="flex-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={() => addModelToProvider(provider)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            <input
              type="text"
              value={newProviderGroup}
              onChange={(e) => setNewProviderGroup(e.target.value)}
              placeholder="新增模型分组 ID（如 openrouter / siliconflow）"
              className="w-72 px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <button
              type="button"
              onClick={addProviderGroup}
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              + 新增分组
            </button>
          </div>
        </div>
      )}

      {/* ==================== ADD CUSTOM PROVIDER MODAL ==================== */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">添加自定义 AI API 渠道</h3>
              <button
                onClick={() => setShowAddModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateCustom} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    渠道唯一 ID（英文/数字）
                  </label>
                  <input
                    type="text"
                    required
                    value={customId}
                    onChange={(e) => setCustomId(e.target.value)}
                    placeholder="例如 my_newapi"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">显示名称</label>
                  <input
                    type="text"
                    required
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder="例如 自建 New-API 中转"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">接口协议</label>
                  <select
                    value={customProtocol}
                    onChange={(e) => setCustomProtocol(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                  >
                    <option value="openai_compatible">OpenAI 兼容</option>
                    <option value="anthropic">Anthropic 原生</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">API Base URL</label>
                  <input
                    type="url"
                    required
                    value={customBaseUrl}
                    onChange={(e) => setCustomBaseUrl(e.target.value)}
                    placeholder="https://api.your-relay.com/v1"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">API Key</label>
                <input
                  type="password"
                  value={customApiKey}
                  onChange={(e) => setCustomApiKey(e.target.value)}
                  placeholder="sk-..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  预设模型列表（可选，逗号或换行分隔，也可创建后点击「同步模型」）
                </label>
                <textarea
                  rows={2}
                  value={customModelsText}
                  onChange={(e) => setCustomModelsText(e.target.value)}
                  placeholder="gpt-4o-mini, claude-3-7-sonnet-latest"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-xl"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-sm text-slate-700"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={creatingCustom}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium"
                >
                  {creatingCustom ? '添加中...' : '确认添加'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

import React, { useMemo, useState } from 'react'
import {
  ArrowRight,
  CheckSquare,
  Copy,
  PauseCircle,
  PlayCircle,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import { api } from '../api'
import type { ChatItem, MetaData, RuleSummary } from '../types'

interface RulesViewProps {
  rules: RuleSummary[]
  chats: ChatItem[]
  meta: MetaData | null
  showCreateModal: boolean
  onCloseCreateModal: () => void
  onOpenCreateModal: () => void
  onSelectRule: (ruleId: number) => void
  onRefresh: () => void
  notify: (msg: string, type?: 'success' | 'error') => void
}

const MODE_LABELS: Record<string, string> = {
  blacklist: '仅黑名单',
  whitelist: '仅白名单',
  blacklist_then_whitelist: '先黑后白',
  whitelist_then_blacklist: '先白后黑',
}

export const RulesView: React.FC<RulesViewProps> = ({
  rules,
  chats,
  meta,
  showCreateModal,
  onCloseCreateModal,
  onOpenCreateModal,
  onSelectRule,
  onRefresh,
  notify,
}) => {
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'enabled' | 'disabled' | 'ai_filter'>('all')
  const [togglingId, setTogglingId] = useState<number | null>(null)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [batchBusy, setBatchBusy] = useState(false)

  // Create modal state
  const [srcMode, setSrcMode] = useState<'existing' | 'new'>(chats.length > 0 ? 'existing' : 'new')
  const [dstMode, setDstMode] = useState<'existing' | 'new'>(chats.length > 0 ? 'existing' : 'new')
  const [srcChatId, setSrcChatId] = useState<string>(chats[0]?.id ? String(chats[0].id) : '')
  const [dstChatId, setDstChatId] = useState<string>(
    chats[1]?.id ? String(chats[1].id) : chats[0]?.id ? String(chats[0].id) : '',
  )
  const [srcTgId, setSrcTgId] = useState('')
  const [srcName, setSrcName] = useState('')
  const [dstTgId, setDstTgId] = useState('')
  const [dstName, setDstName] = useState('')
  const [forwardMode, setForwardMode] = useState('blacklist')
  const [useBot, setUseBot] = useState(true)
  const [enableAiFilterOnCreate, setEnableAiFilterOnCreate] = useState(false)
  const [enableDedupOnCreate, setEnableDedupOnCreate] = useState(false)
  const [syncEditOnCreate, setSyncEditOnCreate] = useState(true)
  const [creating, setCreating] = useState(false)

  // Duplicate modal state
  const [dupRule, setDupRule] = useState<RuleSummary | null>(null)
  const [dupSrcId, setDupSrcId] = useState('')
  const [dupDstId, setDupDstId] = useState('')
  const [duplicating, setDuplicating] = useState(false)

  const filtered = useMemo(() => {
    return rules.filter((r) => {
      if (statusFilter === 'enabled' && !r.enable_rule) return false
      if (statusFilter === 'disabled' && r.enable_rule) return false
      if (statusFilter === 'ai_filter' && !r.enable_ai_filter) return false
      if (!query.trim()) return true
      const q = query.trim().toLowerCase()
      return (
        String(r.id).includes(q) ||
        (r.source_chat?.name || '').toLowerCase().includes(q) ||
        (r.source_chat?.telegram_chat_id || '').toLowerCase().includes(q) ||
        (r.target_chat?.name || '').toLowerCase().includes(q) ||
        (r.target_chat?.telegram_chat_id || '').toLowerCase().includes(q)
      )
    })
  }, [rules, query, statusFilter])

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((r) => selectedIds.includes(r.id))

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedIds((prev) => prev.filter((id) => !filtered.some((r) => r.id === id)))
    } else {
      const merged = new Set([...selectedIds, ...filtered.map((r) => r.id)])
      setSelectedIds(Array.from(merged))
    }
  }

  const toggleSelectOne = (e: React.MouseEvent, id: number) => {
    e.stopPropagation()
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    )
  }

  const handleBatch = async (action: 'enable' | 'disable' | 'delete') => {
    if (selectedIds.length === 0) return
    if (
      action === 'delete' &&
      !window.confirm(`确定批量删除已选中的 ${selectedIds.length} 条转发规则及其关联配置吗？`)
    ) {
      return
    }
    setBatchBusy(true)
    try {
      const res = await api.batchRules(selectedIds, action)
      const actionText = action === 'enable' ? '启用' : action === 'disable' ? '暂停' : '删除'
      notify(`已批量${actionText} ${res.affected} 条规则`)
      setSelectedIds([])
      onRefresh()
    } catch (err) {
      notify(err instanceof Error ? err.message : '批量操作失败', 'error')
    } finally {
      setBatchBusy(false)
    }
  }

  const handleToggle = async (e: React.MouseEvent, rule: RuleSummary) => {
    e.stopPropagation()
    setTogglingId(rule.id)
    try {
      await api.updateRule(rule.id, { enable_rule: !rule.enable_rule })
      notify(`规则 #${rule.id} 已${!rule.enable_rule ? '启用' : '暂停'}`)
      onRefresh()
    } catch (err) {
      notify(err instanceof Error ? err.message : '切换状态失败', 'error')
    } finally {
      setTogglingId(null)
    }
  }

  const handleDelete = async (e: React.MouseEvent, rule: RuleSummary) => {
    e.stopPropagation()
    const label = `${rule.source_chat?.name || rule.source_chat_id} → ${rule.target_chat?.name || rule.target_chat_id}`
    if (!window.confirm(`确定删除规则 #${rule.id}（${label}）及其所有关键词/替换规则吗？`)) return
    try {
      await api.deleteRule(rule.id)
      setSelectedIds((prev) => prev.filter((id) => id !== rule.id))
      notify(`规则 #${rule.id} 已删除`)
      onRefresh()
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setCreating(true)
    try {
      const payload: Record<string, unknown> = {
        forward_mode: forwardMode,
        use_bot: useBot,
        enable_rule: true,
        enable_ai_filter: enableAiFilterOnCreate,
        enable_dedup: enableDedupOnCreate,
        sync_edit: syncEditOnCreate,
        sync_edit_window_hours: 24,
      }
      if (srcMode === 'existing' && srcChatId) {
        payload.source_chat_id = Number(srcChatId)
      } else {
        payload.source_telegram_chat_id = srcTgId.trim()
        payload.source_name = srcName.trim() || undefined
      }
      if (dstMode === 'existing' && dstChatId) {
        payload.target_chat_id = Number(dstChatId)
      } else {
        payload.target_telegram_chat_id = dstTgId.trim()
        payload.target_name = dstName.trim() || undefined
      }
      const created = await api.createRule(payload)
      notify(`规则 #${created.id} 创建成功`)
      onCloseCreateModal()
      onRefresh()
      onSelectRule(created.id)
    } catch (err) {
      notify(err instanceof Error ? err.message : '创建失败', 'error')
    } finally {
      setCreating(false)
    }
  }

  const openDup = (e: React.MouseEvent, rule: RuleSummary) => {
    e.stopPropagation()
    setDupRule(rule)
    setDupSrcId(String(rule.source_chat_id))
    setDupDstId(String(rule.target_chat_id))
  }

  const handleDuplicate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!dupRule) return
    setDuplicating(true)
    try {
      const cloned = await api.duplicateRule(dupRule.id, Number(dupSrcId), Number(dupDstId))
      notify(`已克隆为新规则 #${cloned.id}`)
      setDupRule(null)
      onRefresh()
      onSelectRule(cloned.id)
    } catch (err) {
      notify(err instanceof Error ? err.message : '克隆失败', 'error')
    } finally {
      setDuplicating(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">转发规则</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            共 <span className="tabular-nums font-medium text-slate-700">{rules.length}</span> 条规则，支持批量启停、克隆与点击进入可视化配置
          </p>
        </div>
        <button
          onClick={onOpenCreateModal}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium shadow-sm transition whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          新建规则
        </button>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索规则 ID、频道名或 Chat ID..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
          />
        </div>

        <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-medium overflow-x-auto max-w-full">
          {(
            [
              ['all', '全部'],
              ['enabled', '已启用'],
              ['disabled', '已暂停'],
              ['ai_filter', 'AI 审查'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              onClick={() => setStatusFilter(val)}
              className={`px-3 py-1.5 rounded-lg transition whitespace-nowrap ${
                statusFilter === val
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Batch Action Bar */}
      {selectedIds.length > 0 && (
        <div className="bg-sky-50 border border-sky-200 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-sky-900">
            <CheckSquare className="w-4 h-4 text-sky-600" />
            <span>
              已选择 <span className="font-bold tabular-nums">{selectedIds.length}</span> 条规则
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={batchBusy}
              onClick={() => handleBatch('enable')}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-emerald-200 text-emerald-700 hover:bg-emerald-50 text-xs font-medium whitespace-nowrap"
            >
              <PlayCircle className="w-3.5 h-3.5" />
              批量启用
            </button>
            <button
              type="button"
              disabled={batchBusy}
              onClick={() => handleBatch('disable')}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-amber-200 text-amber-700 hover:bg-amber-50 text-xs font-medium whitespace-nowrap"
            >
              <PauseCircle className="w-3.5 h-3.5" />
              批量暂停
            </button>
            <button
              type="button"
              disabled={batchBusy}
              onClick={() => handleBatch('delete')}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-medium whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              批量删除
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-2.5 py-1.5 rounded-lg text-xs text-slate-600 hover:bg-white/70 whitespace-nowrap"
            >
              取消选择
            </button>
          </div>
        </div>
      )}

      {/* Rules Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 pl-4 pr-2 w-10">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    onChange={toggleSelectAll}
                    aria-label="全选规则"
                    className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                  />
                </th>
                <th className="py-3 px-3 w-16 whitespace-nowrap">状态</th>
                <th className="py-3 px-4 whitespace-nowrap">规则路径（源 → 目标）</th>
                <th className="py-3 px-4 whitespace-nowrap">模式</th>
                <th className="py-3 px-4 whitespace-nowrap">已配置模块</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-500">
                    没有匹配的转发规则
                  </td>
                </tr>
              ) : (
                filtered.map((rule) => {
                  const checked = selectedIds.includes(rule.id)
                  return (
                    <tr
                      key={rule.id}
                      onClick={() => onSelectRule(rule.id)}
                      className={`hover:bg-slate-50/80 cursor-pointer transition ${
                        checked ? 'bg-sky-50/40' : ''
                      }`}
                    >
                      <td className="py-3.5 pl-4 pr-2" onClick={(e) => toggleSelectOne(e, rule.id)}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {}}
                          aria-label={`选择规则 #${rule.id}`}
                          className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                        />
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={togglingId === rule.id}
                          onClick={(e) => handleToggle(e, rule)}
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                            rule.enable_rule ? 'bg-emerald-500' : 'bg-slate-300'
                          }`}
                          title={rule.enable_rule ? '点击暂停' : '点击启用'}
                        >
                          <span
                            className="inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform"
                            style={{
                              transform: rule.enable_rule ? 'translateX(18px)' : 'translateX(3px)',
                            }}
                          />
                        </button>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2 font-medium text-slate-900 whitespace-nowrap">
                          <span className="text-xs text-slate-400 font-semibold tabular-nums">
                            #{rule.id}
                          </span>
                          <span className="truncate max-w-[160px] sm:max-w-[200px]">
                            {rule.source_chat?.name || rule.source_chat_id}
                          </span>
                          <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="truncate max-w-[160px] sm:max-w-[200px]">
                            {rule.target_chat?.name || rule.target_chat_id}
                          </span>
                        </div>
                        <div className="text-xs text-slate-400 mt-0.5 tabular-nums whitespace-nowrap">
                          {rule.source_chat?.telegram_chat_id} → {rule.target_chat?.telegram_chat_id}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5 text-xs">
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-medium whitespace-nowrap">
                            {MODE_LABELS[rule.forward_mode] || rule.forward_mode}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 whitespace-nowrap">
                            {rule.use_bot ? 'Bot' : 'User'}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          {rule.enable_ai_filter && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-50 text-violet-700 font-medium whitespace-nowrap">
                              <ShieldCheck className="w-3 h-3" />
                              AI审查
                            </span>
                          )}
                          {rule.enable_dedup && (
                            <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 font-medium whitespace-nowrap">
                              去重
                            </span>
                          )}
                          {rule.sync_edit && (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-medium whitespace-nowrap tabular-nums">
                              编辑同步 {rule.sync_edit_window_hours}h
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 tabular-nums whitespace-nowrap">
                            关键词 {rule.counts.keywords}
                          </span>
                          {rule.is_replace && (
                            <span className="px-2 py-0.5 rounded-md bg-cyan-50 text-cyan-700 tabular-nums whitespace-nowrap">
                              替换 {rule.counts.replace_rules}
                            </span>
                          )}
                          {(rule.enable_media_type_filter ||
                            rule.enable_media_size_filter ||
                            rule.enable_extension_filter) && (
                            <span className="px-2 py-0.5 rounded-md bg-teal-50 text-teal-700 whitespace-nowrap">
                              媒体过滤
                            </span>
                          )}
                          {(rule.is_ai || rule.is_summary) && (
                            <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 font-medium whitespace-nowrap">
                              AI{rule.is_summary ? '+总结' : '改写'}
                            </span>
                          )}
                          {rule.enable_push && (
                            <span className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 whitespace-nowrap">
                              推送 {rule.counts.push_configs}
                            </span>
                          )}
                          {rule.rss_enabled && (
                            <span className="px-2 py-0.5 rounded-md bg-orange-50 text-orange-700 whitespace-nowrap">
                              RSS
                            </span>
                          )}
                          {rule.enable_delay && (
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 tabular-nums whitespace-nowrap">
                              延迟 {rule.delay_seconds}s
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              onSelectRule(rule.id)
                            }}
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-sky-50 hover:text-sky-600"
                            title="配置规则"
                          >
                            <Settings2 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={(e) => openDup(e, rule)}
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                            title="克隆规则"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                          <button
                            onClick={(e) => handleDelete(e, rule)}
                            className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            title="删除规则"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Rule Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">新建转发规则</h3>
              <button
                onClick={onCloseCreateModal}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="p-6 space-y-4">
              {/* Source Chat */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">源聊天（监听来源）</label>
                  {chats.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSrcMode(srcMode === 'existing' ? 'new' : 'existing')}
                      className="text-xs text-sky-600 hover:text-sky-700"
                    >
                      {srcMode === 'existing' ? '+ 手动输入新 Chat ID' : '从已有列表选择'}
                    </button>
                  )}
                </div>
                {srcMode === 'existing' && chats.length > 0 ? (
                  <select
                    value={srcChatId}
                    onChange={(e) => setSrcChatId(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                  >
                    <option value="">请选择源聊天</option>
                    {chats.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.telegram_chat_id})
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={srcTgId}
                      onChange={(e) => setSrcTgId(e.target.value)}
                      placeholder="Chat ID，如 -100123456"
                      className="px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                    <input
                      type="text"
                      value={srcName}
                      onChange={(e) => setSrcName(e.target.value)}
                      placeholder="备注名（可选）"
                      className="px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                )}
              </div>

              {/* Target Chat */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">目标聊天（转发目的地）</label>
                  {chats.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setDstMode(dstMode === 'existing' ? 'new' : 'existing')}
                      className="text-xs text-sky-600 hover:text-sky-700"
                    >
                      {dstMode === 'existing' ? '+ 手动输入新 Chat ID' : '从已有列表选择'}
                    </button>
                  )}
                </div>
                {dstMode === 'existing' && chats.length > 0 ? (
                  <select
                    value={dstChatId}
                    onChange={(e) => setDstChatId(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                  >
                    <option value="">请选择目标聊天</option>
                    {chats.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.telegram_chat_id})
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={dstTgId}
                      onChange={(e) => setDstTgId(e.target.value)}
                      placeholder="Chat ID，如 -100987654"
                      className="px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                    <input
                      type="text"
                      value={dstName}
                      onChange={(e) => setDstName(e.target.value)}
                      placeholder="备注名（可选）"
                      className="px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">过滤模式</label>
                  <select
                    value={forwardMode}
                    onChange={(e) => setForwardMode(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                  >
                    {(meta?.enums.forward_modes || []).map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">发送身份</label>
                  <select
                    value={useBot ? 'bot' : 'user'}
                    onChange={(e) => setUseBot(e.target.value === 'bot')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                  >
                    <option value="bot">使用 Bot 发送</option>
                    <option value="user">使用用户账号发送</option>
                  </select>
                </div>
              </div>

              {/* Quick safety toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <label className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl border border-slate-200 hover:border-violet-300 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={enableAiFilterOnCreate}
                    onChange={(e) => setEnableAiFilterOnCreate(e.target.checked)}
                    className="rounded border-slate-300 text-violet-600"
                  />
                  <div>
                    <div className="font-semibold text-slate-800">启用 AI 内容审查</div>
                    <div className="text-[11px] text-slate-500">自动拦截广告/垃圾/违规</div>
                  </div>
                </label>
                <label className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl border border-slate-200 hover:border-indigo-300 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={enableDedupOnCreate}
                    onChange={(e) => setEnableDedupOnCreate(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <div>
                    <div className="font-semibold text-slate-800">启用智能指纹去重</div>
                    <div className="text-[11px] text-slate-500">60 分钟内自动去重</div>
                  </div>
                </label>
                <label className="sm:col-span-2 flex items-center gap-2.5 px-3 py-2.5 rounded-xl border border-slate-200 hover:border-emerald-300 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={syncEditOnCreate}
                    onChange={(e) => setSyncEditOnCreate(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  <div>
                    <div className="font-semibold text-slate-800">同步原消息编辑（24h 内）</div>
                    <div className="text-[11px] text-slate-500">
                      检测源频道 24 小时内的编辑，自动更新目标消息与前台信息流
                    </div>
                  </div>
                </label>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onCloseCreateModal}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-sm text-slate-700 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-medium"
                >
                  {creating ? '创建中...' : '创建并进入配置'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Duplicate Rule Modal */}
      {dupRule && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">克隆规则 #{dupRule.id}</h3>
              <button
                onClick={() => setDupRule(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleDuplicate} className="p-6 space-y-4">
              <p className="text-xs text-slate-500">
                将复制该规则的所有基础配置、关键词、替换规则、媒体过滤、AI 审查与去重设置到新的源→目标组合。
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">新源聊天</label>
                <select
                  value={dupSrcId}
                  onChange={(e) => setDupSrcId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                >
                  {chats.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.telegram_chat_id})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">新目标聊天</label>
                <select
                  value={dupDstId}
                  onChange={(e) => setDupDstId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                >
                  {chats.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.telegram_chat_id})
                    </option>
                  ))}
                </select>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDupRule(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-sm text-slate-700"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={duplicating}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium"
                >
                  {duplicating ? '克隆中...' : '确认克隆'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

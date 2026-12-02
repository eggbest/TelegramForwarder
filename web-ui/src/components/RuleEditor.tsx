import React, { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  CopyCheck,
  FileImage,
  Filter,
  Plus,
  RefreshCw,
  Replace,
  Rss,
  Save,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react'
import { api } from '../api'
import type { ChatItem, MetaData, ModerationPreset, RuleDetail, RuleSummary } from '../types'

interface RuleEditorProps {
  ruleId: number
  allRules: RuleSummary[]
  chats: ChatItem[]
  meta: MetaData | null
  onBack: () => void
  onRefreshList: () => void
  notify: (msg: string, type?: 'success' | 'error') => void
}

type EditorTab =
  | 'general'
  | 'keywords'
  | 'replace'
  | 'media'
  | 'moderation'
  | 'ai'
  | 'integrations'

const SwitchRow: React.FC<{
  label: string
  desc?: string
  checked: boolean
  onChange: (v: boolean) => void
  accent?: 'sky' | 'violet' | 'indigo'
}> = ({ label, desc, checked, onChange, accent = 'sky' }) => {
  const activeBg =
    accent === 'violet'
      ? 'bg-violet-600'
      : accent === 'indigo'
        ? 'bg-indigo-600'
        : 'bg-sky-600'
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div>
        <div className="text-sm font-medium text-slate-800">{label}</div>
        {desc && <div className="text-xs text-slate-500 mt-0.5">{desc}</div>}
      </div>
      <button
        type="button"
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
          checked ? activeBg : 'bg-slate-300'
        }`}
      >
        <span
          className="inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform"
          style={{ transform: checked ? 'translateX(18px)' : 'translateX(3px)' }}
        />
      </button>
    </div>
  )
}

export const RuleEditor: React.FC<RuleEditorProps> = ({
  ruleId,
  allRules,
  chats,
  meta,
  onBack,
  onRefreshList,
  notify,
}) => {
  const [rule, setRule] = useState<RuleDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [tab, setTab] = useState<EditorTab>('general')

  // Keywords form
  const [kwInput, setKwInput] = useState('')
  const [kwIsBlacklist, setKwIsBlacklist] = useState(true)
  const [kwIsRegex, setKwIsRegex] = useState(false)
  const [kwSearch, setKwSearch] = useState('')

  // Replace form
  const [repPattern, setRepPattern] = useState('')
  const [repContent, setRepContent] = useState('')

  // Media extension form
  const [extInput, setExtInput] = useState('')

  // Push config form
  const [pushChannel, setPushChannel] = useState('')
  const [pushMode, setPushMode] = useState<'Single' | 'Multiple'>('Single')

  // Sync form
  const [syncTargetId, setSyncTargetId] = useState('')

  const loadRule = async () => {
    setLoading(true)
    try {
      const data = await api.getRule(ruleId)
      setRule(data)
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载规则失败', 'error')
      onBack()
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadRule()
  }, [ruleId])

  if (loading || !rule) {
    return <div className="py-16 text-center text-sm text-slate-500">正在加载规则 #{ruleId}...</div>
  }

  const patchField = <K extends keyof RuleDetail>(key: K, value: RuleDetail[K]) => {
    setRule((prev) => (prev ? { ...prev, [key]: value } : prev))
  }

  const toggleModerationCategory = (cat: string) => {
    const current = rule.ai_filter_categories || []
    const next = current.includes(cat) ? current.filter((c) => c !== cat) : [...current, cat]
    patchField('ai_filter_categories', next)
  }

  const applyModerationPreset = (preset: ModerationPreset) => {
    setRule((prev) =>
      prev
        ? {
            ...prev,
            enable_ai_filter: true,
            ai_filter_categories: [...preset.categories],
            ai_filter_threshold: preset.threshold,
            ai_filter_prompt: preset.prompt,
          }
        : prev,
    )
    notify(`已套用「${preset.name}」审查方案，请点击右上角保存`)
  }

  const saveRuleFields = async () => {
    if (!rule) return
    setSaving(true)
    try {
      const updated = await api.updateRule(rule.id, {
        source_chat_id: rule.source_chat_id,
        target_chat_id: rule.target_chat_id,
        enable_rule: rule.enable_rule,
        forward_mode: rule.forward_mode,
        add_mode: rule.add_mode,
        handle_mode: rule.handle_mode,
        use_bot: rule.use_bot,
        message_mode: rule.message_mode,
        is_preview: rule.is_preview,
        is_replace: rule.is_replace,
        is_original_link: rule.is_original_link,
        is_original_sender: rule.is_original_sender,
        is_original_time: rule.is_original_time,
        is_delete_original: rule.is_delete_original,
        is_filter_user_info: rule.is_filter_user_info,
        enable_comment_button: rule.enable_comment_button,
        enable_reverse_blacklist: rule.enable_reverse_blacklist,
        enable_reverse_whitelist: rule.enable_reverse_whitelist,
        userinfo_template: rule.userinfo_template,
        time_template: rule.time_template,
        original_link_template: rule.original_link_template,
        enable_delay: rule.enable_delay,
        delay_seconds: rule.delay_seconds,
        is_ufb: rule.is_ufb,
        ufb_domain: rule.ufb_domain,
        ufb_item: rule.ufb_item,
        enable_media_type_filter: rule.enable_media_type_filter,
        enable_media_size_filter: rule.enable_media_size_filter,
        max_media_size: rule.max_media_size,
        is_send_over_media_size_message: rule.is_send_over_media_size_message,
        enable_extension_filter: rule.enable_extension_filter,
        extension_filter_mode: rule.extension_filter_mode,
        media_allow_text: rule.media_allow_text,
        // AI Moderation & Dedup
        enable_ai_filter: rule.enable_ai_filter,
        ai_filter_model: rule.ai_filter_model,
        ai_filter_mode: rule.ai_filter_mode,
        ai_filter_categories: rule.ai_filter_categories,
        ai_filter_prompt: rule.ai_filter_prompt,
        ai_filter_threshold: rule.ai_filter_threshold,
        ai_filter_on_error: rule.ai_filter_on_error,
        enable_dedup: rule.enable_dedup,
        dedup_window_minutes: rule.dedup_window_minutes,
        // AI Rewrite & Summary
        is_ai: rule.is_ai,
        ai_model: rule.ai_model,
        ai_prompt: rule.ai_prompt,
        enable_ai_upload_image: rule.enable_ai_upload_image,
        is_keyword_after_ai: rule.is_keyword_after_ai,
        is_summary: rule.is_summary,
        summary_time: rule.summary_time,
        summary_prompt: rule.summary_prompt,
        is_top_summary: rule.is_top_summary,
        // Integrations
        enable_push: rule.enable_push,
        enable_only_push: rule.enable_only_push,
        enable_sync: rule.enable_sync,
        sync_edit: rule.sync_edit,
        sync_edit_window_hours: rule.sync_edit_window_hours,
        only_rss: rule.only_rss,
      })
      await api.updateMediaTypes(rule.id, rule.media_types)
      await api.updateRSSConfig(rule.id, rule.rss_config)
      setRule(updated)
      notify(`规则 #${rule.id} 配置已保存`)
      onRefreshList()
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleAddKeywords = async (e: React.FormEvent) => {
    e.preventDefault()
    const list = kwInput
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (list.length === 0) return
    try {
      const res = await api.addKeywords(rule.id, list, kwIsRegex, kwIsBlacklist)
      setRule(res.rule)
      setKwInput('')
      notify(`已添加 ${res.added} 个关键词${res.skipped > 0 ? `（跳过重复 ${res.skipped} 个）` : ''}`)
      onRefreshList()
    } catch (err) {
      notify(err instanceof Error ? err.message : '添加失败', 'error')
    }
  }

  const handleDeleteKeyword = async (kwId: number) => {
    try {
      await api.deleteKeyword(rule.id, kwId)
      setRule((prev) =>
        prev ? { ...prev, keywords: prev.keywords.filter((k) => k.id !== kwId) } : prev,
      )
      onRefreshList()
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  const handleClearKeywords = async (isBlacklist: boolean) => {
    if (!window.confirm(`确定清空该规则下所有${isBlacklist ? '黑名单' : '白名单'}关键词吗？`)) return
    try {
      const res = await api.clearKeywords(rule.id, isBlacklist)
      setRule((prev) =>
        prev
          ? { ...prev, keywords: prev.keywords.filter((k) => k.is_blacklist !== isBlacklist) }
          : prev,
      )
      notify(`已清空 ${res.deleted} 个关键词`)
      onRefreshList()
    } catch (err) {
      notify(err instanceof Error ? err.message : '清空失败', 'error')
    }
  }

  const handleAddReplace = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!repPattern.trim()) return
    try {
      const created = await api.addReplace(rule.id, repPattern, repContent)
      setRule((prev) => (prev ? { ...prev, replace_rules: [...prev.replace_rules, created] } : prev))
      setRepPattern('')
      setRepContent('')
      notify('替换规则已添加')
      onRefreshList()
    } catch (err) {
      notify(err instanceof Error ? err.message : '添加替换规则失败', 'error')
    }
  }

  const handleDeleteReplace = async (repId: number) => {
    try {
      await api.deleteReplace(rule.id, repId)
      setRule((prev) =>
        prev ? { ...prev, replace_rules: prev.replace_rules.filter((r) => r.id !== repId) } : prev,
      )
      onRefreshList()
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  const handleAddExtensions = async (e: React.FormEvent) => {
    e.preventDefault()
    const list = extInput
      .split(/[\s,，]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (list.length === 0) return
    try {
      const res = await api.addMediaExtensions(rule.id, list)
      setRule(res.rule)
      setExtInput('')
      notify(`已添加 ${res.added} 个扩展名`)
    } catch (err) {
      notify(err instanceof Error ? err.message : '添加失败', 'error')
    }
  }

  const handleDeleteExtension = async (extId: number) => {
    try {
      await api.deleteMediaExtension(rule.id, extId)
      setRule((prev) =>
        prev
          ? { ...prev, media_extensions: prev.media_extensions.filter((e) => e.id !== extId) }
          : prev,
      )
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  const handleAddPush = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pushChannel.trim()) return
    try {
      const created = await api.addPushConfig(rule.id, {
        push_channel: pushChannel.trim(),
        enable_push_channel: true,
        media_send_mode: pushMode,
      })
      setRule((prev) => (prev ? { ...prev, push_configs: [...prev.push_configs, created] } : prev))
      setPushChannel('')
      notify('推送通道已添加')
      onRefreshList()
    } catch (err) {
      notify(err instanceof Error ? err.message : '添加失败', 'error')
    }
  }

  const handleTogglePush = async (pushId: number, current: boolean) => {
    try {
      const updated = await api.updatePushConfig(rule.id, pushId, { enable_push_channel: !current })
      setRule((prev) =>
        prev
          ? { ...prev, push_configs: prev.push_configs.map((p) => (p.id === pushId ? updated : p)) }
          : prev,
      )
    } catch (err) {
      notify(err instanceof Error ? err.message : '更新失败', 'error')
    }
  }

  const handleDeletePush = async (pushId: number) => {
    try {
      await api.deletePushConfig(rule.id, pushId)
      setRule((prev) =>
        prev ? { ...prev, push_configs: prev.push_configs.filter((p) => p.id !== pushId) } : prev,
      )
      onRefreshList()
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  const handleAddSync = async () => {
    if (!syncTargetId) return
    try {
      const created = await api.addRuleSync(rule.id, Number(syncTargetId))
      setRule((prev) => (prev ? { ...prev, rule_syncs: [...prev.rule_syncs, created] } : prev))
      setSyncTargetId('')
      notify('已添加同步目标规则')
    } catch (err) {
      notify(err instanceof Error ? err.message : '添加同步失败', 'error')
    }
  }

  const handleDeleteSync = async (syncId: number) => {
    try {
      await api.deleteRuleSync(rule.id, syncId)
      setRule((prev) =>
        prev ? { ...prev, rule_syncs: prev.rule_syncs.filter((s) => s.id !== syncId) } : prev,
      )
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  const tabs: Array<{
    id: EditorTab
    label: string
    icon: React.ComponentType<{ className?: string }>
    dot?: boolean
  }> = [
    { id: 'general', label: '基础与模板', icon: Sliders },
    { id: 'keywords', label: `关键词(${rule.keywords.length})`, icon: Filter },
    { id: 'replace', label: `内容替换(${rule.replace_rules.length})`, icon: Replace },
    { id: 'media', label: '媒体过滤', icon: FileImage },
    {
      id: 'moderation',
      label: 'AI 审查过滤',
      icon: ShieldCheck,
      dot: rule.enable_ai_filter || rule.enable_dedup,
    },
    { id: 'ai', label: 'AI 改写总结', icon: Sparkles, dot: rule.is_ai || rule.is_summary },
    { id: 'integrations', label: '推送·同步·RSS', icon: Bell },
  ]

  const blacklistKws = rule.keywords.filter(
    (k) => k.is_blacklist && (!kwSearch || k.keyword.toLowerCase().includes(kwSearch.toLowerCase())),
  )
  const whitelistKws = rule.keywords.filter(
    (k) => !k.is_blacklist && (!kwSearch || k.keyword.toLowerCase().includes(kwSearch.toLowerCase())),
  )

  const thresholdLevel =
    rule.ai_filter_threshold <= 40
      ? { label: '严格拦截', cls: 'bg-rose-50 text-rose-700 border-rose-200' }
      : rule.ai_filter_threshold <= 70
        ? { label: '均衡推荐', cls: 'bg-amber-50 text-amber-700 border-amber-200' }
        : { label: '宽松过滤', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }

  return (
    <div className="space-y-5">
      {/* Shared datalist for AI models */}
      <datalist id="ai-model-options">
        {(meta?.ai_models || []).map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>

      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onBack}
            className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 transition shrink-0"
            title="返回规则列表"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-lg font-bold text-slate-900">
              <span className="text-sky-600 tabular-nums shrink-0">#{rule.id}</span>
              <span className="truncate">{rule.source_chat?.name || rule.source_chat_id}</span>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
              <span className="truncate">{rule.target_chat?.name || rule.target_chat_id}</span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums truncate">
              {rule.source_chat?.telegram_chat_id} → {rule.target_chat?.telegram_chat_id}
            </p>
          </div>
        </div>

        <button
          onClick={saveRuleFields}
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-medium shadow-sm transition whitespace-nowrap"
        >
          <Save className="w-4 h-4" />
          {saving ? '保存中...' : '保存当前配置'}
        </button>
      </div>

      {/* Single-row scrollable Tabs */}
      <div className="bg-white border border-slate-200 rounded-2xl p-1.5 flex items-center gap-1 overflow-x-auto">
        {tabs.map((t) => {
          const Icon = t.icon
          const active = tab === t.id
          const activeCls =
            t.id === 'moderation'
              ? 'bg-violet-600 text-white shadow-sm'
              : 'bg-sky-600 text-white shadow-sm'
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium transition ${
                active
                  ? activeCls
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{t.label}</span>
              {t.dot && !active && (
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    t.id === 'moderation' ? 'bg-violet-500' : 'bg-amber-500'
                  }`}
                />
              )}
            </button>
          )
        })}
      </div>

      {/* Tab 1: General */}
      {tab === 'general' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2.5">
              核心行为与过滤模式
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">源聊天</label>
                <select
                  value={rule.source_chat_id}
                  onChange={(e) => patchField('source_chat_id', Number(e.target.value))}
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
                <label className="block text-xs font-medium text-slate-600 mb-1">目标聊天</label>
                <select
                  value={rule.target_chat_id}
                  onChange={(e) => patchField('target_chat_id', Number(e.target.value))}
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
                <label className="block text-xs font-medium text-slate-600 mb-1">过滤模式</label>
                <select
                  value={rule.forward_mode}
                  onChange={(e) => patchField('forward_mode', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                >
                  {(meta?.enums.forward_modes || []).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">处理方式</label>
                <select
                  value={rule.handle_mode}
                  onChange={(e) => patchField('handle_mode', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                >
                  {(meta?.enums.handle_modes || []).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">消息解析格式</label>
                <select
                  value={rule.message_mode}
                  onChange={(e) => patchField('message_mode', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                >
                  {(meta?.enums.message_modes || []).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">网页链接预览</label>
                <select
                  value={rule.is_preview}
                  onChange={(e) => patchField('is_preview', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                >
                  {(meta?.enums.preview_modes || []).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="divide-y divide-slate-100 pt-1">
              <SwitchRow
                label="启用此转发规则"
                checked={rule.enable_rule}
                onChange={(v) => patchField('enable_rule', v)}
              />
              <SwitchRow
                label="使用 Bot 账号发送"
                desc="关闭则使用 User 客户端直接转发/发送"
                checked={rule.use_bot}
                onChange={(v) => patchField('use_bot', v)}
              />
              <SwitchRow
                label="启用内容替换"
                desc="对命中「内容替换」标签页的规则执行文本/正则替换"
                checked={rule.is_replace}
                onChange={(v) => patchField('is_replace', v)}
              />
              <SwitchRow
                label="删除源消息"
                desc="转发后尝试删除源频道/群组中的原消息"
                checked={rule.is_delete_original}
                onChange={(v) => patchField('is_delete_original', v)}
              />
              <SwitchRow
                label="反转黑名单"
                desc="高级：将黑名单逻辑取反（仅放行命中项）"
                checked={rule.enable_reverse_blacklist}
                onChange={(v) => patchField('enable_reverse_blacklist', v)}
              />
              <SwitchRow
                label="反转白名单"
                checked={rule.enable_reverse_whitelist}
                onChange={(v) => patchField('enable_reverse_whitelist', v)}
              />
              <SwitchRow
                label="过滤发送者用户信息"
                checked={rule.is_filter_user_info}
                onChange={(v) => patchField('is_filter_user_info', v)}
              />
              <SwitchRow
                label="附带评论区直达按钮"
                checked={rule.enable_comment_button}
                onChange={(v) => patchField('enable_comment_button', v)}
              />
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2.5">
              附加信息模板、延迟与 UFB
            </h3>

            <div className="divide-y divide-slate-100">
              <SwitchRow
                label="附带原消息发送人"
                checked={rule.is_original_sender}
                onChange={(v) => patchField('is_original_sender', v)}
              />
              <SwitchRow
                label="附带原消息时间"
                checked={rule.is_original_time}
                onChange={(v) => patchField('is_original_time', v)}
              />
              <SwitchRow
                label="附带原消息链接"
                checked={rule.is_original_link}
                onChange={(v) => patchField('is_original_link', v)}
              />
              <SwitchRow
                label="启用延迟处理"
                desc="收到消息后等待指定秒数再转发（便于等待原频道编辑）"
                checked={rule.enable_delay}
                onChange={(v) => patchField('enable_delay', v)}
              />
              <SwitchRow
                label="同步原消息编辑（按频道单独开启）"
                desc="原频道修改已转发消息时，在设定时间窗口内自动重新过滤并同步修改目标消息与前台信息流"
                checked={rule.sync_edit}
                onChange={(v) => patchField('sync_edit', v)}
              />
            </div>

            {rule.sync_edit && (
              <div className="flex flex-wrap items-center gap-3 pb-1">
                <label className="text-xs font-medium text-slate-600">检测时间窗口（小时）</label>
                <div className="flex flex-wrap gap-1.5">
                  {[6, 12, 24, 48, 72].map((hrs) => (
                    <button
                      key={hrs}
                      type="button"
                      onClick={() => patchField('sync_edit_window_hours', hrs)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border tabular-nums ${
                        rule.sync_edit_window_hours === hrs
                          ? 'bg-sky-50 border-sky-300 text-sky-700'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {hrs}h
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={rule.sync_edit_window_hours}
                  onChange={(e) => patchField('sync_edit_window_hours', Number(e.target.value))}
                  className="w-20 px-2.5 py-1 text-xs border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
            )}

            {rule.enable_delay && (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">延迟秒数</label>
                <input
                  type="number"
                  min={0}
                  max={3600}
                  value={rule.delay_seconds}
                  onChange={(e) => patchField('delay_seconds', Number(e.target.value))}
                  className="w-36 px-3 py-2 text-sm border border-slate-300 rounded-xl tabular-nums"
                />
              </div>
            )}

            <div className="space-y-3 pt-2">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  发送人模板（可用 {'{name}'} / {'{id}'}）
                </label>
                <input
                  type="text"
                  value={rule.userinfo_template}
                  onChange={(e) => patchField('userinfo_template', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  时间模板（可用 {'{time}'}）
                </label>
                <input
                  type="text"
                  value={rule.time_template}
                  onChange={(e) => patchField('time_template', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  原链接模板（可用 {'{original_link}'}）
                </label>
                <input
                  type="text"
                  value={rule.original_link_template}
                  onChange={(e) => patchField('original_link_template', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 space-y-2">
              <SwitchRow
                label="启用 UFB 屏蔽词同步"
                checked={rule.is_ufb}
                onChange={(v) => patchField('is_ufb', v)}
              />
              {rule.is_ufb && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={rule.ufb_domain}
                    onChange={(e) => patchField('ufb_domain', e.target.value)}
                    placeholder="UFB Domain"
                    className="px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                  <input
                    type="text"
                    value={rule.ufb_item}
                    onChange={(e) => patchField('ufb_item', e.target.value)}
                    placeholder="Item (默认 main)"
                    className="px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Keywords */}
      {tab === 'keywords' && (
        <div className="space-y-5">
          <form
            onSubmit={handleAddKeywords}
            className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">批量添加关键词（每行一个）</h3>
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={kwIsBlacklist}
                    onChange={() => setKwIsBlacklist(true)}
                  />
                  <span>黑名单（屏蔽）</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={!kwIsBlacklist}
                    onChange={() => setKwIsBlacklist(false)}
                  />
                  <span>白名单（放行）</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-sky-700">
                  <input
                    type="checkbox"
                    checked={kwIsRegex}
                    onChange={(e) => setKwIsRegex(e.target.checked)}
                  />
                  <span>正则表达式</span>
                </label>
              </div>
            </div>
            <textarea
              rows={3}
              value={kwInput}
              onChange={(e) => setKwInput(e.target.value)}
              placeholder="每行输入一个关键词或正则表达式，例如：&#10;广告&#10;推广链接"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/30"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <input
                type="text"
                value={kwSearch}
                onChange={(e) => setKwSearch(e.target.value)}
                placeholder="筛选下方已有关键词..."
                className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 w-56"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                添加到{kwIsBlacklist ? '黑名单' : '白名单'}
              </button>
            </div>
          </form>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {[
              { title: '黑名单关键词', isBlack: true, items: blacklistKws, badge: 'bg-rose-50 text-rose-700 border-rose-200' },
              { title: '白名单关键词', isBlack: false, items: whitelistKws, badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
            ].map((col) => (
              <div key={col.title} className="bg-white border border-slate-200 rounded-2xl p-5">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-sm font-semibold text-slate-900">
                    {col.title} <span className="text-slate-400 font-normal">({col.items.length})</span>
                  </h4>
                  {col.items.length > 0 && (
                    <button
                      onClick={() => handleClearKeywords(col.isBlack)}
                      className="text-xs text-rose-600 hover:text-rose-700"
                    >
                      清空
                    </button>
                  )}
                </div>
                {col.items.length === 0 ? (
                  <p className="text-xs text-slate-400 py-6 text-center">暂无关键词</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {col.items.map((k) => (
                      <span
                        key={k.id}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs ${col.badge}`}
                      >
                        {k.is_regex && (
                          <span className="px-1 py-0.2 rounded bg-white/80 text-[10px] font-bold">
                            REG
                          </span>
                        )}
                        <span className="break-all">{k.keyword}</span>
                        <button
                          onClick={() => handleDeleteKeyword(k.id)}
                          className="opacity-60 hover:opacity-100 ml-0.5"
                          title="删除"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tab 3: Replace */}
      {tab === 'replace' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <SwitchRow
              label="启用内容替换总开关"
              desc="修改开关后请点击右上角「保存当前配置」生效"
              checked={rule.is_replace}
              onChange={(v) => patchField('is_replace', v)}
            />
            <form onSubmit={handleAddReplace} className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-slate-100">
              <div className="md:col-span-5">
                <label className="block text-xs font-medium text-slate-600 mb-1">匹配模式（支持正则）</label>
                <input
                  type="text"
                  required
                  value={repPattern}
                  onChange={(e) => setRepPattern(e.target.value)}
                  placeholder="例如：@old_channel"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                />
              </div>
              <div className="md:col-span-5">
                <label className="block text-xs font-medium text-slate-600 mb-1">替换为（留空表示删除匹配内容）</label>
                <input
                  type="text"
                  value={repContent}
                  onChange={(e) => setRepContent(e.target.value)}
                  placeholder="例如：@new_channel（可留空）"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                />
              </div>
              <div className="md:col-span-2 flex items-end">
                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium"
                >
                  <Plus className="w-4 h-4" />
                  添加
                </button>
              </div>
            </form>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            {rule.replace_rules.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-400">暂无内容替换规则</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {rule.replace_rules.map((r) => (
                  <div key={r.id} className="px-5 py-3 flex items-center justify-between gap-4 text-sm">
                    <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                      <code className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 text-xs">
                        {r.pattern}
                      </code>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      {r.content ? (
                        <code className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 text-xs">
                          {r.content}
                        </code>
                      ) : (
                        <span className="text-xs text-rose-500 italic">（删除匹配文本）</span>
                      )}
                    </div>
                    <button
                      onClick={() => handleDeleteReplace(r.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 4: Media */}
      {tab === 'media' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2.5">
              媒体类型与体积限制
            </h3>
            <div className="divide-y divide-slate-100">
              <SwitchRow
                label="启用媒体类型屏蔽"
                desc="勾选下方需要屏蔽的媒体类型"
                checked={rule.enable_media_type_filter}
                onChange={(v) => patchField('enable_media_type_filter', v)}
              />
              <SwitchRow
                label="屏蔽媒体时放行纯文本"
                checked={rule.media_allow_text}
                onChange={(v) => patchField('media_allow_text', v)}
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
              {(
                [
                  ['photo', '图片 (Photo)'],
                  ['video', '视频 (Video)'],
                  ['document', '文档 (Document)'],
                  ['audio', '音频 (Audio)'],
                  ['voice', '语音 (Voice)'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-medium cursor-pointer transition ${
                    rule.media_types[key]
                      ? 'bg-sky-50 border-sky-300 text-sky-900'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={rule.media_types[key]}
                    onChange={(e) =>
                      patchField('media_types', { ...rule.media_types, [key]: e.target.checked })
                    }
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>

            <div className="pt-3 border-t border-slate-100 divide-y divide-slate-100">
              <SwitchRow
                label="启用媒体大小过滤"
                checked={rule.enable_media_size_filter}
                onChange={(v) => patchField('enable_media_size_filter', v)}
              />
              {rule.enable_media_size_filter && (
                <div className="py-3 space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      最大允许体积（MB）
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={4096}
                      value={rule.max_media_size}
                      onChange={(e) => patchField('max_media_size', Number(e.target.value))}
                      className="w-36 px-3 py-2 text-sm border border-slate-300 rounded-xl tabular-nums"
                    />
                  </div>
                  <SwitchRow
                    label="超过体积限制时发送提示消息"
                    checked={rule.is_send_over_media_size_message}
                    onChange={(v) => patchField('is_send_over_media_size_message', v)}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2.5">
              媒体扩展名过滤
            </h3>
            <SwitchRow
              label="启用扩展名过滤"
              checked={rule.enable_extension_filter}
              onChange={(v) => patchField('enable_extension_filter', v)}
            />
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">扩展名过滤模式</label>
              <select
                value={rule.extension_filter_mode}
                onChange={(e) => patchField('extension_filter_mode', e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
              >
                {(meta?.enums.add_modes || []).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>

            <form onSubmit={handleAddExtensions} className="flex gap-2">
              <input
                type="text"
                value={extInput}
                onChange={(e) => setExtInput(e.target.value)}
                placeholder="输入扩展名，多个用逗号或空格分隔（如 apk, exe, zip）"
                className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-xl"
              />
              <button
                type="submit"
                className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium whitespace-nowrap"
              >
                添加
              </button>
            </form>

            <div className="flex flex-wrap gap-2 pt-1">
              {rule.media_extensions.length === 0 ? (
                <p className="text-xs text-slate-400">暂无已配置扩展名</p>
              ) : (
                rule.media_extensions.map((ext) => (
                  <span
                    key={ext.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium"
                  >
                    .{ext.extension}
                    <button
                      onClick={() => handleDeleteExtension(ext.id)}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      ×
                    </button>
                  </span>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab 5: AI Content Moderation & Dedup */}
      {tab === 'moderation' && (
        <div className="space-y-5">
          {/* AI Moderation Engine */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4.5 h-4.5 text-violet-600" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">AI 智能内容审查与过滤</h3>
                  <p className="text-xs text-slate-500">
                    在转发前调用大模型识别广告、垃圾引流、诈骗、色情违规或低质水贴，并输出 0–100 风险评分
                  </p>
                </div>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap ${
                  rule.enable_ai_filter
                    ? 'bg-violet-50 text-violet-700 border border-violet-200'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                {rule.enable_ai_filter ? '审查已启用' : '审查未启用'}
              </span>
            </div>

            <SwitchRow
              label="启用 AI 内容审查"
              desc="开启后每条消息进入转发前都会经过 AI 安全与质量评估，记录写入「AI 审查日志」"
              checked={rule.enable_ai_filter}
              onChange={(v) => patchField('enable_ai_filter', v)}
              accent="violet"
            />

            {/* One-click Presets */}
            {(meta?.prompt_presets?.moderation || []).length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <Wand2 className="w-3.5 h-3.5 text-violet-600" />
                  一键套用审查预设方案
                </div>
                <div className="flex flex-wrap gap-2">
                  {(meta?.prompt_presets?.moderation || []).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyModerationPreset(preset)}
                      className="px-3 py-1.5 rounded-xl border border-violet-200 bg-violet-50/60 hover:bg-violet-100/80 text-violet-800 text-xs font-medium transition"
                    >
                      {preset.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Action Mode Cards */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                命中高风险内容时的处置动作
              </label>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {(meta?.enums.ai_filter_modes || []).map((mode) => {
                  const selected = rule.ai_filter_mode === mode.value
                  return (
                    <button
                      key={mode.value}
                      type="button"
                      onClick={() => patchField('ai_filter_mode', mode.value)}
                      className={`text-left p-3.5 rounded-xl border transition ${
                        selected
                          ? 'border-violet-500 bg-violet-50/70 ring-1 ring-violet-500/30'
                          : 'border-slate-200 hover:border-slate-300 bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-sm font-semibold ${
                            selected ? 'text-violet-900' : 'text-slate-800'
                          }`}
                        >
                          {mode.label}
                        </span>
                        <span
                          className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center ${
                            selected ? 'border-violet-600' : 'border-slate-300'
                          }`}
                        >
                          {selected && <span className="w-1.5 h-1.5 rounded-full bg-violet-600" />}
                        </span>
                      </div>
                      {mode.desc && (
                        <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">{mode.desc}</p>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* 7 Categories Grid */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">
                  重点审查维度（已选 {(rule.ai_filter_categories || []).length} 项）
                </label>
                <div className="flex items-center gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      patchField(
                        'ai_filter_categories',
                        (meta?.enums.ai_filter_categories || []).map((c) => c.value),
                      )
                    }
                    className="text-violet-600 hover:text-violet-700"
                  >
                    全选
                  </button>
                  <button
                    type="button"
                    onClick={() => patchField('ai_filter_categories', [])}
                    className="text-slate-500 hover:text-slate-700"
                  >
                    清空
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {(meta?.enums.ai_filter_categories || []).map((cat) => {
                  const active = (rule.ai_filter_categories || []).includes(cat.value)
                  return (
                    <button
                      key={cat.value}
                      type="button"
                      onClick={() => toggleModerationCategory(cat.value)}
                      className={`text-left px-3.5 py-2.5 rounded-xl border transition ${
                        active
                          ? 'bg-violet-50 border-violet-300 text-violet-950'
                          : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold">{cat.label}</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                            active
                              ? 'bg-violet-600 text-white'
                              : 'bg-slate-100 text-slate-400'
                          }`}
                        >
                          {active ? '已选' : '未选'}
                        </span>
                      </div>
                      {cat.desc && (
                        <p className="text-[11px] text-slate-500 mt-1 line-clamp-1">{cat.desc}</p>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Threshold + Model + On Error */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1">
              <div className="lg:col-span-5 p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">
                    风险触发阈值（0–100）
                  </label>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${thresholdLevel.cls}`}
                    >
                      {thresholdLevel.label}
                    </span>
                    <span className="text-base font-bold text-slate-900 tabular-nums">
                      {rule.ai_filter_threshold}
                    </span>
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={rule.ai_filter_threshold}
                  onChange={(e) => patchField('ai_filter_threshold', Number(e.target.value))}
                  className="w-full accent-violet-600"
                />
                <div className="flex justify-between text-[11px] text-slate-400">
                  <span>0 (最严)</span>
                  <span>60 (默认)</span>
                  <span>100 (最松)</span>
                </div>
              </div>

              <div className="lg:col-span-4 space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  审查专用 AI 模型（可选）
                </label>
                <input
                  list="ai-model-options"
                  type="text"
                  value={rule.ai_filter_model || ''}
                  onChange={(e) => patchField('ai_filter_model', e.target.value)}
                  placeholder="留空复用规则模型或默认模型"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                />
                <p className="text-[11px] text-slate-400">
                  建议选择轻量高速模型（如 gpt-4o-mini / gemini-2.5-flash / deepseek-chat）
                </p>
              </div>

              <div className="lg:col-span-3 space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  API 异常降级策略
                </label>
                <select
                  value={rule.ai_filter_on_error || 'allow'}
                  onChange={(e) => patchField('ai_filter_on_error', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                >
                  <option value="allow">异常时放行（默认）</option>
                  <option value="block">异常时拦截（严控）</option>
                </select>
                <p className="text-[11px] text-slate-400">
                  当大模型接口超时或额度耗尽时的兜底行为
                </p>
              </div>
            </div>

            {/* Custom Prompt */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                自定义审查标准 / 补充提示词（Prompt）
              </label>
              <textarea
                rows={4}
                value={rule.ai_filter_prompt || ''}
                onChange={(e) => patchField('ai_filter_prompt', e.target.value)}
                placeholder="例如：只放行技术干货与项目发布公告；任何包含返利链接、代购、拼车、拉群二维码或纯表情水贴的内容一律判定高风险。"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
              />
            </div>
          </div>

          {/* Dedup Card */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
              <CopyCheck className="w-4.5 h-4.5 text-indigo-600" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">智能内容指纹与简繁去重（DedupFilter）</h3>
                <p className="text-xs text-slate-500">
                  自动提取文章主链接（兼容 BBC /simp 与 /trad、NYT /zh-hant 等同源简繁链接），并将正文统一转换为简体与相似度比对，重启后自动从历史库恢复去重窗口
                </p>
              </div>
            </div>

            <SwitchRow
              label="启用消息指纹去重"
              desc="忽略多余空白与标点差异，命中重复消息将直接拦截并记入审计日志"
              checked={rule.enable_dedup}
              onChange={(v) => patchField('enable_dedup', v)}
              accent="indigo"
            />

            {rule.enable_dedup && (
              <div className="flex flex-wrap items-end gap-4 pt-1">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    去重时间窗口（分钟）
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={43200}
                    value={rule.dedup_window_minutes}
                    onChange={(e) => patchField('dedup_window_minutes', Number(e.target.value))}
                    className="w-36 px-3 py-2 text-sm border border-slate-300 rounded-xl tabular-nums"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    [15, '15 分钟'],
                    [60, '1 小时'],
                    [360, '6 小时'],
                    [1440, '24 小时'],
                  ].map(([mins, label]) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => patchField('dedup_window_minutes', mins as number)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition ${
                        rule.dedup_window_minutes === mins
                          ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 6: AI Rewrite & Summary */}
      {tab === 'ai' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2.5">
              AI 实时改写 / 翻译
            </h3>
            <div className="divide-y divide-slate-100">
              <SwitchRow
                label="启用 AI 消息处理"
                desc="转发前调用大模型重写、翻译或提炼内容"
                checked={rule.is_ai}
                onChange={(v) => patchField('is_ai', v)}
              />
              <SwitchRow
                label="同时上传图片给 AI 分析"
                checked={rule.enable_ai_upload_image}
                onChange={(v) => patchField('enable_ai_upload_image', v)}
              />
              <SwitchRow
                label="AI 处理后再次执行关键词过滤"
                checked={rule.is_keyword_after_ai}
                onChange={(v) => patchField('is_keyword_after_ai', v)}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">AI 模型</label>
              <input
                list="ai-model-options"
                type="text"
                value={rule.ai_model || ''}
                onChange={(e) => patchField('ai_model', e.target.value)}
                placeholder="留空使用 .env 默认模型"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-600">AI 提示词（Prompt）</label>
                <div className="flex flex-wrap gap-1.5">
                  {(meta?.prompt_presets?.rewrite || []).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        patchField('ai_prompt', p.prompt)
                        patchField('is_ai', true)
                        notify(`已填充「${p.name}」提示词`)
                      }}
                      className="px-2 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-medium transition"
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                rows={5}
                value={rule.ai_prompt}
                onChange={(e) => patchField('ai_prompt', e.target.value)}
                placeholder="留空则使用 DEFAULT_AI_PROMPT"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl"
              />
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2.5">
              AI 每日定时总结
            </h3>
            <div className="divide-y divide-slate-100">
              <SwitchRow
                label="启用每日定时总结"
                checked={rule.is_summary}
                onChange={(v) => patchField('is_summary', v)}
              />
              <SwitchRow
                label="自动置顶总结消息"
                checked={rule.is_top_summary}
                onChange={(v) => patchField('is_top_summary', v)}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                每日总结时间（HH:MM，24 小时制）
              </label>
              <input
                type="time"
                value={rule.summary_time || '07:00'}
                onChange={(e) => patchField('summary_time', e.target.value)}
                className="w-40 px-3 py-2 text-sm border border-slate-300 rounded-xl tabular-nums"
              />
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-600">总结提示词</label>
                <div className="flex flex-wrap gap-1.5">
                  {(meta?.prompt_presets?.summary || []).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        patchField('summary_prompt', p.prompt)
                        patchField('is_summary', true)
                        notify(`已填充「${p.name}」总结模板`)
                      }}
                      className="px-2 py-0.5 rounded-md bg-sky-50 hover:bg-sky-100 text-sky-800 text-[11px] font-medium transition"
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                rows={5}
                value={rule.summary_prompt}
                onChange={(e) => patchField('summary_prompt', e.target.value)}
                placeholder="留空则使用 DEFAULT_SUMMARY_PROMPT"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl"
              />
            </div>
          </div>
        </div>
      )}

      {/* Tab 7: Push, Sync, RSS */}
      {tab === 'integrations' && (
        <div className="space-y-5">
          {/* Push */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
              <Bell className="w-4 h-4 text-rose-500" />
              <h3 className="text-sm font-semibold text-slate-900">外部推送（Apprise）</h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <SwitchRow
                label="启用推送"
                checked={rule.enable_push}
                onChange={(v) => patchField('enable_push', v)}
              />
              <SwitchRow
                label="仅转发到推送通道"
                desc="开启后不再转发到 Telegram 目标聊天"
                checked={rule.enable_only_push}
                onChange={(v) => patchField('enable_only_push', v)}
              />
            </div>

            <form onSubmit={handleAddPush} className="flex flex-wrap gap-2">
              <input
                type="text"
                required
                value={pushChannel}
                onChange={(e) => setPushChannel(e.target.value)}
                placeholder="Apprise URL，例如 bark://key@api.day.app 或 gotify://..."
                className="flex-1 min-w-[240px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
              />
              <select
                value={pushMode}
                onChange={(e) => setPushMode(e.target.value as 'Single' | 'Multiple')}
                className="px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
              >
                <option value="Single">单媒体 (Single)</option>
                <option value="Multiple">多媒体 (Multiple)</option>
              </select>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium whitespace-nowrap"
              >
                添加通道
              </button>
            </form>

            {rule.push_configs.length > 0 && (
              <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl">
                {rule.push_configs.map((pc) => (
                  <div key={pc.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <code className="text-xs text-slate-800 break-all">{pc.push_channel}</code>
                      <span className="ml-2 text-xs text-slate-400">({pc.media_send_mode})</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleTogglePush(pc.id, pc.enable_push_channel)}
                        className={`px-2 py-0.5 rounded-md text-xs font-medium whitespace-nowrap ${
                          pc.enable_push_channel
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {pc.enable_push_channel ? '已启用' : '已停用'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePush(pc.id)}
                        className="p-1 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Rule Sync */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
              <RefreshCw className="w-4 h-4 text-sky-600" />
              <h3 className="text-sm font-semibold text-slate-900">规则同步</h3>
            </div>
            <SwitchRow
              label="启用规则同步"
              desc="修改本规则时同步变更到下方关联的目标规则"
              checked={rule.enable_sync}
              onChange={(v) => patchField('enable_sync', v)}
            />
            <div className="flex gap-2">
              <select
                value={syncTargetId}
                onChange={(e) => setSyncTargetId(e.target.value)}
                className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
              >
                <option value="">选择要同步的目标规则...</option>
                {allRules
                  .filter((r) => r.id !== rule.id)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      #{r.id} {r.source_chat?.name} → {r.target_chat?.name}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                onClick={handleAddSync}
                className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium whitespace-nowrap"
              >
                绑定同步
              </button>
            </div>
            {rule.rule_syncs.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {rule.rule_syncs.map((s) => (
                  <span
                    key={s.id}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-sky-50 text-sky-800 text-xs font-medium"
                  >
                    规则 #{s.sync_rule_id}
                    <button
                      onClick={() => handleDeleteSync(s.id)}
                      className="text-sky-500 hover:text-rose-600"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* RSS */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div className="flex items-center gap-2">
                <Rss className="w-4 h-4 text-orange-500" />
                <h3 className="text-sm font-semibold text-slate-900">RSS 订阅生成</h3>
              </div>
              {rule.rss_config.enable_rss && (
                <a
                  href={`/rss/feed/${rule.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-medium text-sky-600 hover:underline whitespace-nowrap"
                >
                  打开 Feed: /rss/feed/{rule.id} ↗
                </a>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <SwitchRow
                label="启用此规则 RSS"
                checked={rule.rss_config.enable_rss}
                onChange={(v) =>
                  patchField('rss_config', { ...rule.rss_config, enable_rss: v })
                }
              />
              <SwitchRow
                label="仅生成 RSS（不转发消息）"
                checked={rule.only_rss}
                onChange={(v) => patchField('only_rss', v)}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Feed 标题</label>
                <input
                  type="text"
                  value={rule.rss_config.rule_title}
                  onChange={(e) =>
                    patchField('rss_config', { ...rule.rss_config, rule_title: e.target.value })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">语言</label>
                <input
                  type="text"
                  value={rule.rss_config.language}
                  onChange={(e) =>
                    patchField('rss_config', { ...rule.rss_config, language: e.target.value })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">最大条目数</label>
                <input
                  type="number"
                  min={5}
                  max={500}
                  value={rule.rss_config.max_items}
                  onChange={(e) =>
                    patchField('rss_config', { ...rule.rss_config, max_items: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl tabular-nums"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Feed 描述</label>
              <input
                type="text"
                value={rule.rss_config.rule_description}
                onChange={(e) =>
                  patchField('rss_config', { ...rule.rss_config, rule_description: e.target.value })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

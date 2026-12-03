import React, { useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Globe,
  KeyRound,
  Mail,
  Moon,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Sun,
  Upload,
} from 'lucide-react'
import { api } from '../api'
import type { AuthStatus, EmailSettingsData } from '../types'

interface SettingsViewProps {
  username: string
  auth: AuthStatus
  onAuthUpdated: (next: AuthStatus) => void
  onRefreshAll: () => void
  notify: (msg: string, type?: 'success' | 'error') => void
}

const SMTP_PRESETS = [
  { label: 'QQ 邮箱', host: 'smtp.qq.com', port: 465, ssl: true, tls: false },
  { label: '163 邮箱', host: 'smtp.163.com', port: 465, ssl: true, tls: false },
  { label: 'Gmail', host: 'smtp.gmail.com', port: 465, ssl: true, tls: false },
  { label: 'Resend SMTP', host: 'smtp.resend.com', port: 465, ssl: true, tls: false },
]

export const SettingsView: React.FC<SettingsViewProps> = ({
  username,
  auth,
  onAuthUpdated,
  onRefreshAll,
  notify,
}) => {
  const [siteTitle, setSiteTitle] = useState('Signal')
  const [siteSubtitle, setSiteSubtitle] = useState('')
  const [publicFeed, setPublicFeed] = useState(true)
  const [briefingAutoEnabled, setBriefingAutoEnabled] = useState(true)
  const [briefingMorningEnabled, setBriefingMorningEnabled] = useState(true)
  const [briefingMorningTime, setBriefingMorningTime] = useState('07:00')
  const [briefingEveningEnabled, setBriefingEveningEnabled] = useState(true)
  const [briefingEveningTime, setBriefingEveningTime] = useState('19:00')
  const [briefingEmailAutoSend, setBriefingEmailAutoSend] = useState(true)
  const [briefingModel, setBriefingModel] = useState('')
  const [briefingMorningPrompt, setBriefingMorningPrompt] = useState('')
  const [briefingEveningPrompt, setBriefingEveningPrompt] = useState('')
  const [defaultPrompts, setDefaultPrompts] = useState<{ morning: string; evening: string } | null>(null)
  const [activePromptTab, setActivePromptTab] = useState<'morning' | 'evening'>('morning')
  const [savingPrompts, setSavingPrompts] = useState(false)
  const [briefingMorningNextRun, setBriefingMorningNextRun] = useState('')
  const [briefingMorningLastAt, setBriefingMorningLastAt] = useState('')
  const [briefingMorningLastStatus, setBriefingMorningLastStatus] = useState('')
  const [briefingEveningNextRun, setBriefingEveningNextRun] = useState('')
  const [briefingEveningLastAt, setBriefingEveningLastAt] = useState('')
  const [briefingEveningLastStatus, setBriefingEveningLastStatus] = useState('')
  const [runningEdition, setRunningEdition] = useState<'morning' | 'evening' | null>(null)
  const [savingSite, setSavingSite] = useState(false)

  // Email delivery settings (SMTP / Resend)
  const [emailCfg, setEmailCfg] = useState<EmailSettingsData | null>(null)
  const [mailEnabled, setMailEnabled] = useState(false)
  const [mailProvider, setMailProvider] = useState<'smtp' | 'resend'>('smtp')
  const [allowEmailReg, setAllowEmailReg] = useState(true)
  const [smtpHost, setSmtpHost] = useState('')
  const [smtpPort, setSmtpPort] = useState(465)
  const [smtpUser, setSmtpUser] = useState('')
  const [smtpPass, setSmtpPass] = useState('')
  const [smtpUseSsl, setSmtpUseSsl] = useState(true)
  const [smtpUseTls, setSmtpUseTls] = useState(false)
  const [resendKey, setResendKey] = useState('')
  const [fromEmail, setFromEmail] = useState('')
  const [fromName, setFromName] = useState('Signal')
  const [savingMail, setSavingMail] = useState(false)
  const [testToEmail, setTestToEmail] = useState('')
  const [testingMail, setTestingMail] = useState(false)

  // Admin email verification binding
  const [bindEmailAddr, setBindEmailAddr] = useState(auth.email || '')
  const [bindCode, setBindCode] = useState('')
  const [bindCooldown, setBindCooldown] = useState(0)
  const [sendingBindCode, setSendingBindCode] = useState(false)
  const [bindingEmail, setBindingEmail] = useState(false)

  // Password
  const [currentPwd, setCurrentPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')
  const [savingPwd, setSavingPwd] = useState(false)

  // Backup
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    api
      .getSiteSettings()
      .then((s) => {
        setSiteTitle(s.title)
        setSiteSubtitle(s.subtitle)
        setPublicFeed(s.public_feed)
        setBriefingAutoEnabled(s.briefing_auto_enabled !== false)
        setBriefingMorningEnabled(s.briefing_morning_enabled !== false)
        setBriefingMorningTime(s.briefing_morning_time || '07:00')
        setBriefingEveningEnabled(s.briefing_evening_enabled !== false)
        setBriefingEveningTime(s.briefing_evening_time || s.briefing_schedule_time || '19:00')
        setBriefingEmailAutoSend(s.briefing_email_auto_send !== false)
        setBriefingModel(s.briefing_model || '')
        setBriefingMorningPrompt(s.briefing_morning_prompt || '')
        setBriefingEveningPrompt(s.briefing_evening_prompt || '')
        setBriefingMorningNextRun(s.briefing_morning_next_run || '')
        setBriefingMorningLastAt(s.briefing_morning_last_run_at || '')
        setBriefingMorningLastStatus(s.briefing_morning_last_status || '')
        setBriefingEveningNextRun(s.briefing_evening_next_run || s.briefing_next_run || '')
        setBriefingEveningLastAt(s.briefing_evening_last_run_at || s.briefing_last_run_at || '')
        setBriefingEveningLastStatus(s.briefing_evening_last_status || s.briefing_last_status || '')
      })
      .catch(() => {})

    api
      .getDefaultBriefingPrompts()
      .then((p) => setDefaultPrompts(p))
      .catch(() => {})

    api
      .getEmailSettings()
      .then((m) => {
        setEmailCfg(m)
        setMailEnabled(m.enabled)
        setMailProvider(m.provider)
        setAllowEmailReg(m.allow_email_registration)
        setSmtpHost(m.smtp_host)
        setSmtpPort(m.smtp_port)
        setSmtpUser(m.smtp_user)
        setSmtpUseSsl(m.smtp_use_ssl)
        setSmtpUseTls(m.smtp_use_tls)
        setFromEmail(m.from_email)
        setFromName(m.from_name || 'Signal')
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (bindCooldown <= 0) return
    const t = window.setTimeout(() => setBindCooldown((c) => Math.max(0, c - 1)), 1000)
    return () => window.clearTimeout(t)
  }, [bindCooldown])

  const handleSaveSite = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingSite(true)
    try {
      const updated = await api.updateSiteSettings({
        title: siteTitle.trim() || 'Signal',
        subtitle: siteSubtitle.trim(),
        public_feed: publicFeed,
        briefing_auto_enabled: briefingAutoEnabled,
        briefing_morning_enabled: briefingMorningEnabled,
        briefing_morning_time: briefingMorningTime || '07:00',
        briefing_evening_enabled: briefingEveningEnabled,
        briefing_evening_time: briefingEveningTime || '19:00',
        briefing_email_auto_send: briefingEmailAutoSend,
        briefing_model: briefingModel.trim(),
        briefing_morning_prompt: briefingMorningPrompt.trim(),
        briefing_evening_prompt: briefingEveningPrompt.trim(),
      })
      setBriefingMorningNextRun(updated.briefing_morning_next_run || '')
      setBriefingEveningNextRun(updated.briefing_evening_next_run || '')
      notify('前台信息流与早晚报定时设置已保存')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存站点设置失败', 'error')
    } finally {
      setSavingSite(false)
    }
  }

  const handleSavePromptsOnly = async () => {
    setSavingPrompts(true)
    try {
      await api.updateSiteSettings({
        briefing_morning_prompt: briefingMorningPrompt.trim(),
        briefing_evening_prompt: briefingEveningPrompt.trim(),
      })
      notify('早报与晚报 AI 编辑提示词已保存')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存简报提示词失败', 'error')
    } finally {
      setSavingPrompts(false)
    }
  }

  const handleRunBriefingNow = async (edition: 'morning' | 'evening', sendEmail = false) => {
    setRunningEdition(edition)
    const label = edition === 'morning' ? '今日早报' : '今日晚报'
    try {
      const res = await api.generateDailyBriefing({
        edition,
        model: briefingModel.trim() || undefined,
        send_email: sendEmail,
      })
      notify(`${label}已生成：${res.briefing.title}`)
      const refreshed = await api.getSiteSettings()
      setBriefingMorningNextRun(refreshed.briefing_morning_next_run || '')
      setBriefingMorningLastAt(refreshed.briefing_morning_last_run_at || '')
      setBriefingMorningLastStatus(refreshed.briefing_morning_last_status || '')
      setBriefingEveningNextRun(refreshed.briefing_evening_next_run || '')
      setBriefingEveningLastAt(refreshed.briefing_evening_last_run_at || '')
      setBriefingEveningLastStatus(refreshed.briefing_evening_last_status || '')
    } catch (err) {
      notify(err instanceof Error ? err.message : `生成${label}失败`, 'error')
    } finally {
      setRunningEdition(null)
    }
  }

  const handleSaveEmailSettings = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingMail(true)
    try {
      const updated = await api.updateEmailSettings({
        enabled: mailEnabled,
        provider: mailProvider,
        allow_email_registration: allowEmailReg,
        smtp_host: smtpHost.trim(),
        smtp_port: Number(smtpPort) || 465,
        smtp_user: smtpUser.trim(),
        smtp_pass: smtpPass.trim() || undefined,
        smtp_use_ssl: smtpUseSsl,
        smtp_use_tls: smtpUseTls,
        resend_api_key: resendKey.trim() || undefined,
        from_email: fromEmail.trim(),
        from_name: fromName.trim() || 'Signal',
      })
      setEmailCfg(updated)
      setSmtpPass('')
      setResendKey('')
      onAuthUpdated({
        ...auth,
        email_enabled: updated.configured,
        allow_email_registration: updated.allow_email_registration,
      })
      notify('邮件发信与验证设置已保存')
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存邮件配置失败', 'error')
    } finally {
      setSavingMail(false)
    }
  }

  const handleTestEmail = async () => {
    const target = testToEmail.trim() || fromEmail.trim()
    if (!target) {
      notify('请先填写测试收件邮箱', 'error')
      return
    }
    setTestingMail(true)
    try {
      const res = await api.testEmailSettings(target)
      notify(res.message || `测试邮件已发送至 ${target}`)
    } catch (err) {
      notify(err instanceof Error ? err.message : '测试发信失败', 'error')
    } finally {
      setTestingMail(false)
    }
  }

  const handleSendBindCode = async () => {
    if (!bindEmailAddr.trim()) {
      notify('请先输入需要绑定的邮箱地址', 'error')
      return
    }
    setSendingBindCode(true)
    try {
      const res = await api.sendEmailCode(bindEmailAddr.trim(), 'bind')
      setBindCooldown(res.cooldown || 60)
      notify(res.message || '验证码已发送至邮箱')
    } catch (err) {
      notify(err instanceof Error ? err.message : '发送验证码失败', 'error')
    } finally {
      setSendingBindCode(false)
    }
  }

  const handleBindAdminEmail = async (e: React.FormEvent) => {
    e.preventDefault()
    setBindingEmail(true)
    try {
      const res = await api.bindEmail(bindEmailAddr.trim(), bindCode.trim())
      onAuthUpdated(res)
      setBindCode('')
      notify('管理员邮箱验证并绑定成功，现在支持使用该邮箱直接登录与找回密码')
    } catch (err) {
      notify(err instanceof Error ? err.message : '绑定邮箱失败', 'error')
    } finally {
      setBindingEmail(false)
    }
  }

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault()
    if (newPwd !== confirmPwd) {
      notify('两次输入的新密码不一致', 'error')
      return
    }
    setSavingPwd(true)
    try {
      await api.changePassword(currentPwd, newPwd, confirmPwd)
      setCurrentPwd('')
      setNewPwd('')
      setConfirmPwd('')
      notify('管理员密码已更新')
    } catch (err) {
      notify(err instanceof Error ? err.message : '修改密码失败', 'error')
    } finally {
      setSavingPwd(false)
    }
  }

  const handleExport = async () => {
    setExporting(true)
    try {
      const data = await api.exportBackup()
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `telegram-forwarder-backup-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
      notify('配置备份 JSON 已导出')
    } catch (err) {
      notify(err instanceof Error ? err.message : '导出失败', 'error')
    } finally {
      setExporting(false)
    }
  }

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setImporting(true)
    try {
      const text = await file.text()
      const json = JSON.parse(text)
      const res = await api.importBackup(json)
      notify(
        `导入完成：新增聊天 ${res.chats_created} 个，新增规则 ${res.rules_created} 条，跳过重复 ${res.rules_skipped} 条`,
      )
      onRefreshAll()
    } catch (err) {
      notify(err instanceof Error ? err.message : '导入失败，请检查 JSON 格式', 'error')
    } finally {
      setImporting(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-slate-900">站点、邮件验证与安全</h2>
        <p className="text-sm text-slate-500 mt-0.5">
          配置前台信息流、SMTP / Resend 邮箱验证与免密登录、管理员邮箱绑定以及配置备份（当前：{username}）
        </p>
      </div>

      {/* Frontend Reader Site Settings */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6">
        <div className="flex items-center gap-2 mb-4">
          <Globe className="w-4 h-4 text-sky-600" />
          <h3 className="text-sm font-semibold text-slate-900">前台信息流与每日简报设置</h3>
        </div>
        <form onSubmit={handleSaveSite} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">前台站点名称</label>
              <input
                type="text"
                value={siteTitle}
                onChange={(e) => setSiteTitle(e.target.value)}
                placeholder="Signal"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">站点副标题</label>
              <input
                type="text"
                value={siteSubtitle}
                onChange={(e) => setSiteSubtitle(e.target.value)}
                placeholder="克制、实时的频道信息流与每日情报简报"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>
          </div>

          <label className="flex items-center justify-between gap-4 py-2 px-3.5 rounded-xl bg-slate-50 border border-slate-200/80 cursor-pointer">
            <div>
              <div className="text-sm font-medium text-slate-800">公开只读前台</div>
              <div className="text-xs text-slate-500 mt-0.5">
                开启后访问根路径 / 直接展示信息流与每日简报；关闭后仅登录后可见
              </div>
            </div>
            <input
              type="checkbox"
              checked={publicFeed}
              onChange={(e) => setPublicFeed(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-sky-600"
            />
          </label>

          {/* Scheduled Morning & Evening Briefings + Email Push */}
          <div className="rounded-2xl bg-slate-50/90 border border-slate-200/90 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={briefingAutoEnabled}
                  onChange={(e) => setBriefingAutoEnabled(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-sky-600"
                />
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-800">
                  <Clock className="w-4 h-4 text-sky-600" />
                  每日早报（07:00）与晚报（19:00）自动生成
                </span>
              </label>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer bg-white px-2.5 py-1 rounded-full border border-slate-200">
                <input
                  type="checkbox"
                  checked={briefingEmailAutoSend}
                  onChange={(e) => setBriefingEmailAutoSend(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-sky-600"
                />
                <Mail className="w-3.5 h-3.5 text-sky-600" />
                <span>生成后自动邮件推送给订阅用户</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Morning Edition Card */}
              <div className="rounded-xl bg-white border border-slate-200/90 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={briefingMorningEnabled}
                      onChange={(e) => setBriefingMorningEnabled(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-amber-600"
                    />
                    <Sun className="w-4 h-4 text-amber-500" />
                    <span className="text-sm font-semibold text-slate-800">每日早报</span>
                  </label>
                  <input
                    type="time"
                    value={briefingMorningTime}
                    onChange={(e) => setBriefingMorningTime(e.target.value || '07:00')}
                    className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg bg-slate-50 tabular-nums"
                  />
                </div>
                <div className="text-[11.5px] text-slate-500">
                  收录范围：昨日晚报时间（{briefingEveningTime}）→ 今日早报时间（{briefingMorningTime}）
                </div>
                {briefingMorningNextRun && (
                  <div className="text-[11.5px] text-amber-700 font-medium tabular-nums">
                    下次生成：{briefingMorningNextRun}
                  </div>
                )}
                {(briefingMorningLastAt || briefingMorningLastStatus) && (
                  <div className="text-[11px] text-slate-400 truncate">
                    {briefingMorningLastAt ? `${briefingMorningLastAt} · ` : ''}
                    {briefingMorningLastStatus}
                  </div>
                )}
              </div>

              {/* Evening Edition Card */}
              <div className="rounded-xl bg-white border border-slate-200/90 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={briefingEveningEnabled}
                      onChange={(e) => setBriefingEveningEnabled(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-sky-600"
                    />
                    <Moon className="w-4 h-4 text-sky-600" />
                    <span className="text-sm font-semibold text-slate-800">每日晚报</span>
                  </label>
                  <input
                    type="time"
                    value={briefingEveningTime}
                    onChange={(e) => setBriefingEveningTime(e.target.value || '19:00')}
                    className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg bg-slate-50 tabular-nums"
                  />
                </div>
                <div className="text-[11.5px] text-slate-500">
                  收录范围：今日早报时间（{briefingMorningTime}）→ 今日晚报时间（{briefingEveningTime}）
                </div>
                {briefingEveningNextRun && (
                  <div className="text-[11.5px] text-sky-700 font-medium tabular-nums">
                    下次生成：{briefingEveningNextRun}
                  </div>
                )}
                {(briefingEveningLastAt || briefingEveningLastStatus) && (
                  <div className="text-[11px] text-slate-400 truncate">
                    {briefingEveningLastAt ? `${briefingEveningLastAt} · ` : ''}
                    {briefingEveningLastStatus}
                  </div>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                简报专用 AI 模型（选填，留空复用全局默认）
              </label>
              <input
                type="text"
                value={briefingModel}
                onChange={(e) => setBriefingModel(e.target.value)}
                placeholder="例如 gpt-6.2-sol / gpt-5.1-codex"
                className="w-full max-w-md px-3 py-1.5 text-sm border border-slate-300 rounded-xl bg-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="submit"
              disabled={savingSite}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-medium"
            >
              <Save className="w-4 h-4" />
              {savingSite ? '保存中...' : '保存前台与定时设置'}
            </button>

            <button
              type="button"
              disabled={runningEdition !== null}
              onClick={() => handleRunBriefingNow('morning', false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 disabled:opacity-60 text-amber-800 text-sm font-medium"
            >
              <Sun className="w-4 h-4" />
              {runningEdition === 'morning' ? '正在生成早报...' : '立即生成早报'}
            </button>

            <button
              type="button"
              disabled={runningEdition !== null}
              onClick={() => handleRunBriefingNow('evening', false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-sky-200 bg-sky-50 hover:bg-sky-100 disabled:opacity-60 text-sky-800 text-sm font-medium"
            >
              <Moon className="w-4 h-4" />
              {runningEdition === 'evening' ? '正在生成晚报...' : '立即生成晚报'}
            </button>
          </div>
        </form>
      </div>

      {/* Dedicated Always-Visible Briefing AI Prompt Editor Card */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-sky-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">早报 / 晚报 AI 简报提示词管理</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                自定义早报与晚报的 AI 写作风格、板块结构与输出规则；留空则自动使用内置专业提示词（标题自动保留「早报|」/「晚报|」前缀）
              </p>
            </div>
          </div>

          <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 text-xs">
            <button
              type="button"
              onClick={() => setActivePromptTab('morning')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition ${
                activePromptTab === 'morning'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sun className="w-3.5 h-3.5 text-amber-500" />
              早报提示词
              {briefingMorningPrompt.trim() && (
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setActivePromptTab('evening')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition ${
                activePromptTab === 'evening'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Moon className="w-3.5 h-3.5 text-sky-500" />
              晚报提示词
              {briefingEveningPrompt.trim() && (
                <span className="w-1.5 h-1.5 rounded-full bg-sky-500" />
              )}
            </button>
          </div>
        </div>

        {activePromptTab === 'morning' ? (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 font-medium">
                每日早报（{briefingMorningTime}）提示词
                <span className="ml-2 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-normal">
                  {briefingMorningPrompt.trim()
                    ? `自定义（${briefingMorningPrompt.trim().length} 字）`
                    : '当前使用系统内置专业早报提示词'}
                </span>
              </span>
              <div className="flex items-center gap-3">
                {defaultPrompts && (
                  <button
                    type="button"
                    onClick={() => setBriefingMorningPrompt(defaultPrompts.morning)}
                    className="inline-flex items-center gap-1 text-sky-600 hover:underline font-medium"
                  >
                    <RotateCcw className="w-3 h-3" />
                    载入内置模板以编辑
                  </button>
                )}
                {briefingMorningPrompt.trim() && (
                  <button
                    type="button"
                    onClick={() => setBriefingMorningPrompt('')}
                    className="text-slate-500 hover:text-rose-600"
                  >
                    清空恢复内置默认
                  </button>
                )}
              </div>
            </div>
            <textarea
              rows={9}
              value={briefingMorningPrompt}
              onChange={(e) => setBriefingMorningPrompt(e.target.value)}
              placeholder={
                defaultPrompts?.morning ||
                '留空则使用系统内置专业《每日早报》提示词（早报|标题、隔夜要闻、四板块结构化 JSON）...'
              }
              className="w-full px-3.5 py-2.5 text-xs font-mono border border-slate-300 rounded-xl bg-white leading-relaxed focus:outline-none focus:ring-2 focus:ring-sky-500/20"
            />
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 font-medium">
                每日晚报（{briefingEveningTime}）提示词
                <span className="ml-2 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-normal">
                  {briefingEveningPrompt.trim()
                    ? `自定义（${briefingEveningPrompt.trim().length} 字）`
                    : '当前使用系统内置专业晚报提示词'}
                </span>
              </span>
              <div className="flex items-center gap-3">
                {defaultPrompts && (
                  <button
                    type="button"
                    onClick={() => setBriefingEveningPrompt(defaultPrompts.evening)}
                    className="inline-flex items-center gap-1 text-sky-600 hover:underline font-medium"
                  >
                    <RotateCcw className="w-3 h-3" />
                    载入内置模板以编辑
                  </button>
                )}
                {briefingEveningPrompt.trim() && (
                  <button
                    type="button"
                    onClick={() => setBriefingEveningPrompt('')}
                    className="text-slate-500 hover:text-rose-600"
                  >
                    清空恢复内置默认
                  </button>
                )}
              </div>
            </div>
            <textarea
              rows={9}
              value={briefingEveningPrompt}
              onChange={(e) => setBriefingEveningPrompt(e.target.value)}
              placeholder={
                defaultPrompts?.evening ||
                '留空则使用系统内置专业《每日晚报》提示词...'
              }
              className="w-full px-3.5 py-2.5 text-xs font-mono border border-slate-300 rounded-xl bg-white leading-relaxed focus:outline-none focus:ring-2 focus:ring-sky-500/20"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-[11.5px] text-slate-500">
            建议保留返回 JSON 结构（title / lead / highlights / content），以便前台刊头、要闻卡片与邮件排版正常解析。
          </p>
          <button
            type="button"
            disabled={savingPrompts}
            onClick={handleSavePromptsOnly}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-medium shrink-0"
          >
            <Save className="w-4 h-4" />
            {savingPrompts ? '保存中...' : '保存简报提示词'}
          </button>
        </div>
      </div>

      {/* Email Verification & Login (SMTP / Resend) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-sky-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">邮箱验证与邮箱登录服务</h3>
              <p className="text-xs text-slate-500">
                支持 SMTP 或 Resend API 发送 6 位邮箱验证码，开启前台阅读账号注册、免密登录、云端收藏同步与密码找回
              </p>
            </div>
          </div>
          <span
            className={`px-2.5 py-1 rounded-full text-xs font-medium ${
              emailCfg?.configured
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : 'bg-slate-100 text-slate-500'
            }`}
          >
            {emailCfg?.configured ? '已启用并就绪' : '未配置 / 未启用'}
          </span>
        </div>

        <form onSubmit={handleSaveEmailSettings} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex items-center justify-between gap-3 py-2.5 px-3.5 rounded-xl bg-slate-50 border border-slate-200/80 cursor-pointer">
              <div>
                <div className="text-sm font-medium text-slate-800">启用邮箱验证与登录</div>
                <div className="text-xs text-slate-500">允许发送 6 位邮箱验证码</div>
              </div>
              <input
                type="checkbox"
                checked={mailEnabled}
                onChange={(e) => setMailEnabled(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-sky-600"
              />
            </label>

            <label className="flex items-center justify-between gap-3 py-2.5 px-3.5 rounded-xl bg-slate-50 border border-slate-200/80 cursor-pointer">
              <div>
                <div className="text-sm font-medium text-slate-800">开放前台邮箱注册</div>
                <div className="text-xs text-slate-500">访客注册后自动获得云端收藏夹（无后台权限）</div>
              </div>
              <input
                type="checkbox"
                checked={allowEmailReg}
                onChange={(e) => setAllowEmailReg(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-sky-600"
              />
            </label>
          </div>

          <div className="flex items-center gap-2">
            {(
              [
                ['smtp', 'SMTP 服务器（QQ / 163 / Gmail / 自建）'],
                ['resend', 'Resend HTTP API（免 SMTP 端口）'],
              ] as const
            ).map(([p, label]) => (
              <button
                key={p}
                type="button"
                onClick={() => setMailProvider(p)}
                className={`px-3.5 py-2 rounded-xl text-xs font-medium border transition ${
                  mailProvider === p
                    ? 'border-sky-500 bg-sky-50 text-sky-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {mailProvider === 'smtp' ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-slate-500">快速填充：</span>
                {SMTP_PRESETS.map((pr) => (
                  <button
                    key={pr.label}
                    type="button"
                    onClick={() => {
                      setSmtpHost(pr.host)
                      setSmtpPort(pr.port)
                      setSmtpUseSsl(pr.ssl)
                      setSmtpUseTls(pr.tls)
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium transition"
                  >
                    {pr.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">SMTP 主机地址</label>
                  <input
                    type="text"
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                    placeholder="smtp.qq.com / smtp.gmail.com"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">端口</label>
                  <input
                    type="number"
                    value={smtpPort}
                    onChange={(e) => setSmtpPort(Number(e.target.value) || 465)}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">SMTP 账号</label>
                  <input
                    type="text"
                    value={smtpUser}
                    onChange={(e) => setSmtpUser(e.target.value)}
                    placeholder="your@email.com"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    SMTP 密码 / 授权码 {emailCfg?.has_smtp_pass && <span className="text-emerald-600">（已保存）</span>}
                  </label>
                  <input
                    type="password"
                    value={smtpPass}
                    onChange={(e) => setSmtpPass(e.target.value)}
                    placeholder={emailCfg?.has_smtp_pass ? '留空保持原密码不变' : '填写授权码或密码'}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5 text-xs text-slate-700">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={smtpUseSsl}
                    onChange={(e) => {
                      setSmtpUseSsl(e.target.checked)
                      if (e.target.checked) setSmtpUseTls(false)
                    }}
                    className="w-4 h-4 rounded border-slate-300 text-sky-600"
                  />
                  <span>使用 SSL（常见 465 端口）</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={smtpUseTls}
                    onChange={(e) => {
                      setSmtpUseTls(e.target.checked)
                      if (e.target.checked) setSmtpUseSsl(false)
                    }}
                    className="w-4 h-4 rounded border-slate-300 text-sky-600"
                  />
                  <span>使用 STARTTLS（常见 587 端口）</span>
                </label>
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Resend API Key {emailCfg?.has_resend_api_key && <span className="text-emerald-600">（已保存）</span>}
              </label>
              <input
                type="password"
                value={resendKey}
                onChange={(e) => setResendKey(e.target.value)}
                placeholder={emailCfg?.has_resend_api_key ? '留空保持原 Key 不变' : 're_xxxxxxxxxxxxxxxx'}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl font-mono"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">发件人邮箱（From）</label>
              <input
                type="email"
                value={fromEmail}
                onChange={(e) => setFromEmail(e.target.value)}
                placeholder="noreply@eggbest.net"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">发件人名称</label>
              <input
                type="text"
                value={fromName}
                onChange={(e) => setFromName(e.target.value)}
                placeholder="Signal"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="submit"
              disabled={savingMail}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-medium"
            >
              <Save className="w-4 h-4" />
              {savingMail ? '保存中...' : '保存邮件配置'}
            </button>

            <div className="flex items-center gap-2">
              <input
                type="email"
                value={testToEmail}
                onChange={(e) => setTestToEmail(e.target.value)}
                placeholder="输入测试收件邮箱"
                className="w-48 px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
              />
              <button
                type="button"
                disabled={testingMail}
                onClick={handleTestEmail}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {testingMail ? '发送中...' : '发测试信'}
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Admin Email Binding & Verification */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-sky-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">管理员邮箱验证与绑定</h3>
              <p className="text-xs text-slate-500">
                绑定并验证邮箱后，可直接使用邮箱 + 密码或 6 位邮箱验证码登录后台，并支持邮箱重置密码
              </p>
            </div>
          </div>
          {auth.email && auth.email_verified && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" />
              已验证：{auth.email}
            </span>
          )}
        </div>

        <form onSubmit={handleBindAdminEmail} className="space-y-3 max-w-md">
          <div className="flex gap-2">
            <input
              type="email"
              required
              value={bindEmailAddr}
              onChange={(e) => setBindEmailAddr(e.target.value)}
              placeholder="输入管理员常用邮箱"
              className="flex-1 min-w-0 px-3.5 py-2 text-sm border border-slate-300 rounded-xl"
            />
            <button
              type="button"
              disabled={!emailCfg?.configured || sendingBindCode || bindCooldown > 0}
              onClick={handleSendBindCode}
              className="px-3.5 py-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 shrink-0 disabled:opacity-50"
            >
              {sendingBindCode ? '发送中…' : bindCooldown > 0 ? `${bindCooldown}s` : '获取验证码'}
            </button>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              required
              value={bindCode}
              onChange={(e) => setBindCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="输入 6 位邮箱验证码"
              className="flex-1 min-w-0 px-3.5 py-2 text-sm tracking-[0.2em] tabular-nums border border-slate-300 rounded-xl"
            />
            <button
              type="submit"
              disabled={!emailCfg?.configured || bindingEmail || bindCode.length < 6}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-medium shrink-0"
            >
              {bindingEmail ? '验证中…' : '验证并绑定'}
            </button>
          </div>
        </form>
      </div>

      {/* Backup */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">规则配置备份与导入</h3>
          <p className="text-xs text-slate-500 mt-1">
            导出包含所有聊天、转发规则、关键词、正则替换、媒体过滤、AI 审查与推送配置；导入时会自动跳过已存在的相同源→目标规则，安全无覆盖。
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button
            onClick={handleExport}
            disabled={exporting}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-medium transition"
          >
            <Download className="w-4 h-4" />
            {exporting ? '正在导出...' : '导出 JSON 备份'}
          </button>

          <button
            onClick={() => fileRef.current?.click()}
            disabled={importing}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium transition"
          >
            <Upload className="w-4 h-4" />
            {importing ? '正在导入...' : '从 JSON 导入规则'}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>
      </div>

      {/* Password */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6">
        <div className="flex items-center gap-2 mb-4">
          <KeyRound className="w-4 h-4 text-sky-600" />
          <h3 className="text-sm font-semibold text-slate-900">修改管理员密码</h3>
        </div>
        <form onSubmit={handlePasswordChange} className="space-y-4 max-w-md">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">当前密码</label>
            <input
              type="password"
              required
              value={currentPwd}
              onChange={(e) => setCurrentPwd(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">新密码（至少 6 位）</label>
            <input
              type="password"
              required
              minLength={6}
              value={newPwd}
              onChange={(e) => setNewPwd(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">确认新密码</label>
            <input
              type="password"
              required
              minLength={6}
              value={confirmPwd}
              onChange={(e) => setConfirmPwd(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
            />
          </div>
          <button
            type="submit"
            disabled={savingPwd}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-medium transition"
          >
            {savingPwd ? '保存中...' : '更新密码'}
          </button>
        </form>
      </div>
    </div>
  )
}

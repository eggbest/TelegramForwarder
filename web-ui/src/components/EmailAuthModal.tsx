import React, { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Cloud,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Moon,
  Settings,
  ShieldCheck,
  Sun,
  User as UserIcon,
  X,
} from 'lucide-react'
import { api } from '../api'
import type { AuthStatus } from '../types'
import { BrandLogo } from './BrandLogo'
import type { GalleryTheme } from './ShareSheetModal'

interface EmailAuthModalProps {
  auth: AuthStatus | null
  siteTitle: string
  theme: GalleryTheme
  onAuthUpdated: (next: AuthStatus) => void
  onLogout: () => Promise<void>
  onOpenAdmin: () => void
  onClose: () => void
  notify: (msg: string, type?: 'success' | 'error') => void
}

type AuthTab = 'otp_login' | 'password_login' | 'register' | 'reset'

export const EmailAuthModal: React.FC<EmailAuthModalProps> = ({
  auth,
  siteTitle,
  theme,
  onAuthUpdated,
  onLogout,
  onOpenAdmin,
  onClose,
  notify,
}) => {
  const emailEnabled = Boolean(auth?.email_enabled)
  const allowReg = auth?.allow_email_registration !== false

  const [tab, setTab] = useState<AuthTab>(emailEnabled ? 'otp_login' : 'password_login')
  const [email, setEmail] = useState(auth?.email || '')
  const [code, setCode] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const [sendingCode, setSendingCode] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [savingSub, setSavingSub] = useState(false)
  const [regMorning, setRegMorning] = useState(true)
  const [regEvening, setRegEvening] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000)
    return () => window.clearTimeout(timer)
  }, [cooldown])

  const sendCode = async (purpose: 'login' | 'register' | 'bind' | 'reset') => {
    const cleanEmail = email.trim()
    if (!cleanEmail) {
      setError('请先输入电子邮箱地址')
      return
    }
    setError('')
    setSendingCode(true)
    try {
      const res = await api.sendEmailCode(cleanEmail, purpose)
      setCooldown(res.cooldown || 60)
      notify(res.message || '验证码已发送至邮箱')
    } catch (err) {
      setError(err instanceof Error ? err.message : '发送验证码失败')
    } finally {
      setSendingCode(false)
    }
  }

  const handleOtpLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      const res = await api.verifyEmailLogin(email.trim(), code.trim())
      onAuthUpdated(res)
      notify('邮箱验证登录成功，收藏夹已开启云端同步')
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '验证码登录失败')
    } finally {
      setSubmitting(false)
    }
  }

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      const res = await api.login(username.trim(), password)
      onAuthUpdated(res)
      notify(`欢迎回来，${res.display_name || res.username}`)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败')
    } finally {
      setSubmitting(false)
    }
  }

  const handleEmailRegister = async (e: React.FormEvent) => {
    e.preventDefault()
    if (password !== confirmPassword) {
      setError('两次输入的密码不一致')
      return
    }
    setError('')
    setSubmitting(true)
    try {
      const res = await api.registerWithEmail({
        email: email.trim(),
        code: code.trim(),
        username: username.trim() || undefined,
        password,
        confirm_password: confirmPassword,
        briefing_morning: regMorning,
        briefing_evening: regEvening,
      })
      onAuthUpdated(res)
      notify('邮箱验证注册成功，已自动登录')
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '注册失败')
    } finally {
      setSubmitting(false)
    }
  }

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (password !== confirmPassword) {
      setError('两次输入的新密码不一致')
      return
    }
    setError('')
    setSubmitting(true)
    try {
      const res = await api.resetPasswordWithEmail({
        email: email.trim(),
        code: code.trim(),
        new_password: password,
        confirm_password: confirmPassword,
      })
      notify(res.message || '密码重置成功，请登录')
      setUsername(email.trim())
      setPassword('')
      setConfirmPassword('')
      setCode('')
      setTab('password_login')
    } catch (err) {
      setError(err instanceof Error ? err.message : '重置密码失败')
    } finally {
      setSubmitting(false)
    }
  }

  const handleBindEmail = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      const res = await api.bindEmail(email.trim(), code.trim())
      onAuthUpdated(res)
      setCode('')
      notify('邮箱验证并绑定成功')
    } catch (err) {
      setError(err instanceof Error ? err.message : '绑定邮箱失败')
    } finally {
      setSubmitting(false)
    }
  }

  const handleToggleSubscription = async (edition: 'morning' | 'evening') => {
    if (!auth?.authenticated || savingSub) return
    const nextVal = edition === 'morning' ? !auth.briefing_morning : !auth.briefing_evening
    setSavingSub(true)
    try {
      const updated = await api.updateMySubscriptions(
        edition === 'morning'
          ? { briefing_morning: nextVal }
          : { briefing_evening: nextVal },
      )
      onAuthUpdated(updated)
      notify(
        `${edition === 'morning' ? '每日早报（07:00）' : '每日晚报（19:00）'}邮件推送已${
          nextVal ? '开启' : '取消订阅'
        }`,
      )
    } catch (err) {
      notify(err instanceof Error ? err.message : '更新订阅偏好失败', 'error')
    } finally {
      setSavingSub(false)
    }
  }

  const inputStyle: React.CSSProperties = {
    backgroundColor: 'var(--g-subtle)',
    border: '1px solid var(--g-rule)',
    color: 'var(--g-ink)',
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={auth?.authenticated ? '账号与邮箱验证' : '邮箱登录与注册'}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[440px] rounded-[24px] overflow-hidden shadow-2xl"
        style={{
          backgroundColor: 'var(--g-paper)',
          border: '1px solid var(--g-rule)',
          color: 'var(--g-ink)',
        }}
      >
        {/* Header */}
        <div
          className="px-6 py-4 flex items-center justify-between gap-3"
          style={{ borderBottom: '1px solid var(--g-rule)' }}
        >
          <div className="flex items-center gap-2.5">
            <BrandLogo size={26} variant={theme} />
            <div>
              <h2 className="font-editorial text-[17px] font-semibold leading-tight">
                {auth?.authenticated ? '阅读账号中心' : `${siteTitle} · 账号登录`}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full gallery-transition"
            style={{ backgroundColor: 'var(--g-subtle)', color: 'var(--g-muted)' }}
            aria-label="关闭登录窗口"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          {auth?.authenticated ? (
            /* ==================== AUTHENTICATED ACCOUNT VIEW ==================== */
            <div className="space-y-5">
              <div
                className="rounded-2xl p-4 flex items-center justify-between gap-3"
                style={{ backgroundColor: 'var(--g-subtle)' }}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-semibold truncate">
                      {auth.display_name || auth.username}
                    </span>
                    <span
                      className="px-2 py-0.5 rounded-full text-[11px] font-medium"
                      style={{
                        backgroundColor: 'var(--g-paper)',
                        color: auth.role === 'admin' ? 'var(--g-accent)' : 'var(--g-muted)',
                      }}
                    >
                      {auth.role === 'admin' ? '管理员' : '阅读成员'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[12.5px]" style={{ color: 'var(--g-muted)' }}>
                    <Mail className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {auth.email ? auth.email : '尚未绑定验证邮箱'}
                    </span>
                    {auth.email && auth.email_verified && (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--g-accent)' }} />
                    )}
                  </div>
                </div>
                <Cloud className="w-5 h-5 shrink-0" style={{ color: 'var(--g-accent)' }} />
              </div>

              <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--g-muted)' }}>
                当前账号已开启云端收藏同步，在任意设备登录后均可无缝查看收藏动态。
              </p>

              {/* Morning & Evening Briefing Email Subscription Preferences */}
              <div
                className="rounded-2xl p-4 space-y-3"
                style={{
                  backgroundColor: 'var(--g-subtle)',
                  border: '1px solid var(--g-rule)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[13px] font-semibold">早晚报邮件推送订阅</div>
                  <span className="text-[11px]" style={{ color: 'var(--g-faint)' }}>
                    支持随时一键退订
                  </span>
                </div>

                {!auth.email || !auth.email_verified ? (
                  <p className="text-[12px] leading-relaxed" style={{ color: 'var(--g-muted)' }}>
                    在下方绑定并验证电子邮箱后，即可自动接收每日早报（07:00）与晚报（19:00）邮件。
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={savingSub}
                      onClick={() => handleToggleSubscription('morning')}
                      className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-left gallery-transition disabled:opacity-60"
                      style={{
                        backgroundColor: 'var(--g-paper)',
                        border: `1px solid ${auth.briefing_morning ? 'var(--g-accent)' : 'var(--g-rule)'}`,
                      }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                          <Sun className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--g-accent)' }} />
                          <span>每日早报</span>
                        </div>
                        <div className="text-[11px] tabular-nums mt-0.5" style={{ color: 'var(--g-faint)' }}>
                          每日 07:00
                        </div>
                      </div>
                      <span
                        className="px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0"
                        style={{
                          backgroundColor: auth.briefing_morning ? 'var(--g-ink)' : 'var(--g-subtle)',
                          color: auth.briefing_morning ? 'var(--g-paper)' : 'var(--g-muted)',
                        }}
                      >
                        {auth.briefing_morning ? '已订阅' : '已关闭'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={savingSub}
                      onClick={() => handleToggleSubscription('evening')}
                      className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-left gallery-transition disabled:opacity-60"
                      style={{
                        backgroundColor: 'var(--g-paper)',
                        border: `1px solid ${auth.briefing_evening ? 'var(--g-accent)' : 'var(--g-rule)'}`,
                      }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                          <Moon className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--g-accent)' }} />
                          <span>每日晚报</span>
                        </div>
                        <div className="text-[11px] tabular-nums mt-0.5" style={{ color: 'var(--g-faint)' }}>
                          每日 19:00
                        </div>
                      </div>
                      <span
                        className="px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0"
                        style={{
                          backgroundColor: auth.briefing_evening ? 'var(--g-ink)' : 'var(--g-subtle)',
                          color: auth.briefing_evening ? 'var(--g-paper)' : 'var(--g-muted)',
                        }}
                      >
                        {auth.briefing_evening ? '已订阅' : '已关闭'}
                      </span>
                    </button>
                  </div>
                )}
              </div>

              {/* Bind / Update Verified Email */}
              <form
                onSubmit={handleBindEmail}
                className="space-y-3 pt-4"
                style={{ borderTop: '1px solid var(--g-rule)' }}
              >
                <div className="text-[13px] font-semibold">
                  {auth.email ? '更换或重新验证邮箱' : '绑定并验证电子邮箱'}
                </div>

                {!emailEnabled && (
                  <p className="text-[12px] leading-relaxed" style={{ color: 'var(--g-muted)' }}>
                    管理员尚未配置 SMTP / Resend 发信服务；请先在「后台 → 备份与安全」中配置邮件发信。
                  </p>
                )}

                {error && (
                  <div className="rounded-xl px-3.5 py-2.5 text-[12.5px] bg-rose-500/10 text-rose-600 border border-rose-500/20">
                    {error}
                  </div>
                )}

                <div className="flex gap-2">
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="flex-1 min-w-0 px-3.5 py-2 rounded-xl text-[13.5px] focus:outline-none"
                    style={inputStyle}
                  />
                  <button
                    type="button"
                    disabled={!emailEnabled || sendingCode || cooldown > 0}
                    onClick={() => sendCode('bind')}
                    className="px-3 py-2 rounded-xl text-[12.5px] font-medium shrink-0 disabled:opacity-50 gallery-transition"
                    style={{
                      backgroundColor: 'var(--g-subtle)',
                      border: '1px solid var(--g-rule)',
                      color: 'var(--g-ink)',
                    }}
                  >
                    {sendingCode ? '发送中…' : cooldown > 0 ? `${cooldown}s` : '发验证码'}
                  </button>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="输入 6 位邮箱验证码"
                    className="flex-1 min-w-0 px-3.5 py-2 rounded-xl text-[13.5px] tracking-[0.18em] tabular-nums focus:outline-none"
                    style={inputStyle}
                  />
                  <button
                    type="submit"
                    disabled={!emailEnabled || submitting || code.length < 6}
                    className="px-4 py-2 rounded-xl text-[13px] font-medium shrink-0 disabled:opacity-50 gallery-transition"
                    style={{ backgroundColor: 'var(--g-ink)', color: 'var(--g-paper)' }}
                  >
                    {submitting ? '验证中…' : '验证绑定'}
                  </button>
                </div>
              </form>

              <div
                className="pt-4 flex items-center justify-between gap-3"
                style={{ borderTop: '1px solid var(--g-rule)' }}
              >
                {auth.role === 'admin' ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose()
                      onOpenAdmin()
                    }}
                    className="inline-flex items-center gap-1.5 text-[13px] font-medium hover:underline"
                    style={{ color: 'var(--g-accent)' }}
                  >
                    <Settings className="w-3.5 h-3.5" />
                    进入管理后台
                  </button>
                ) : (
                  <span className="text-[12px]" style={{ color: 'var(--g-faint)' }}>
                    已安全登录
                  </span>
                )}

                <button
                  type="button"
                  onClick={async () => {
                    await onLogout()
                    onClose()
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[13px] font-medium gallery-transition"
                  style={{
                    backgroundColor: 'var(--g-subtle)',
                    color: 'var(--g-muted)',
                  }}
                >
                  <LogOut className="w-3.5 h-3.5" />
                  退出登录
                </button>
              </div>
            </div>
          ) : (
            /* ==================== GUEST LOGIN / REGISTER / RESET ==================== */
            <>
              {/* Mode Tabs */}
              <div
                className="grid grid-cols-3 gap-1 p-1 rounded-full text-[12.5px]"
                style={{ backgroundColor: 'var(--g-subtle)' }}
              >
                {(
                  [
                    ['otp_login', '邮箱验证码'],
                    ['password_login', '密码登录'],
                    ['register', '邮箱注册'],
                  ] as const
                ).map(([k, label]) => {
                  const active = tab === k
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        setTab(k)
                        setError('')
                      }}
                      className="py-1.5 rounded-full font-medium gallery-transition"
                      style={{
                        backgroundColor: active ? 'var(--g-paper)' : 'transparent',
                        color: active ? 'var(--g-ink)' : 'var(--g-muted)',
                      }}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>

              {!emailEnabled && tab !== 'password_login' && (
                <div
                  className="rounded-xl px-3.5 py-2.5 text-[12.5px] leading-relaxed"
                  style={{
                    backgroundColor: 'var(--g-subtle)',
                    color: 'var(--g-muted)',
                    border: '1px solid var(--g-rule)',
                  }}
                >
                  站点暂未配置发信服务（SMTP / Resend），请使用「密码登录」，或由管理员在后台完成发信配置。
                </div>
              )}

              {error && (
                <div className="rounded-xl px-3.5 py-2.5 text-[12.5px] bg-rose-500/10 text-rose-600 border border-rose-500/20">
                  {error}
                </div>
              )}

              {tab === 'otp_login' && (
                <form onSubmit={handleOtpLogin} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <label className="block text-[12.5px] font-medium" style={{ color: 'var(--g-muted)' }}>
                      电子邮箱
                    </label>
                    <div className="flex gap-2">
                      <div className="relative flex-1 min-w-0">
                        <Mail
                          className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
                          style={{ color: 'var(--g-faint)' }}
                        />
                        <input
                          type="email"
                          required
                          autoFocus
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="name@example.com"
                          className="w-full pl-9 pr-3 py-2.5 rounded-xl text-[14px] focus:outline-none"
                          style={inputStyle}
                        />
                      </div>
                      <button
                        type="button"
                        disabled={!emailEnabled || sendingCode || cooldown > 0}
                        onClick={() => sendCode('login')}
                        className="px-3.5 py-2 rounded-xl text-[12.5px] font-medium shrink-0 disabled:opacity-50 gallery-transition"
                        style={{
                          backgroundColor: 'var(--g-subtle)',
                          border: '1px solid var(--g-rule)',
                          color: 'var(--g-ink)',
                        }}
                      >
                        {sendingCode ? '发送中…' : cooldown > 0 ? `${cooldown}s` : '获取验证码'}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-[12.5px] font-medium" style={{ color: 'var(--g-muted)' }}>
                      6 位邮箱验证码
                    </label>
                    <div className="relative">
                      <ShieldCheck
                        className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
                        style={{ color: 'var(--g-faint)' }}
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        value={code}
                        onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="请输入邮件收到的 6 位数字"
                        className="w-full pl-9 pr-3 py-2.5 rounded-xl text-[14px] tracking-[0.2em] tabular-nums focus:outline-none"
                        style={inputStyle}
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={!emailEnabled || submitting}
                    className="w-full py-2.5 rounded-xl text-[14px] font-medium disabled:opacity-50 gallery-transition"
                    style={{ backgroundColor: 'var(--g-ink)', color: 'var(--g-paper)' }}
                  >
                    {submitting ? '正在验证登录…' : '验证并登录'}
                  </button>

                  <p className="text-[12px] text-center" style={{ color: 'var(--g-faint)' }}>
                    {allowReg
                      ? '未注册邮箱验证通过后将自动创建阅读账号并开启云端收藏同步'
                      : '仅限已绑定邮箱的账号快捷登录'}
                  </p>
                </form>
              )}

              {tab === 'password_login' && (
                <form onSubmit={handlePasswordLogin} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <label className="block text-[12.5px] font-medium" style={{ color: 'var(--g-muted)' }}>
                      用户名或邮箱
                    </label>
                    <div className="relative">
                      <UserIcon
                        className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
                        style={{ color: 'var(--g-faint)' }}
                      />
                      <input
                        type="text"
                        required
                        autoFocus
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="输入用户名或已绑定邮箱"
                        className="w-full pl-9 pr-3 py-2.5 rounded-xl text-[14px] focus:outline-none"
                        style={inputStyle}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[12.5px] font-medium" style={{ color: 'var(--g-muted)' }}>
                        密码
                      </label>
                      {emailEnabled && (
                        <button
                          type="button"
                          onClick={() => {
                            setTab('reset')
                            setError('')
                          }}
                          className="text-[12px] hover:underline"
                          style={{ color: 'var(--g-accent)' }}
                        >
                          忘记密码？
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock
                        className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
                        style={{ color: 'var(--g-faint)' }}
                      />
                      <input
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="请输入密码"
                        className="w-full pl-9 pr-3 py-2.5 rounded-xl text-[14px] focus:outline-none"
                        style={inputStyle}
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 rounded-xl text-[14px] font-medium disabled:opacity-50 gallery-transition"
                    style={{ backgroundColor: 'var(--g-ink)', color: 'var(--g-paper)' }}
                  >
                    {submitting ? '登录中…' : '立即登录'}
                  </button>
                </form>
              )}

              {tab === 'register' && (
                <form onSubmit={handleEmailRegister} className="space-y-3">
                  <div className="flex gap-2">
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="电子邮箱 (name@example.com)"
                      className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl text-[13.5px] focus:outline-none"
                      style={inputStyle}
                    />
                    <button
                      type="button"
                      disabled={!emailEnabled || !allowReg || sendingCode || cooldown > 0}
                      onClick={() => sendCode('register')}
                      className="px-3 py-2 rounded-xl text-[12.5px] font-medium shrink-0 disabled:opacity-50 gallery-transition"
                      style={{
                        backgroundColor: 'var(--g-subtle)',
                        border: '1px solid var(--g-rule)',
                        color: 'var(--g-ink)',
                      }}
                    >
                      {sendingCode ? '发送中…' : cooldown > 0 ? `${cooldown}s` : '获取验证码'}
                    </button>
                  </div>

                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="6 位邮箱验证码"
                    className="w-full px-3.5 py-2.5 rounded-xl text-[13.5px] tracking-[0.18em] tabular-nums focus:outline-none"
                    style={inputStyle}
                  />

                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="昵称 / 用户名（选填，默认取邮箱前缀）"
                    className="w-full px-3.5 py-2.5 rounded-xl text-[13.5px] focus:outline-none"
                    style={inputStyle}
                  />

                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="设置密码（至少 6 位）"
                      className="w-full px-3.5 py-2.5 rounded-xl text-[13.5px] focus:outline-none"
                      style={inputStyle}
                    />
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="确认密码"
                      className="w-full px-3.5 py-2.5 rounded-xl text-[13.5px] focus:outline-none"
                      style={inputStyle}
                    />
                  </div>

                  <div
                    className="rounded-xl px-3.5 py-2.5 space-y-1.5 text-[12px]"
                    style={{ backgroundColor: 'var(--g-subtle)', color: 'var(--g-muted)' }}
                  >
                    <div className="font-medium" style={{ color: 'var(--g-ink)' }}>
                      订阅早晚报邮件（可随时在邮件底部一键退订）
                    </div>
                    <div className="flex items-center gap-4">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={regMorning}
                          onChange={(e) => setRegMorning(e.target.checked)}
                        />
                        <span>早报（07:00）</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={regEvening}
                          onChange={(e) => setRegEvening(e.target.checked)}
                        />
                        <span>晚报（19:00）</span>
                      </label>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={!emailEnabled || !allowReg || submitting}
                    className="w-full py-2.5 rounded-xl text-[14px] font-medium disabled:opacity-50 gallery-transition"
                    style={{ backgroundColor: 'var(--g-ink)', color: 'var(--g-paper)' }}
                  >
                    {submitting ? '正在注册…' : '验证邮箱并注册'}
                  </button>
                </form>
              )}

              {tab === 'reset' && (
                <form onSubmit={handleResetPassword} className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold">
                      <KeyRound className="w-3.5 h-3.5" style={{ color: 'var(--g-accent)' }} />
                      通过邮箱重置密码
                    </span>
                    <button
                      type="button"
                      onClick={() => setTab('password_login')}
                      className="text-[12px] hover:underline"
                      style={{ color: 'var(--g-muted)' }}
                    >
                      返回登录
                    </button>
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="已绑定的电子邮箱"
                      className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl text-[13.5px] focus:outline-none"
                      style={inputStyle}
                    />
                    <button
                      type="button"
                      disabled={!emailEnabled || sendingCode || cooldown > 0}
                      onClick={() => sendCode('reset')}
                      className="px-3 py-2 rounded-xl text-[12.5px] font-medium shrink-0 disabled:opacity-50"
                      style={{
                        backgroundColor: 'var(--g-subtle)',
                        border: '1px solid var(--g-rule)',
                        color: 'var(--g-ink)',
                      }}
                    >
                      {sendingCode ? '发送中…' : cooldown > 0 ? `${cooldown}s` : '发验证码'}
                    </button>
                  </div>

                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="6 位邮箱验证码"
                    className="w-full px-3.5 py-2.5 rounded-xl text-[13.5px] tracking-[0.18em] tabular-nums focus:outline-none"
                    style={inputStyle}
                  />

                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="新密码（至少 6 位）"
                      className="w-full px-3.5 py-2.5 rounded-xl text-[13.5px] focus:outline-none"
                      style={inputStyle}
                    />
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="确认新密码"
                      className="w-full px-3.5 py-2.5 rounded-xl text-[13.5px] focus:outline-none"
                      style={inputStyle}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={!emailEnabled || submitting}
                    className="w-full py-2.5 rounded-xl text-[14px] font-medium disabled:opacity-50"
                    style={{ backgroundColor: 'var(--g-ink)', color: 'var(--g-paper)' }}
                  >
                    {submitting ? '正在重置…' : '确认重置密码'}
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

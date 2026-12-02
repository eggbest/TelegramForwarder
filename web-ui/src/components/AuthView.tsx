import React, { useEffect, useState } from 'react'
import { KeyRound, Lock, Mail, ShieldCheck, User as UserIcon } from 'lucide-react'
import { api } from '../api'
import type { AuthStatus } from '../types'
import { BrandLogo } from './BrandLogo'

interface AuthViewProps {
  initialized: boolean
  emailEnabled?: boolean
  version: string
  onAuthenticated: (auth: AuthStatus) => void
  onBackToFront?: () => void
}

type AdminAuthTab = 'password' | 'email_otp' | 'reset'

export const AuthView: React.FC<AuthViewProps> = ({
  initialized,
  emailEnabled = false,
  version,
  onAuthenticated,
  onBackToFront,
}) => {
  const [authTab, setAuthTab] = useState<AdminAuthTab>('password')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const [sendingCode, setSendingCode] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')

  useEffect(() => {
    if (cooldown <= 0) return
    const t = window.setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000)
    return () => window.clearTimeout(t)
  }, [cooldown])

  const handleSendCode = async (purpose: 'login' | 'reset') => {
    if (!email.trim()) {
      setError('请先输入管理员绑定的电子邮箱')
      return
    }
    setError('')
    setInfo('')
    setSendingCode(true)
    try {
      const res = await api.sendEmailCode(email.trim(), purpose)
      setCooldown(res.cooldown || 60)
      setInfo(res.message || '6 位验证码已发送至邮箱')
    } catch (err) {
      setError(err instanceof Error ? err.message : '发送验证码失败')
    } finally {
      setSendingCode(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setInfo('')
    setLoading(true)
    try {
      if (!initialized) {
        if (password !== confirmPassword) {
          setError('两次输入的密码不一致')
          setLoading(false)
          return
        }
        const res = await api.register(username, password, confirmPassword)
        onAuthenticated(res)
      } else if (authTab === 'email_otp') {
        const res = await api.verifyEmailLogin(email.trim(), code.trim())
        onAuthenticated(res)
      } else if (authTab === 'reset') {
        if (password !== confirmPassword) {
          setError('两次输入的新密码不一致')
          setLoading(false)
          return
        }
        const res = await api.resetPasswordWithEmail({
          email: email.trim(),
          code: code.trim(),
          new_password: password,
          confirm_password: confirmPassword,
        })
        setInfo(res.message || '密码已重置，请使用新密码登录')
        setUsername(email.trim())
        setPassword('')
        setConfirmPassword('')
        setCode('')
        setAuthTab('password')
      } else {
        const res = await api.login(username, password)
        onAuthenticated(res)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '认证失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[#f6f8fa] px-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm p-8">
        <div className="flex items-center gap-3 mb-6">
          <BrandLogo size={44} variant="admin" className="shadow-sm rounded-[12px]" />
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">TelegramForwarder</h1>
            <p className="text-sm text-slate-500">
              {initialized ? '管理控制台登录' : '首次使用 · 初始化管理员账号'}
            </p>
          </div>
        </div>

        {!initialized && (
          <div className="mb-5 flex items-start gap-2.5 rounded-xl bg-sky-50 border border-sky-200/80 px-3.5 py-3 text-sm text-sky-900">
            <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0 text-sky-600" />
            <span>检测到数据库尚未创建管理员账号，请设置首个管理员凭据（与 RSS 后台共享账号）。</span>
          </div>
        )}

        {initialized && emailEnabled && authTab !== 'reset' && (
          <div className="mb-5 grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 text-xs font-medium">
            <button
              type="button"
              onClick={() => {
                setAuthTab('password')
                setError('')
              }}
              className={`py-2 rounded-lg transition ${
                authTab === 'password'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              账号 / 邮箱密码
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthTab('email_otp')
                setError('')
              }}
              className={`py-2 rounded-lg transition ${
                authTab === 'email_otp'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              邮箱验证码登录
            </button>
          </div>
        )}

        {info && (
          <div className="mb-4 rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-sm text-emerald-700">
            {info}
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-sm text-rose-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {!initialized || authTab === 'password' ? (
            <>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  {initialized ? '用户名或已绑定邮箱' : '管理员用户名'}
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    autoFocus
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={initialized ? 'admin 或 name@example.com' : 'admin'}
                    className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500 transition"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-sm font-medium text-slate-700">密码</label>
                  {initialized && emailEnabled && (
                    <button
                      type="button"
                      onClick={() => {
                        setAuthTab('reset')
                        setError('')
                        setInfo('')
                      }}
                      className="text-xs font-medium text-sky-600 hover:underline"
                    >
                      忘记密码？邮箱重置
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    minLength={initialized ? 1 : 6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={initialized ? '请输入密码' : '至少 6 位字符'}
                    className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500 transition"
                  />
                </div>
              </div>

              {!initialized && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">确认密码</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="再次输入密码"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500 transition"
                    />
                  </div>
                </div>
              )}
            </>
          ) : authTab === 'email_otp' ? (
            <>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">电子邮箱</label>
                <div className="flex gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      required
                      autoFocus
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@example.com"
                      className="w-full pl-10 pr-3 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500 transition"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={sendingCode || cooldown > 0}
                    onClick={() => handleSendCode('login')}
                    className="px-3.5 py-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 shrink-0 disabled:opacity-50"
                  >
                    {sendingCode ? '发送中…' : cooldown > 0 ? `${cooldown}s` : '获取验证码'}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">6 位邮箱验证码</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="请输入 6 位数字验证码"
                  className="w-full px-3.5 py-2.5 text-sm tracking-[0.2em] tabular-nums bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500 transition"
                />
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <KeyRound className="w-3.5 h-3.5 text-sky-600" />
                  通过已绑定邮箱重置密码
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('password')
                    setError('')
                  }}
                  className="text-xs text-slate-500 hover:text-slate-800"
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
                  placeholder="已绑定的管理员邮箱"
                  className="flex-1 min-w-0 px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl"
                />
                <button
                  type="button"
                  disabled={sendingCode || cooldown > 0}
                  onClick={() => handleSendCode('reset')}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 shrink-0 disabled:opacity-50"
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
                placeholder="输入 6 位邮箱验证码"
                className="w-full px-3.5 py-2.5 text-sm tracking-[0.2em] tabular-nums bg-white border border-slate-300 rounded-xl"
              />

              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="新密码（至少 6 位）"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="确认新密码"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl"
                />
              </div>
            </>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-medium shadow-xs transition"
          >
            {loading
              ? '请稍候...'
              : !initialized
                ? '创建管理员并进入'
                : authTab === 'email_otp'
                  ? '验证并登录管理面板'
                  : authTab === 'reset'
                    ? '确认重置密码'
                    : '登录管理面板'}
          </button>
        </form>
      </div>

      <div className="mt-5 flex items-center gap-4 text-xs text-slate-400">
        {onBackToFront && (
          <button
            type="button"
            onClick={onBackToFront}
            className="text-slate-600 hover:text-slate-900 font-medium transition"
          >
            ← 返回前台信息流
          </button>
        )}
        <span>TelegramForwarder {version ? `v${version}` : ''}</span>
      </div>
    </div>
  )
}

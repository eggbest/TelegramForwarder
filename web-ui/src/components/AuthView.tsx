import React, { useState } from 'react'
import { Lock, Send, ShieldCheck, User as UserIcon } from 'lucide-react'
import { api } from '../api'

interface AuthViewProps {
  initialized: boolean
  version: string
  onAuthenticated: (username: string) => void
  onBackToFront?: () => void
}

export const AuthView: React.FC<AuthViewProps> = ({
  initialized,
  version,
  onAuthenticated,
  onBackToFront,
}) => {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      if (!initialized) {
        if (password !== confirmPassword) {
          setError('两次输入的密码不一致')
          setLoading(false)
          return
        }
        const res = await api.register(username, password, confirmPassword)
        onAuthenticated(res.username)
      } else {
        const res = await api.login(username, password)
        onAuthenticated(res.username)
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
          <div className="w-11 h-11 rounded-xl bg-sky-600 text-white flex items-center justify-center shadow-sm">
            <Send className="w-5 h-5" />
          </div>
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

        {error && (
          <div className="mb-4 rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-sm text-rose-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">用户名</label>
            <div className="relative">
              <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin"
                className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500 transition"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">密码</label>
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

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-medium shadow-sm transition"
          >
            {loading ? '处理中...' : initialized ? '登录管理面板' : '创建管理员并进入'}
          </button>
        </form>
      </div>
      <div className="mt-5 flex items-center gap-4 text-xs text-slate-400">
        {onBackToFront && (
          <button
            type="button"
            onClick={onBackToFront}
            className="text-slate-600 hover:text-slate-900 font-medium hover:underline"
          >
            ← 返回前台信息流
          </button>
        )}
        <span>TelegramForwarder v{version}</span>
      </div>
    </div>
  )
}

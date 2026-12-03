import React, { useCallback, useEffect, useState } from 'react'
import {
  Ban,
  Bookmark,
  CheckCircle2,
  Mail,
  Moon,
  RefreshCw,
  Search,
  Send,
  Shield,
  Sun,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react'
import { api } from '../api'
import type { AdminLatestBriefingItem, AdminUserItem, AdminUsersResponse } from '../types'

interface AdminUsersViewProps {
  adminEmail?: string | null
  notify: (msg: string, type?: 'success' | 'error') => void
}

export const AdminUsersView: React.FC<AdminUsersViewProps> = ({ adminEmail, notify }) => {
  const [data, setData] = useState<AdminUsersResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [debouncedQ, setDebouncedQ] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [verifiedFilter, setVerifiedFilter] = useState('all')
  const [subFilter, setSubFilter] = useState('all')
  const [page, setPage] = useState(1)
  const [busyUserId, setBusyUserId] = useState<number | null>(null)
  const [sendingBriefingId, setSendingBriefingId] = useState<number | null>(null)
  const [testEmailInput, setTestEmailInput] = useState(adminEmail || '')

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQ(q.trim())
      setPage(1)
    }, 220)
    return () => window.clearTimeout(t)
  }, [q])

  const loadUsers = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.listAdminUsers({
        q: debouncedQ || undefined,
        role: roleFilter,
        verified: verifiedFilter,
        subscribed: subFilter,
        page,
        page_size: 20,
      })
      setData(res)
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载用户看板失败', 'error')
    } finally {
      setLoading(false)
    }
  }, [debouncedQ, roleFilter, verifiedFilter, subFilter, page, notify])

  useEffect(() => {
    loadUsers()
  }, [loadUsers])

  const patchUser = async (
    u: AdminUserItem,
    payload: Parameters<typeof api.updateAdminUser>[1],
    successMsg: string,
  ) => {
    setBusyUserId(u.id)
    try {
      await api.updateAdminUser(u.id, payload)
      notify(successMsg)
      await loadUsers()
    } catch (err) {
      notify(err instanceof Error ? err.message : '更新用户失败', 'error')
    } finally {
      setBusyUserId(null)
    }
  }

  const handleDeleteUser = async (u: AdminUserItem) => {
    if (!window.confirm(`确定永久删除用户「${u.display_name || u.username}」及其云端收藏夹？此操作不可撤销。`)) {
      return
    }
    setBusyUserId(u.id)
    try {
      await api.deleteAdminUser(u.id)
      notify(`已删除用户 ${u.username}`)
      await loadUsers()
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除用户失败', 'error')
    } finally {
      setBusyUserId(null)
    }
  }

  const handleDispatchBriefing = async (b: AdminLatestBriefingItem, isTest: boolean) => {
    if (isTest) {
      const target = testEmailInput.trim()
      if (!target) {
        notify('请先填写测试收件邮箱', 'error')
        return
      }
      setSendingBriefingId(b.id)
      try {
        const res = await api.sendBriefingEmail(b.id, target)
        notify(`已发送《${b.edition_label}》预览邮件至 ${target}（成功 ${res.delivery.sent_count} 封）`)
        await loadUsers()
      } catch (err) {
        notify(err instanceof Error ? err.message : '发送测试邮件失败', 'error')
      } finally {
        setSendingBriefingId(null)
      }
      return
    }

    const subCount = b.edition === 'morning' ? data?.summary.morning_subscribers || 0 : data?.summary.evening_subscribers || 0
    if (
      !window.confirm(
        `确定立即向当前 ${subCount} 位订阅了「${b.edition_label}」的已验证用户推送《${b.title}》（${b.briefing_date}）？`,
      )
    ) {
      return
    }
    setSendingBriefingId(b.id)
    try {
      const res = await api.sendBriefingEmail(b.id)
      notify(
        `推送完成：成功 ${res.delivery.sent_count}/${res.delivery.total_recipients} 封${
          res.delivery.failed_count > 0 ? `，失败 ${res.delivery.failed_count} 封` : ''
        }`,
      )
      await loadUsers()
    } catch (err) {
      notify(err instanceof Error ? err.message : '推送简报邮件失败', 'error')
    } finally {
      setSendingBriefingId(null)
    }
  }

  const summary = data?.summary
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">用户与早晚报订阅看板</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            管理注册成员、邮箱验证状态、早报（07:00）/ 晚报（19:00）邮件订阅偏好及历史投递记录
          </p>
        </div>
        <button
          type="button"
          onClick={loadUsers}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          刷新看板
        </button>
      </div>

      {/* KPI Metrics Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>注册总用户</span>
            <Users className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {summary?.total_users ?? '—'}
          </div>
          <div className="mt-1 text-[11.5px] text-slate-500">
            管理员 {summary?.admin_count ?? 0} · 阅读成员 {summary?.reader_count ?? 0}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>已验证邮箱</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {summary?.verified_email_count ?? '—'}
          </div>
          <div className="mt-1 text-[11.5px] text-slate-500">
            活跃订阅 {summary?.active_subscribers ?? 0} 人
            {summary?.disabled_count ? ` · 禁用 ${summary.disabled_count}` : ''}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>早报订阅（07:00）</span>
            <Sun className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-700 tabular-nums">
            {summary?.morning_subscribers ?? '—'}
          </div>
          <div className="mt-1 text-[11.5px] text-slate-500">隔夜 19:00–07:00 动态</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>晚报订阅（19:00）</span>
            <Moon className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-sky-700 tabular-nums">
            {summary?.evening_subscribers ?? '—'}
          </div>
          <div className="mt-1 text-[11.5px] text-slate-500">日间 07:00–19:00 动态</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>近 30 天投递</span>
            <Mail className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {summary?.sent_30d ?? 0}
            <span className="text-xs font-normal text-slate-400 ml-1">封</span>
          </div>
          <div className="mt-1 text-[11.5px] text-slate-500">
            {summary?.batches_30d ?? 0} 批次
            {summary?.failed_30d ? ` · 失败 ${summary.failed_30d}` : ' · 零失败'}
          </div>
        </div>
      </div>

      {/* Quick Briefing Email Dispatch Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Send className="w-4 h-4 text-sky-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">最新早晚报邮件派发</h3>
              <p className="text-xs text-slate-500">
                支持向指定测试邮箱预览 RFC 8058 规范邮件效果，或手动补发给全部已验证订阅用户（每封含一键退订链接）
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="email"
              value={testEmailInput}
              onChange={(e) => setTestEmailInput(e.target.value)}
              placeholder="输入测试预览邮箱"
              className="w-52 px-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20"
            />
            <span
              className={`px-2.5 py-1 rounded-full text-[11.5px] font-medium ${
                summary?.email_configured
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-amber-50 text-amber-700 border border-amber-200'
              }`}
            >
              {summary?.email_configured ? '发信服务就绪' : '未配置发信'}
            </span>
          </div>
        </div>

        {!data?.latest_briefings?.length ? (
          <div className="text-xs text-slate-500 bg-slate-50 rounded-xl px-4 py-3">
            暂无已存档的早报或晚报，请先在前台或「站点、邮件与安全」生成一期简报。
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {data.latest_briefings.map((b) => (
              <div
                key={b.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200/80"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        b.edition === 'morning'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-sky-100 text-sky-800'
                      }`}
                    >
                      {b.edition === 'morning' ? <Sun className="w-3 h-3" /> : <Moon className="w-3 h-3" />}
                      {b.edition_label}
                    </span>
                    <span className="text-xs text-slate-500 tabular-nums">{b.briefing_date}</span>
                  </div>
                  <div className="text-sm font-semibold text-slate-900 truncate">{b.title}</div>
                  <div className="text-[11.5px] text-slate-500">
                    {b.emailed_at
                      ? `上次推送 ${b.emailed_at}（累计 ${b.emailed_count} 人）`
                      : '尚未群发给订阅用户'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={!summary?.email_configured || sendingBriefingId === b.id}
                    onClick={() => handleDispatchBriefing(b, true)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50 text-xs font-medium text-slate-700"
                  >
                    发预览
                  </button>
                  <button
                    type="button"
                    disabled={!summary?.email_configured || sendingBriefingId === b.id}
                    onClick={() => handleDispatchBriefing(b, false)}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-white"
                  >
                    {sendingBriefingId === b.id ? '发送中...' : '群发订阅者'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* User Management Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="搜索用户名、昵称或邮箱..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value)
                setPage(1)
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700"
            >
              <option value="all">全部角色</option>
              <option value="admin">管理员</option>
              <option value="reader">阅读成员</option>
            </select>

            <select
              value={verifiedFilter}
              onChange={(e) => {
                setVerifiedFilter(e.target.value)
                setPage(1)
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700"
            >
              <option value="all">全部邮箱状态</option>
              <option value="yes">已验证邮箱</option>
              <option value="no">未验证/未绑定</option>
            </select>

            <select
              value={subFilter}
              onChange={(e) => {
                setSubFilter(e.target.value)
                setPage(1)
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700"
            >
              <option value="all">全部订阅状态</option>
              <option value="any">已订阅早/晚报</option>
              <option value="morning">订阅早报</option>
              <option value="evening">订阅晚报</option>
              <option value="none">未订阅</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200 text-[11.5px] font-semibold text-slate-500">
                <th className="py-3 px-4">用户与邮箱</th>
                <th className="py-3 px-3">角色与状态</th>
                <th className="py-3 px-3">早晚报邮件订阅</th>
                <th className="py-3 px-3">收藏</th>
                <th className="py-3 px-3">注册 / 最近登录</th>
                <th className="py-3 px-4 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading && !data ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400 text-sm">
                    正在加载用户列表...
                  </td>
                </tr>
              ) : !data?.items?.length ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400 text-sm">
                    暂无符合条件的用户
                  </td>
                </tr>
              ) : (
                data.items.map((u) => {
                  const busy = busyUserId === u.id
                  const canReceiveEmail = Boolean(u.email && u.email_verified && !u.is_disabled)
                  return (
                    <tr key={u.id} className={`hover:bg-slate-50/60 ${u.is_disabled ? 'opacity-60' : ''}`}>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                          <span>{u.display_name || u.username}</span>
                          <span className="text-xs font-normal text-slate-400">@{u.username}</span>
                          {u.is_self && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 text-[10.5px] font-medium">
                              当前
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                          <span>{u.email || '未绑定邮箱'}</span>
                          {u.email && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10.5px] font-medium ${
                                u.email_verified
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-amber-50 text-amber-700'
                              }`}
                            >
                              {u.email_verified ? '已验证' : '未验证'}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${
                              u.role === 'admin'
                                ? 'bg-indigo-50 text-indigo-700'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {u.role === 'admin' && <Shield className="w-3 h-3" />}
                            {u.role === 'admin' ? '管理员' : '阅读成员'}
                          </span>
                          {u.is_disabled && (
                            <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-rose-50 text-rose-700">
                              已禁用
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              patchUser(
                                u,
                                { briefing_morning: !u.briefing_morning },
                                `${u.username} 的早报订阅已${u.briefing_morning ? '关闭' : '开启'}`,
                              )
                            }
                            title={canReceiveEmail ? '点击切换早报订阅' : '邮箱未验证或账号已禁用，暂不会投递'}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
                              u.briefing_morning
                                ? 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                                : 'bg-white border-slate-200 text-slate-400 hover:text-slate-600'
                            }`}
                          >
                            <Sun className="w-3 h-3" />
                            早报
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              patchUser(
                                u,
                                { briefing_evening: !u.briefing_evening },
                                `${u.username} 的晚报订阅已${u.briefing_evening ? '关闭' : '开启'}`,
                              )
                            }
                            title={canReceiveEmail ? '点击切换晚报订阅' : '邮箱未验证或账号已禁用，暂不会投递'}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
                              u.briefing_evening
                                ? 'bg-sky-50 border-sky-200 text-sky-800 hover:bg-sky-100'
                                : 'bg-white border-slate-200 text-slate-400 hover:text-slate-600'
                            }`}
                          >
                            <Moon className="w-3 h-3" />
                            晚报
                          </button>
                        </div>
                      </td>

                      <td className="py-3.5 px-3">
                        <span className="inline-flex items-center gap-1 text-xs text-slate-600 tabular-nums">
                          <Bookmark className="w-3.5 h-3.5 text-slate-400" />
                          {u.bookmark_count}
                        </span>
                      </td>

                      <td className="py-3.5 px-3 text-xs text-slate-500 tabular-nums">
                        <div>注册：{u.created_at || '—'}</div>
                        <div className="text-slate-400 mt-0.5">登录：{u.last_login_at || '—'}</div>
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {!u.is_self && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  patchUser(
                                    u,
                                    { role: u.role === 'admin' ? 'reader' : 'admin' },
                                    `已将 ${u.username} 调整为${u.role === 'admin' ? '阅读成员' : '管理员'}`,
                                  )
                                }
                                className="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs text-slate-600 transition"
                                title={u.role === 'admin' ? '降级为普通阅读成员' : '设为管理员'}
                              >
                                {u.role === 'admin' ? '设成员' : '设管理'}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  patchUser(
                                    u,
                                    { is_disabled: !u.is_disabled },
                                    `已${u.is_disabled ? '恢复启用' : '禁用'}账号 ${u.username}`,
                                  )
                                }
                                className={`p-1.5 rounded-lg border transition ${
                                  u.is_disabled
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                    : 'border-slate-200 bg-white text-slate-500 hover:text-amber-600'
                                }`}
                                title={u.is_disabled ? '重新启用账号' : '禁用账号'}
                              >
                                {u.is_disabled ? <UserCheck className="w-3.5 h-3.5" /> : <Ban className="w-3.5 h-3.5" />}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleDeleteUser(u)}
                                className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-400 hover:text-rose-600 hover:border-rose-200 transition"
                                title="删除用户"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <span>
              共 {data?.total ?? 0} 位用户 · 第 {page}/{totalPages} 页
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-lg border border-slate-200 disabled:opacity-40"
              >
                上一页
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1 rounded-lg border border-slate-200 disabled:opacity-40"
              >
                下一页
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Recent Briefing Email Delivery Logs */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">近期早晚报邮件投递记录</h3>
            <p className="text-xs text-slate-500 mt-0.5">记录最近 25 次自动定时推送、手动群发与测试预览结果</p>
          </div>
        </div>
        {!data?.delivery_logs?.length ? (
          <div className="p-8 text-center text-xs text-slate-400">暂无早晚报邮件投递记录</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 font-semibold">
                  <th className="py-2.5 px-4">发送时间</th>
                  <th className="py-2.5 px-3">期别与版别</th>
                  <th className="py-2.5 px-3">触发方式</th>
                  <th className="py-2.5 px-3">送达统计</th>
                  <th className="py-2.5 px-4">备注 / 异常</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.delivery_logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/50">
                    <td className="py-2.5 px-4 tabular-nums text-slate-600">{log.created_at}</td>
                    <td className="py-2.5 px-3">
                      <span className="tabular-nums font-medium text-slate-800 mr-1.5">{log.briefing_date}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded font-medium ${
                          log.edition === 'morning'
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-sky-50 text-sky-700'
                        }`}
                      >
                        {log.edition_label}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {log.trigger_type === 'auto' ? '定时自动' : log.trigger_type === 'test' ? '测试预览' : '手动群发'}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">
                      <span className="text-emerald-700 font-semibold">{log.sent_count}</span>
                      <span className="text-slate-400"> / {log.total_recipients}</span>
                      {log.failed_count > 0 && (
                        <span className="ml-2 text-rose-600 font-medium">失败 {log.failed_count}</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-slate-500 max-w-xs truncate">
                      {log.error_summary || '全部送达'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

import React, { useState } from 'react'
import { Check, Edit2, MessageSquare, Plus, Trash2, X } from 'lucide-react'
import { api } from '../api'
import type { ChatItem } from '../types'

interface ChatsViewProps {
  chats: ChatItem[]
  onRefresh: () => void
  notify: (msg: string, type?: 'success' | 'error') => void
}

export const ChatsView: React.FC<ChatsViewProps> = ({ chats, onRefresh, notify }) => {
  const [tgId, setTgId] = useState('')
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editName, setEditName] = useState('')
  const [editTgId, setEditTgId] = useState('')

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!tgId.trim()) return
    setCreating(true)
    try {
      await api.createChat(tgId.trim(), name.trim() || undefined)
      setTgId('')
      setName('')
      notify('聊天记录已添加')
      onRefresh()
    } catch (err) {
      notify(err instanceof Error ? err.message : '添加失败', 'error')
    } finally {
      setCreating(false)
    }
  }

  const startEdit = (chat: ChatItem) => {
    setEditingId(chat.id)
    setEditName(chat.name)
    setEditTgId(chat.telegram_chat_id)
  }

  const saveEdit = async (chatId: number) => {
    try {
      await api.updateChat(chatId, { telegram_chat_id: editTgId.trim(), name: editName.trim() })
      setEditingId(null)
      notify('聊天信息已更新')
      onRefresh()
    } catch (err) {
      notify(err instanceof Error ? err.message : '更新失败', 'error')
    }
  }

  const handleDelete = async (chat: ChatItem) => {
    if (!window.confirm(`确定删除聊天「${chat.name}」(${chat.telegram_chat_id}) 吗？`)) return
    try {
      await api.deleteChat(chat.id)
      notify('聊天记录已删除')
      onRefresh()
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-slate-900">聊天管理</h2>
        <p className="text-sm text-slate-500 mt-0.5">
          管理所有 Telegram 频道、群组与个人聊天 ID（新建转发规则时可直接选择）
        </p>
      </div>

      <form
        onSubmit={handleCreate}
        className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-end gap-3"
      >
        <div className="flex-1 min-w-[200px]">
          <label className="block text-xs font-medium text-slate-600 mb-1">
            Telegram Chat ID（频道通常以 -100 开头）
          </label>
          <input
            type="text"
            required
            value={tgId}
            onChange={(e) => setTgId(e.target.value)}
            placeholder="-1001234567890"
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
          />
        </div>
        <div className="flex-1 min-w-[200px]">
          <label className="block text-xs font-medium text-slate-600 mb-1">显示名称（可选）</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：科技资讯频道"
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
          />
        </div>
        <button
          type="submit"
          disabled={creating}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-medium transition"
        >
          <Plus className="w-4 h-4" />
          添加聊天
        </button>
      </form>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">ID</th>
                <th className="py-3 px-4">名称</th>
                <th className="py-3 px-4">Telegram Chat ID</th>
                <th className="py-3 px-4">关联规则</th>
                <th className="py-3 px-4 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {chats.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-slate-500">
                    暂无聊天记录
                  </td>
                </tr>
              ) : (
                chats.map((chat) => (
                  <tr key={chat.id} className="hover:bg-slate-50/70 transition">
                    <td className="py-3 px-4 text-slate-400 tabular-nums">#{chat.id}</td>
                    <td className="py-3 px-4 font-medium text-slate-800">
                      {editingId === chat.id ? (
                        <input
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="w-full px-2.5 py-1 text-sm border border-sky-400 rounded-lg focus:outline-none"
                        />
                      ) : (
                        <div className="flex items-center gap-2">
                          <MessageSquare className="w-4 h-4 text-slate-400 shrink-0" />
                          <span>{chat.name}</span>
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-600 tabular-nums">
                      {editingId === chat.id ? (
                        <input
                          value={editTgId}
                          onChange={(e) => setEditTgId(e.target.value)}
                          className="w-full px-2.5 py-1 text-sm border border-sky-400 rounded-lg focus:outline-none"
                        />
                      ) : (
                        <code className="text-xs bg-slate-100 px-2 py-0.5 rounded-md">
                          {chat.telegram_chat_id}
                        </code>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 tabular-nums">
                      源 {chat.source_rule_count ?? 0} · 目标 {chat.target_rule_count ?? 0}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1">
                        {editingId === chat.id ? (
                          <>
                            <button
                              onClick={() => saveEdit(chat.id)}
                              className="p-1.5 rounded-lg text-emerald-600 hover:bg-emerald-50"
                              title="保存"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => setEditingId(null)}
                              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
                              title="取消"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              onClick={() => startEdit(chat)}
                              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                              title="编辑"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleDelete(chat)}
                              className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              title="删除"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

import React, { useRef, useState } from 'react'
import { Download, KeyRound, Upload } from 'lucide-react'
import { api } from '../api'

interface SettingsViewProps {
  username: string
  onRefreshAll: () => void
  notify: (msg: string, type?: 'success' | 'error') => void
}

export const SettingsView: React.FC<SettingsViewProps> = ({ username, onRefreshAll, notify }) => {
  const [currentPwd, setCurrentPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')
  const [savingPwd, setSavingPwd] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)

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
        <h2 className="text-xl font-bold tracking-tight text-slate-900">备份与安全</h2>
        <p className="text-sm text-slate-500 mt-0.5">
          导出/导入全部转发规则 JSON 快照，或修改当前管理员（{username}）密码
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">规则配置备份与导入</h3>
          <p className="text-xs text-slate-500 mt-1">
            导出包含所有聊天、转发规则、关键词、正则替换、媒体过滤与推送配置；导入时会自动跳过已存在的相同源→目标规则，安全无覆盖。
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

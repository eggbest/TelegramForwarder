import React, { useState } from 'react'
import {
  CheckCircle2,
  FlaskConical,
  Play,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react'
import { api } from '../api'
import type { RuleSummary, SandboxResult } from '../types'

interface SandboxViewProps {
  rules: RuleSummary[]
  onRefreshOverview: () => void
  notify: (msg: string, type?: 'success' | 'error') => void
}

const SAMPLE_MESSAGES = [
  {
    label: '正常科技资讯',
    text: 'OpenAI 正式开源了新一代轻量级本地推理工具链，支持 Windows 与 Linux 零配置部署，详见 https://github.com/example/project',
  },
  {
    label: '疑似广告引流',
    text: '🔥限时特价优惠券！内部返利群招代理，私聊加微信领取大额推广补贴，日赚 500+ 不是梦！',
  },
  {
    label: '含替换词消息',
    text: '最新资讯来自 @old_channel，欢迎关注获取每日更新。',
  },
]

export const SandboxView: React.FC<SandboxViewProps> = ({ rules, onRefreshOverview, notify }) => {
  const [selectedRuleId, setSelectedRuleId] = useState<string>(rules[0]?.id ? String(rules[0].id) : '')
  const [messageText, setMessageText] = useState(SAMPLE_MESSAGES[0].text)
  const [runAiModeration, setRunAiModeration] = useState(true)
  const [saveToAudit, setSaveToAudit] = useState(false)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<SandboxResult | null>(null)

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedRuleId) {
      notify('请先选择一条转发规则', 'error')
      return
    }
    setRunning(true)
    try {
      const res = await api.testRuleSandbox(
        Number(selectedRuleId),
        messageText,
        runAiModeration,
        saveToAudit,
      )
      setResult(res)
      if (saveToAudit) {
        onRefreshOverview()
        notify('沙盒测试完成，并已写入审计日志')
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : '测试执行失败', 'error')
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-slate-900">规则测试沙盒</h2>
        <p className="text-sm text-slate-500 mt-0.5">
          输入任意模拟消息，逐阶段演练「关键词过滤 → 正则替换 → AI 内容审查」链路，无需真的往频道发测试消息
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Input Panel */}
        <form
          onSubmit={handleRun}
          className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-4 h-fit"
        >
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">选择要测试的转发规则</label>
            <select
              value={selectedRuleId}
              onChange={(e) => setSelectedRuleId(e.target.value)}
              className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/30"
            >
              <option value="">请选择规则...</option>
              {rules.map((r) => (
                <option key={r.id} value={r.id}>
                  #{r.id} {r.source_chat?.name} → {r.target_chat?.name}
                  {r.enable_ai_filter ? ' [AI审查]' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-700">模拟消息内容</label>
              <div className="flex flex-wrap gap-1">
                {SAMPLE_MESSAGES.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    onClick={() => setMessageText(s.text)}
                    className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-sky-50 hover:text-sky-700 text-[11px] text-slate-600 transition"
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              rows={6}
              required
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              placeholder="在此粘贴任意 Telegram 消息文本..."
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/30"
            />
          </div>

          <div className="space-y-2 pt-1">
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={runAiModeration}
                onChange={(e) => setRunAiModeration(e.target.checked)}
              />
              <span>启用 AI 内容审查阶段（未配真实 Key 时自动启发式模拟）</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={saveToAudit}
                onChange={(e) => setSaveToAudit(e.target.checked)}
              />
              <span>将本次测试结果写入「审计日志 / 待审队列」</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={running || rules.length === 0}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-medium shadow-sm transition"
          >
            <Play className="w-4 h-4" />
            {running ? '正在执行过滤链路...' : '开始模拟测试'}
          </button>
        </form>

        {/* Right Output Panel */}
        <div className="lg:col-span-7 space-y-4">
          {!result ? (
            <div className="bg-white border border-slate-200 rounded-2xl py-20 px-6 text-center space-y-2.5">
              <FlaskConical className="w-9 h-9 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-600">等待执行规则演练</p>
              <p className="text-xs text-slate-400 max-w-sm mx-auto">
                在左侧选择规则并输入模拟消息，即可查看每一步过滤器命中详情、AI 审查风险评分与最终转发效果。
              </p>
            </div>
          ) : (
            <>
              {/* Final Verdict Banner */}
              <div
                className={`rounded-2xl border p-4 flex items-center justify-between gap-3 ${
                  result.will_forward
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : result.final_status === 'pending_review'
                      ? 'bg-violet-50 border-violet-200 text-violet-900'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                <div className="flex items-center gap-3">
                  {result.will_forward ? (
                    <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0" />
                  ) : result.final_status === 'pending_review' ? (
                    <ShieldAlert className="w-6 h-6 text-violet-600 shrink-0" />
                  ) : (
                    <XCircle className="w-6 h-6 text-rose-600 shrink-0" />
                  )}
                  <div>
                    <div className="text-sm font-bold">
                      {result.will_forward
                        ? result.final_status === 'tagged_ai'
                          ? '最终结论：AI 打标后放行转发'
                          : '最终结论：通过全部过滤，允许转发'
                        : result.final_status === 'pending_review'
                          ? '最终结论：暂缓转发，转入 AI 人工待审队列'
                          : '最终结论：消息已被拦截，不会转发'}
                    </div>
                    <div className="text-xs opacity-80 mt-0.5">
                      规则 #{result.rule_id} · 状态码 `{result.final_status}`
                    </div>
                  </div>
                </div>
                {result.ai_result && (
                  <div className="text-right shrink-0">
                    <div className="text-xs opacity-75">AI 风险分</div>
                    <div className="text-xl font-bold tabular-nums">{result.ai_result.score}/100</div>
                  </div>
                )}
              </div>

              {/* Pipeline Trace */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">过滤管道执行追踪</h3>
                <div className="space-y-2.5">
                  {result.steps.map((step, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 flex items-start gap-3"
                    >
                      {step.passed ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-rose-600 mt-0.5 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-800">{step.stage}</div>
                        <div className="text-xs text-slate-600 mt-0.5">{step.detail}</div>
                        {step.matches.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            {step.matches.map((m, i) => (
                              <span
                                key={i}
                                className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] text-slate-700"
                              >
                                {m}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* AI Detail */}
              {result.ai_result?.simulated && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    当前环境未检测到可用真实 AI API Key，AI 审查阶段已自动使用本地启发式规则模拟；部署到生产服务器并配置 `.env` 中的 Key 后将直接调用真实大模型。
                  </span>
                </div>
              )}

              {/* Final Output Preview */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
                <h3 className="text-sm font-semibold text-slate-900">最终输出预览</h3>
                <div className="rounded-xl bg-slate-900 text-slate-100 p-4 text-sm whitespace-pre-wrap break-words font-sans leading-relaxed">
                  {result.output_text}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

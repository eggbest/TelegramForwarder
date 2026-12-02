import React, { useEffect, useMemo, useState } from 'react'
import {
  Check,
  Copy,
  Download,
  FileText,
  Image as ImageIcon,
  Link2,
  Send,
  Share2,
  X,
} from 'lucide-react'
import type { DailyBriefingItem, StreamItem } from '../types'
import { BrandLogo } from './BrandLogo'
import { renderTelegramMarkdown, stripTelegramMarkdown } from '../utils/telegramMarkdown'

export type GalleryTheme = 'porcelain' | 'parchment' | 'obsidian'

export type ShareTarget =
  | { kind: 'post'; item: StreamItem }
  | { kind: 'briefing'; briefing: DailyBriefingItem }

interface ShareSheetModalProps {
  target: ShareTarget
  siteTitle: string
  initialTheme: GalleryTheme
  onClose: () => void
  notify: (msg: string, type?: 'success' | 'error') => void
}

interface CardPalette {
  outerBg: string
  paperBg: string
  border: string
  ruleStrong: string
  ink: string
  muted: string
  faint: string
  accent: string
  subtleBg: string
  logoBgStart: string
  logoBgEnd: string
  logoWingTop: string
  logoAccentStart: string
  logoAccentEnd: string
  logoArc: string
}

const CARD_PALETTES: Record<GalleryTheme, CardPalette> = {
  porcelain: {
    outerBg: '#F2F1EC',
    paperBg: '#FFFFFF',
    border: '#E5E3DC',
    ruleStrong: '#161614',
    ink: '#161614',
    muted: '#57554E',
    faint: '#8D8A82',
    accent: '#9A6B2F',
    subtleBg: '#F6F5F0',
    logoBgStart: '#1E1E1B',
    logoBgEnd: '#0E0E0D',
    logoWingTop: '#F6F5F0',
    logoAccentStart: '#E7C88B',
    logoAccentEnd: '#C69C53',
    logoArc: '#E7C88B',
  },
  parchment: {
    outerBg: '#E7DAC6',
    paperBg: '#FAF5EC',
    border: '#DFD2BC',
    ruleStrong: '#271F17',
    ink: '#271F17',
    muted: '#655748',
    faint: '#968572',
    accent: '#9C5B27',
    subtleBg: '#F1E8D8',
    logoBgStart: '#2B221A',
    logoBgEnd: '#1B1510',
    logoWingTop: '#F7F1E6',
    logoAccentStart: '#E5A86E',
    logoAccentEnd: '#B96F37',
    logoArc: '#E5A86E',
  },
  obsidian: {
    outerBg: '#0B0C0F',
    paperBg: '#15171C',
    border: '#272A34',
    ruleStrong: '#E8E6DF',
    ink: '#F2F1EC',
    muted: '#A3A6B1',
    faint: '#6C707E',
    accent: '#E2C07D',
    subtleBg: '#1E2128',
    logoBgStart: '#262A34',
    logoBgEnd: '#16181F',
    logoWingTop: '#F5F4EF',
    logoAccentStart: '#E7C88B',
    logoAccentEnd: '#C69C53',
    logoArc: '#E7C88B',
  },
}

const THEME_OPTIONS: Array<{ id: GalleryTheme; label: string; dot: string; ring: string }> = [
  { id: 'porcelain', label: '纸白', dot: '#f8f8f6', ring: '#c8c6be' },
  { id: 'parchment', label: '暖宣', dot: '#eadfcd', ring: '#bfa98a' },
  { id: 'obsidian', label: '墨黑', dot: '#17191e', ring: '#5c606d' },
]

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function drawCanvasLogo(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  p: CardPalette,
) {
  ctx.save()
  ctx.translate(x, y)
  const s = size / 64
  ctx.scale(s, s)

  const bgGrad = ctx.createLinearGradient(6, 4, 58, 60)
  bgGrad.addColorStop(0, p.logoBgStart)
  bgGrad.addColorStop(1, p.logoBgEnd)
  drawRoundedRect(ctx, 2, 2, 60, 60, 16)
  ctx.fillStyle = bgGrad
  ctx.fill()

  ctx.lineWidth = 1.5
  ctx.strokeStyle = 'rgba(255,255,255,0.16)'
  drawRoundedRect(ctx, 2.75, 2.75, 58.5, 58.5, 15.25)
  ctx.stroke()

  // Upper ivory dispatch fold
  ctx.beginPath()
  ctx.moveTo(16, 27.5)
  ctx.lineTo(47.5, 16.5)
  ctx.lineTo(36.5, 34.5)
  ctx.closePath()
  ctx.fillStyle = p.logoWingTop
  ctx.fill()

  // Lower warm gold prism fold
  const foldGrad = ctx.createLinearGradient(20, 30, 50, 50)
  foldGrad.addColorStop(0, p.logoAccentStart)
  foldGrad.addColorStop(1, p.logoAccentEnd)
  ctx.beginPath()
  ctx.moveTo(26.5, 31.2)
  ctx.lineTo(36.5, 34.5)
  ctx.lineTo(32.8, 48.2)
  ctx.closePath()
  ctx.fillStyle = foldGrad
  ctx.fill()

  // Signal wave arc
  ctx.beginPath()
  ctx.moveTo(40.5, 41.5)
  ctx.bezierCurveTo(43.2, 40.3, 45.4, 38.1, 46.6, 35.4)
  ctx.strokeStyle = p.logoArc
  ctx.lineWidth = 2.4
  ctx.lineCap = 'round'
  ctx.stroke()

  // Colophon dot
  ctx.beginPath()
  ctx.arc(46.5, 45.5, 2.2, 0, Math.PI * 2)
  ctx.fillStyle = p.logoArc
  ctx.fill()

  ctx.restore()
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const paragraphs = (text || '').replace(/\r\n/g, '\n').split('\n')
  const lines: string[] = []
  let truncated = false

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const para = paragraphs[pIdx].trim()
    if (!para) {
      if (lines.length > 0 && lines[lines.length - 1] !== '') {
        lines.push('')
      }
      continue
    }

    let current = ''
    const chars = Array.from(para)
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i]
      const test = current + ch
      if (ctx.measureText(test).width > maxWidth && current.length > 0) {
        lines.push(current)
        current = ch
        if (lines.length >= maxLines) {
          truncated = true
          break
        }
      } else {
        current = test
      }
    }
    if (truncated) break
    if (current) {
      lines.push(current)
      if (lines.length >= maxLines && pIdx < paragraphs.length - 1) {
        truncated = true
        break
      }
    }
  }

  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }

  if (truncated && lines.length > 0) {
    let last = lines[lines.length - 1]
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1)
    }
    lines[lines.length - 1] = `${last}…`
  }

  return lines
}

function formatEditorialDateCn(dateStr: string): string {
  const parts = (dateStr || '').split('-').map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr
  const [y, m, d] = parts
  const dt = new Date(y, m - 1, d)
  const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
  return `${y} 年 ${m} 月 ${d} 日 · ${weekdays[dt.getDay()]}`
}

function renderShareCardCanvas(
  target: ShareTarget,
  cardTheme: GalleryTheme,
  siteTitle: string,
  hostLabel: string,
): HTMLCanvasElement {
  const p = CARD_PALETTES[cardTheme]
  const scale = 2
  const width = 560
  const outerPad = 24
  const cardX = outerPad
  const cardW = width - outerPad * 2
  const innerPadX = 36
  const innerPadY = 34
  const contentW = cardW - innerPadX * 2

  const sansFont = '"Inter", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif'
  const serifFont = '"Newsreader", "Noto Serif SC", "Songti SC", Georgia, serif'

  // Measure pass
  const probe = document.createElement('canvas').getContext('2d')!

  let bodyHeight = 0
  let postLines: string[] = []
  let briefingTitleLines: string[] = []
  let briefingLeadLines: string[] = []
  let briefingHighlights: Array<{ topic: string; summaryLines: string[]; channel: string }> = []

  if (target.kind === 'post') {
    const cleanBody =
      stripTelegramMarkdown(target.item.content, { dropLinkFooter: true }) ||
      stripTelegramMarkdown(target.item.content)
    probe.font = `400 15.5px ${sansFont}`
    postLines = wrapTextLines(probe, cleanBody, contentW, 18)
    const headerH = 56
    const bodyLinesH = postLines.reduce((acc, l) => acc + (l === '' ? 12 : 26), 0)
    const footerH = 62
    bodyHeight = innerPadY + headerH + 22 + Math.max(bodyLinesH, 52) + 28 + footerH + innerPadY
  } else {
    probe.font = `600 24px ${serifFont}`
    briefingTitleLines = wrapTextLines(probe, target.briefing.title, contentW, 3)
    probe.font = `400 14.5px ${sansFont}`
    briefingLeadLines = target.briefing.lead
      ? wrapTextLines(probe, target.briefing.lead, contentW, 4)
      : []
    const rawHighlights = (target.briefing.highlights || []).slice(0, 4)
    briefingHighlights = rawHighlights.map((h) => {
      probe.font = `400 13.5px ${sansFont}`
      const combined = h.topic && h.summary ? `${h.topic}：${h.summary}` : h.topic || h.summary
      return {
        topic: h.topic,
        channel: h.channel,
        summaryLines: wrapTextLines(probe, combined, contentW - 28, 3),
      }
    })
    const mastheadH = 44
    const titleH = briefingTitleLines.length * 33
    const leadH = briefingLeadLines.length > 0 ? 12 + briefingLeadLines.length * 23 : 0
    const hlH =
      briefingHighlights.length > 0
        ? 26 +
          briefingHighlights.reduce((acc, item) => acc + item.summaryLines.length * 21 + 12, 0)
        : 0
    const footerH = 62
    bodyHeight = innerPadY + mastheadH + 18 + titleH + leadH + hlH + 24 + footerH + innerPadY
  }

  const totalH = Math.max(320, bodyHeight + outerPad * 2)
  const canvas = document.createElement('canvas')
  canvas.width = width * scale
  canvas.height = totalH * scale
  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)
  ctx.textBaseline = 'top'

  // Outer gallery backdrop
  ctx.fillStyle = p.outerBg
  ctx.fillRect(0, 0, width, totalH)

  // Elevated paper card
  const cardY = outerPad
  const cardH = totalH - outerPad * 2
  ctx.save()
  ctx.shadowColor = cardTheme === 'obsidian' ? 'rgba(0,0,0,0.45)' : 'rgba(20,18,14,0.08)'
  ctx.shadowBlur = 22
  ctx.shadowOffsetY = 8
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 20)
  ctx.fillStyle = p.paperBg
  ctx.fill()
  ctx.restore()

  ctx.lineWidth = 1
  ctx.strokeStyle = p.border
  drawRoundedRect(ctx, cardX + 0.5, cardY + 0.5, cardW - 1, cardH - 1, 20)
  ctx.stroke()

  const left = cardX + innerPadX
  let y = cardY + innerPadY

  if (target.kind === 'post') {
    const item = target.item

    // Header: Bespoke Logo + Channel Name + Timestamp
    drawCanvasLogo(ctx, left, y + 2, 36, p)
    ctx.font = `600 16px ${sansFont}`
    ctx.fillStyle = p.ink
    ctx.fillText(item.source_channel, left + 48, y + 2, contentW - 52)

    ctx.font = `400 12.5px ${sansFont}`
    ctx.fillStyle = p.faint
    const metaStr = item.edited
      ? `${item.created_display} · 已同步修订`
      : item.created_display
    ctx.fillText(metaStr, left + 48, y + 24, contentW - 52)

    y += 54

    // Subtle hairline separator
    ctx.fillStyle = p.border
    ctx.fillRect(left, y, contentW, 1)
    y += 22

    // Body prose
    ctx.font = `400 15.5px ${sansFont}`
    ctx.fillStyle = p.ink
    for (const line of postLines) {
      if (line === '') {
        y += 12
      } else {
        ctx.fillText(line, left, y)
        y += 26
      }
    }

    // Footer Colophon pinned near bottom
    const footerY = cardY + cardH - innerPadY - 40
    ctx.fillStyle = p.border
    ctx.fillRect(left, footerY - 16, contentW, 1)

    ctx.font = `600 14px ${serifFont}`
    ctx.fillStyle = p.ink
    ctx.fillText(siteTitle, left, footerY)

    ctx.font = `400 12px ${sansFont}`
    ctx.fillStyle = p.faint
    ctx.fillText(`实时频道信息流 · ${hostLabel}`, left, footerY + 21)

    // Right accent badge
    const badgeText = '扫码或访问直达'
    ctx.font = `500 11.5px ${sansFont}`
    const tw = ctx.measureText(badgeText).width
    drawRoundedRect(ctx, left + contentW - tw - 20, footerY + 6, tw + 20, 26, 13)
    ctx.fillStyle = p.subtleBg
    ctx.fill()
    ctx.fillStyle = p.accent
    ctx.fillText(badgeText, left + contentW - tw - 10, footerY + 13)
  } else {
    const b = target.briefing

    // Double-rule broadsheet masthead
    ctx.fillStyle = p.ruleStrong
    ctx.fillRect(left, y, contentW, 2)
    y += 12

    ctx.font = `600 13px ${serifFont}`
    ctx.fillStyle = p.ink
    ctx.fillText(`${siteTitle} · 每日情报简报`, left, y)

    const dateLabel = formatEditorialDateCn(b.briefing_date)
    ctx.font = `400 12px ${sansFont}`
    ctx.fillStyle = p.muted
    const dw = ctx.measureText(dateLabel).width
    ctx.fillText(dateLabel, left + contentW - dw, y + 1)

    y += 26
    ctx.fillStyle = p.border
    ctx.fillRect(left, y, contentW, 1)
    y += 22

    // Headline
    ctx.font = `600 24px ${serifFont}`
    ctx.fillStyle = p.ink
    for (const line of briefingTitleLines) {
      ctx.fillText(line, left, y)
      y += 33
    }

    // Lead
    if (briefingLeadLines.length > 0) {
      y += 10
      ctx.font = `400 14.5px ${sansFont}`
      ctx.fillStyle = p.muted
      for (const line of briefingLeadLines) {
        ctx.fillText(line, left, y)
        y += 23
      }
    }

    // Core Highlights
    if (briefingHighlights.length > 0) {
      y += 18
      ctx.fillStyle = p.border
      ctx.fillRect(left, y, contentW, 1)
      y += 16

      briefingHighlights.forEach((h, idx) => {
        ctx.font = `600 15px ${serifFont}`
        ctx.fillStyle = p.accent
        ctx.fillText(`${idx + 1}.`, left, y)

        ctx.font = `400 13.5px ${sansFont}`
        ctx.fillStyle = p.ink
        h.summaryLines.forEach((sl) => {
          ctx.fillText(sl, left + 26, y)
          y += 21
        })
        y += 10
      })
    }

    // Footer Colophon
    const footerY = cardY + cardH - innerPadY - 40
    ctx.fillStyle = p.border
    ctx.fillRect(left, footerY - 16, contentW, 1)

    drawCanvasLogo(ctx, left, footerY + 2, 34, p)
    ctx.font = `600 13.5px ${sansFont}`
    ctx.fillStyle = p.ink
    ctx.fillText(siteTitle, left + 44, footerY + 2)

    ctx.font = `400 12px ${sansFont}`
    ctx.fillStyle = p.faint
    ctx.fillText(
      `涵盖 ${b.source_count} 个频道 · ${b.message_count} 条动态`,
      left + 44,
      footerY + 21,
    )

    ctx.font = `500 12px ${sansFont}`
    ctx.fillStyle = p.accent
    const hw = ctx.measureText(hostLabel).width
    ctx.fillText(hostLabel, left + contentW - hw, footerY + 12)
  }

  return canvas
}

export const ShareSheetModal: React.FC<ShareSheetModalProps> = ({
  target,
  siteTitle,
  initialTheme,
  onClose,
  notify,
}) => {
  const [cardTheme, setCardTheme] = useState<GalleryTheme>(initialTheme)
  const [copiedLink, setCopiedLink] = useState(false)
  const [copiedText, setCopiedText] = useState(false)
  const [copiedImg, setCopiedImg] = useState(false)
  const [busyExport, setBusyExport] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://news.eggbest.net'
  const hostLabel = typeof window !== 'undefined' ? window.location.host : 'news.eggbest.net'

  const shareUrl = useMemo(() => {
    if (target.kind === 'post') {
      return `${origin}/?post=${encodeURIComponent(target.item.id)}`
    }
    return `${origin}/briefing?date=${encodeURIComponent(target.briefing.briefing_date)}`
  }, [origin, target])

  const shareHeadline = useMemo(() => {
    if (target.kind === 'post') {
      const clean =
        stripTelegramMarkdown(target.item.content, { dropLinkFooter: true }) ||
        stripTelegramMarkdown(target.item.content)
      const firstLine = clean.split(/\r?\n/).find((l) => l.trim())?.trim() || ''
      const snippet = firstLine.length > 72 ? `${firstLine.slice(0, 70)}…` : firstLine
      return `【${target.item.source_channel}】${snippet}`
    }
    return `【${siteTitle} 每日简报 · ${target.briefing.briefing_date}】${target.briefing.title}`
  }, [siteTitle, target])

  const formattedCopyText = useMemo(() => {
    if (target.kind === 'post') {
      const clean =
        stripTelegramMarkdown(target.item.content, { dropLinkFooter: true }) ||
        stripTelegramMarkdown(target.item.content)
      return [
        `【${target.item.source_channel}】(${target.item.created_display})`,
        clean,
        '',
        `查看全文：${shareUrl}`,
      ].join('\n')
    }
    const b = target.briefing
    const hl = (b.highlights || [])
      .slice(0, 5)
      .map((h, i) => `${i + 1}. ${h.topic}${h.summary ? `：${h.summary}` : ''}`)
      .join('\n')
    return [
      `# ${b.title} (${b.briefing_date})`,
      b.lead ? `\n${b.lead}` : '',
      hl ? `\n核心要闻：\n${hl}` : '',
      `\n阅读完整简报：${shareUrl}`,
    ]
      .filter(Boolean)
      .join('\n')
  }, [shareUrl, target])

  const copyDirectLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopiedLink(true)
      notify('已复制分享直达链接')
      window.setTimeout(() => setCopiedLink(false), 1800)
    } catch {
      notify('复制失败，请手动选中链接复制', 'error')
    }
  }

  const copyFormatted = async () => {
    try {
      await navigator.clipboard.writeText(formattedCopyText)
      setCopiedText(true)
      notify('已复制带来源的分享文案')
      window.setTimeout(() => setCopiedText(false), 1800)
    } catch {
      notify('复制失败，请检查剪贴板权限', 'error')
    }
  }

  const generateCanvasBlob = async (): Promise<Blob> => {
    const canvas = renderShareCardCanvas(target, cardTheme, siteTitle, hostLabel)
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob)
        else reject(new Error('无法导出图片'))
      }, 'image/png')
    })
  }

  const handleDownloadCard = async () => {
    setBusyExport(true)
    try {
      const blob = await generateCanvasBlob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      const slug =
        target.kind === 'post'
          ? `post-${target.item.id}`
          : `briefing-${target.briefing.briefing_date}`
      a.href = url
      a.download = `signal-${slug}.png`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      notify('高清分享卡片 PNG 已开始下载')
    } catch (err) {
      notify(err instanceof Error ? err.message : '导出分享卡片失败', 'error')
    } finally {
      setBusyExport(false)
    }
  }

  const handleCopyCardImage = async () => {
    setBusyExport(true)
    try {
      if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
        throw new Error('当前浏览器不支持直接复制图片，请点击「下载 PNG」保存')
      }
      const blob = await generateCanvasBlob()
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      setCopiedImg(true)
      notify('分享卡片图片已复制到剪贴板')
      window.setTimeout(() => setCopiedImg(false), 1800)
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : '剪贴板复制图片受限，请改用「下载 PNG」',
        'error',
      )
    } finally {
      setBusyExport(false)
    }
  }

  const handleNativeShare = async () => {
    if (typeof navigator.share !== 'function') return
    try {
      const postPlain =
        target.kind === 'post'
          ? (
              stripTelegramMarkdown(target.item.content, { dropLinkFooter: true }) ||
              stripTelegramMarkdown(target.item.content)
            ).slice(0, 220)
          : target.briefing.lead || shareHeadline
      await navigator.share({
        title: shareHeadline,
        text: postPlain,
        url: shareUrl,
      })
    } catch {
      // User cancelled native share sheet
    }
  }

  const telegramShareHref = `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(shareHeadline)}`
  const xShareHref = `https://x.com/intent/tweet?text=${encodeURIComponent(shareHeadline)}&url=${encodeURIComponent(shareUrl)}`
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  const previewPalette = CARD_PALETTES[cardTheme]

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="分享内容与生成卡片"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[820px] max-h-[90vh] overflow-y-auto rounded-[24px] shadow-2xl"
        style={{
          backgroundColor: 'var(--g-paper)',
          border: '1px solid var(--g-rule)',
          color: 'var(--g-ink)',
        }}
      >
        {/* Top Modal Header */}
        <div
          className="px-6 py-4 flex items-center justify-between gap-3 sticky top-0 z-10 backdrop-blur-md"
          style={{
            backgroundColor: 'var(--g-paper)',
            borderBottom: '1px solid var(--g-rule)',
          }}
        >
          <div className="flex items-center gap-2.5">
            <Share2 className="w-4 h-4" style={{ color: 'var(--g-accent)' }} />
            <h2 className="font-editorial text-[18px] font-semibold tracking-[-0.01em]">
              {target.kind === 'post' ? '分享动态卡片' : '分享每日情报简报'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full gallery-transition"
            style={{ backgroundColor: 'var(--g-subtle)', color: 'var(--g-muted)' }}
            aria-label="关闭分享窗口"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body Grid: Left Card Preview + Right Share Controls */}
        <div className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-[minmax(0,1.12fr)_minmax(0,0.88fr)] gap-6 items-start">
          {/* Left: Live Editorial Card Preview + Paper Tone Switcher */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-medium" style={{ color: 'var(--g-muted)' }}>
                高清分享卡片预览
              </span>
              <div
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full"
                style={{ backgroundColor: 'var(--g-subtle)' }}
                role="group"
                aria-label="切换分享卡片纸张色调"
              >
                {THEME_OPTIONS.map((opt) => {
                  const active = cardTheme === opt.id
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setCardTheme(opt.id)}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11.5px] font-medium gallery-transition"
                      style={{
                        backgroundColor: active ? 'var(--g-paper)' : 'transparent',
                        color: active ? 'var(--g-ink)' : 'var(--g-muted)',
                      }}
                    >
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{
                          backgroundColor: opt.dot,
                          boxShadow: `inset 0 0 0 1px ${opt.ring}`,
                        }}
                      />
                      <span>{opt.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Live DOM Mirror of the Canvas Share Card */}
            <div
              className="rounded-2xl p-4 sm:p-5 gallery-transition"
              style={{ backgroundColor: previewPalette.outerBg }}
            >
              <div
                className="rounded-[18px] p-5 sm:p-6 space-y-4 shadow-sm"
                style={{
                  backgroundColor: previewPalette.paperBg,
                  border: `1px solid ${previewPalette.border}`,
                  color: previewPalette.ink,
                }}
              >
                {target.kind === 'post' ? (
                  <>
                    <div className="flex items-center gap-3">
                      <BrandLogo size={34} variant={cardTheme} />
                      <div className="min-w-0">
                        <div className="text-[14.5px] font-semibold truncate">
                          {target.item.source_channel}
                        </div>
                        <div
                          className="text-[12px] tabular-nums"
                          style={{ color: previewPalette.faint }}
                        >
                          {target.item.created_display}
                          {target.item.edited ? ' · 已同步修订' : ''}
                        </div>
                      </div>
                    </div>

                    <div
                      className="pt-3.5 text-[14px] leading-[1.74] break-words line-clamp-[10]"
                      style={{
                        borderTop: `1px solid ${previewPalette.border}`,
                        color: previewPalette.ink,
                      }}
                    >
                      {renderTelegramMarkdown(
                        target.item.content
                          .split(/\r?\n/)
                          .filter((line) => {
                            const stripped = line
                              .replace(/\[[^\]]+\]\(https?:\/\/[^\s)]+\)/g, '')
                              .replace(/[|｜·•/\-\s]/g, '')
                            return !line.trim() || stripped.length > 0
                          })
                          .join('\n')
                          .trim() || target.item.content,
                      )}
                    </div>

                    <div
                      className="pt-3.5 flex items-center justify-between gap-2"
                      style={{ borderTop: `1px solid ${previewPalette.border}` }}
                    >
                      <div className="min-w-0">
                        <div className="font-editorial text-[13.5px] font-semibold">{siteTitle}</div>
                        <div
                          className="text-[11px] truncate"
                          style={{ color: previewPalette.faint }}
                        >
                          实时频道信息流 · {hostLabel}
                        </div>
                      </div>
                      <span
                        className="px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0"
                        style={{
                          backgroundColor: previewPalette.subtleBg,
                          color: previewPalette.accent,
                        }}
                      >
                        PNG 2x 导出
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div
                      className="pt-2.5 pb-2.5 flex items-center justify-between gap-2 text-[11.5px]"
                      style={{
                        borderTop: `2px solid ${previewPalette.ruleStrong}`,
                        borderBottom: `1px solid ${previewPalette.border}`,
                      }}
                    >
                      <span className="font-editorial font-semibold">
                        {siteTitle} · 每日情报简报
                      </span>
                      <span
                        className="tabular-nums"
                        style={{ color: previewPalette.muted }}
                      >
                        {target.briefing.briefing_date}
                      </span>
                    </div>

                    <div className="space-y-2">
                      <h3 className="font-editorial text-[20px] leading-[1.28] font-semibold">
                        {target.briefing.title}
                      </h3>
                      {target.briefing.lead && (
                        <p
                          className="text-[13px] leading-[1.65] line-clamp-3"
                          style={{ color: previewPalette.muted }}
                        >
                          {target.briefing.lead}
                        </p>
                      )}
                    </div>

                    {target.briefing.highlights && target.briefing.highlights.length > 0 && (
                      <ol
                        className="pt-3 space-y-2 text-[12.5px] leading-[1.6]"
                        style={{ borderTop: `1px solid ${previewPalette.border}` }}
                      >
                        {target.briefing.highlights.slice(0, 4).map((h, i) => (
                          <li key={i} className="flex gap-2">
                            <span
                              className="font-editorial font-semibold tabular-nums shrink-0"
                              style={{ color: previewPalette.accent }}
                            >
                              {i + 1}.
                            </span>
                            <span className="line-clamp-2">
                              <strong className="font-semibold">{h.topic}</strong>
                              {h.topic && h.summary ? '：' : ''}
                              {h.summary}
                            </span>
                          </li>
                        ))}
                      </ol>
                    )}

                    <div
                      className="pt-3 flex items-center justify-between gap-2"
                      style={{ borderTop: `1px solid ${previewPalette.border}` }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <BrandLogo size={28} variant={cardTheme} />
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-semibold truncate">{siteTitle}</div>
                          <div
                            className="text-[11px] tabular-nums truncate"
                            style={{ color: previewPalette.faint }}
                          >
                            {target.briefing.source_count} 个频道 · {target.briefing.message_count}{' '}
                            条动态
                          </div>
                        </div>
                      </div>
                      <span
                        className="text-[11px] font-medium shrink-0"
                        style={{ color: previewPalette.accent }}
                      >
                        {hostLabel}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Right: Export & Distribution Actions */}
          <div className="space-y-5">
            {/* Primary Image Card Export */}
            <div className="space-y-2.5">
              <div className="text-[12.5px] font-medium" style={{ color: 'var(--g-muted)' }}>
                导出分享卡片
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={busyExport}
                  onClick={handleDownloadCard}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl text-[13.5px] font-medium gallery-transition disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--g-ink)',
                    color: 'var(--g-paper)',
                  }}
                >
                  <Download className="w-4 h-4" />
                  <span>下载 PNG</span>
                </button>
                <button
                  type="button"
                  disabled={busyExport}
                  onClick={handleCopyCardImage}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl text-[13.5px] font-medium gallery-transition disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--g-subtle)',
                    color: 'var(--g-ink)',
                    border: '1px solid var(--g-rule)',
                  }}
                >
                  {copiedImg ? (
                    <Check className="w-4 h-4" style={{ color: 'var(--g-accent)' }} />
                  ) : (
                    <ImageIcon className="w-4 h-4" />
                  )}
                  <span>{copiedImg ? '已复制图片' : '复制图片'}</span>
                </button>
              </div>
            </div>

            {/* Canonical Deep Link Box */}
            <div className="space-y-2">
              <div className="text-[12.5px] font-medium" style={{ color: 'var(--g-muted)' }}>
                直达链接（支持 Telegram / X 富媒体预览）
              </div>
              <div
                className="flex items-center gap-2 p-1.5 pl-3 rounded-xl"
                style={{
                  backgroundColor: 'var(--g-subtle)',
                  border: '1px solid var(--g-rule)',
                }}
              >
                <Link2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--g-faint)' }} />
                <input
                  type="text"
                  readOnly
                  value={shareUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label="分享直达链接"
                  className="flex-1 min-w-0 bg-transparent text-[12.5px] tabular-nums focus:outline-none"
                  style={{ color: 'var(--g-ink)' }}
                />
                <button
                  type="button"
                  onClick={copyDirectLink}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[12.5px] font-medium shrink-0 gallery-transition"
                  style={{
                    backgroundColor: 'var(--g-paper)',
                    color: copiedLink ? 'var(--g-accent)' : 'var(--g-ink)',
                    border: '1px solid var(--g-rule)',
                  }}
                >
                  {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedLink ? '已复制' : '复制'}</span>
                </button>
              </div>
            </div>

            {/* Quick Distribution Platforms */}
            <div className="space-y-2.5">
              <div className="text-[12.5px] font-medium" style={{ color: 'var(--g-muted)' }}>
                一键分发
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <a
                  href={telegramShareHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-[13px] font-medium gallery-transition hover:opacity-85"
                  style={{
                    backgroundColor: 'var(--g-subtle)',
                    color: 'var(--g-ink)',
                    border: '1px solid var(--g-rule)',
                  }}
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>转发到 Telegram</span>
                </a>
                <a
                  href={xShareHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-[13px] font-medium gallery-transition hover:opacity-85"
                  style={{
                    backgroundColor: 'var(--g-subtle)',
                    color: 'var(--g-ink)',
                    border: '1px solid var(--g-rule)',
                  }}
                >
                  <span className="font-bold text-[13px] leading-none">𝕏</span>
                  <span>分享到 X</span>
                </a>
                <button
                  type="button"
                  onClick={copyFormatted}
                  className={`inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-[13px] font-medium gallery-transition hover:opacity-85 ${
                    canNativeShare ? '' : 'col-span-2'
                  }`}
                  style={{
                    backgroundColor: 'var(--g-subtle)',
                    color: 'var(--g-ink)',
                    border: '1px solid var(--g-rule)',
                  }}
                >
                  {copiedText ? (
                    <Check className="w-3.5 h-3.5" style={{ color: 'var(--g-accent)' }} />
                  ) : (
                    <FileText className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedText ? '已复制分享文案' : '复制格式化文案'}</span>
                </button>
                {canNativeShare && (
                  <button
                    type="button"
                    onClick={handleNativeShare}
                    className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-[13px] font-medium gallery-transition hover:opacity-85"
                    style={{
                      backgroundColor: 'var(--g-subtle)',
                      color: 'var(--g-ink)',
                      border: '1px solid var(--g-rule)',
                    }}
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>系统分享</span>
                  </button>
                )}
              </div>
            </div>

            <p className="text-[12px] leading-relaxed" style={{ color: 'var(--g-faint)' }}>
              分享直达链接会自动定位到该条动态或当期简报，并附带动态 OpenGraph 标题与摘要卡片。
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

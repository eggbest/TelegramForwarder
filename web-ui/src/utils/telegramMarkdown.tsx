import React from 'react'

export interface ExtractedCitation {
  url: string
  host: string
  path: string
  label?: string
}

const BOILERPLATE_LINK_HOSTS = new Set(['t.me', 'telegram.me'])
const BOILERPLATE_LINK_LABELS = new Set([
  '频道大全',
  '頻道大全',
  '订阅频道',
  '訂閱頻道',
  '关注频道',
  '關注頻道',
])

export function safeDecodeUri(input: string): string {
  try {
    return decodeURIComponent(input)
  } catch {
    return input
  }
}

export function formatReadableUrl(rawUrl: string): { host: string; path: string; compact: string } {
  try {
    const parsed = new URL(rawUrl)
    const host = parsed.hostname.replace(/^www\./i, '')
    const decodedPath = safeDecodeUri(parsed.pathname).replace(/\/$/, '')
    const path =
      decodedPath && decodedPath !== '/'
        ? decodedPath.length > 40
          ? `${decodedPath.slice(0, 38)}…`
          : decodedPath
        : ''
    const compactPath =
      decodedPath && decodedPath !== '/'
        ? decodedPath.length > 24
          ? `${decodedPath.slice(0, 22)}…`
          : decodedPath
        : ''
    return {
      host,
      path,
      compact: compactPath ? `${host}${compactPath}` : host,
    }
  } catch {
    const clean = safeDecodeUri(rawUrl)
    return {
      host: clean.slice(0, 36),
      path: '',
      compact: clean.length > 44 ? `${clean.slice(0, 40)}…` : clean,
    }
  }
}

function cleanUrlTrailingPunct(url: string): { url: string; trailing: string } {
  let clean = url
  let trailing = ''
  while (clean.length > 0 && /[.,!?;:，。！？；：）】》」』'"]$/.test(clean)) {
    const ch = clean[clean.length - 1]
    if (ch === ')' && (clean.match(/\(/g)?.length || 0) >= (clean.match(/\)/g)?.length || 0)) {
      break
    }
    trailing = ch + trailing
    clean = clean.slice(0, -1)
  }
  return { url: clean, trailing }
}

const TELEGRAPH_HOSTS = new Set(['telegra.ph', 'www.telegra.ph', 'graph.org', 'www.graph.org'])

/**
 * Extract the first Telegraph / Graph.org article URL from Telegram Markdown or raw text.
 */
export function extractTelegraphUrl(text: string): string | null {
  const candidates: string[] = []
  const mdRe = /\[[^\]]+\]\((https?:\/\/[^\s)]+)\)/g
  let m: RegExpExecArray | null
  while ((m = mdRe.exec(text || '')) !== null) {
    candidates.push(m[1])
  }
  const rawRe = /https?:\/\/[^\s<>()[\]"']+/g
  while ((m = rawRe.exec(text || '')) !== null) {
    candidates.push(cleanUrlTrailingPunct(m[0]).url)
  }

  for (const raw of candidates) {
    try {
      const parsed = new URL(raw)
      const host = parsed.hostname.toLowerCase()
      const cleanPath = parsed.pathname.replace(/^\/+|\/+$/g, '')
      if (TELEGRAPH_HOSTS.has(host) && cleanPath && !cleanPath.startsWith('file/')) {
        return raw
      }
    } catch {
      // ignore invalid URL
    }
  }
  return null
}

/**
 * Extract the best primary link citation from Telegram Markdown or raw URLs.
 * Prefers real article links over channel directory links (like t.me/rssmenu),
 * and decodes percent-encoded UTF-8 paths cleanly.
 */
export function extractPrimaryCitation(text: string): ExtractedCitation | null {
  const candidates: Array<ExtractedCitation & { priority: number }> = []
  const mdLinkRe = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g
  let match: RegExpExecArray | null

  while ((match = mdLinkRe.exec(text || '')) !== null) {
    const label = match[1].replace(/\*\*|__|~~|`/g, '').trim()
    const rawUrl = match[2]
    const formatted = formatReadableUrl(rawUrl)
    const hostLower = formatted.host.toLowerCase()
    const isBoilerplate =
      BOILERPLATE_LINK_LABELS.has(label) ||
      (BOILERPLATE_LINK_HOSTS.has(hostLower) && rawUrl.toLowerCase().includes('rssmenu'))

    let priority = 2
    if (isBoilerplate) priority = 0
    else if (label.includes('原文') || (!hostLower.includes('telegra.ph') && !BOILERPLATE_LINK_HOSTS.has(hostLower))) {
      priority = 4
    } else if (hostLower.includes('telegra.ph')) {
      priority = 3
    }

    candidates.push({
      url: rawUrl,
      host: formatted.host,
      path: formatted.path,
      label: label || undefined,
      priority,
    })
  }

  if (candidates.length === 0) {
    const rawRe = /https?:\/\/[^\s<>()[\]"']+/g
    while ((match = rawRe.exec(text || '')) !== null) {
      const { url } = cleanUrlTrailingPunct(match[0])
      const formatted = formatReadableUrl(url)
      const hostLower = formatted.host.toLowerCase()
      const priority = BOILERPLATE_LINK_HOSTS.has(hostLower) ? 1 : 3
      candidates.push({
        url,
        host: formatted.host,
        path: formatted.path,
        priority,
      })
    }
  }

  const usable = candidates.filter((c) => c.priority > 0)
  const pool = usable.length > 0 ? usable : candidates
  if (pool.length === 0) return null

  pool.sort((a, b) => b.priority - a.priority)
  const best = pool[0]
  return {
    url: best.url,
    host: best.host,
    path: best.path,
    label: best.label,
  }
}

/**
 * Strip Telegram Markdown formatting into clean plain text (for Canvas PNG cards,
 * search snippets, and character-length calculations).
 */
export function stripTelegramMarkdown(text: string, options?: { dropLinkFooter?: boolean }): string {
  let out = (text || '').replace(/\r\n/g, '\n')

  if (options?.dropLinkFooter) {
    // Drop pure link-bar lines like: [Telegraph](...) | [原文链接](...) | [频道大全](...)
    out = out
      .split('\n')
      .filter((line) => {
        const trimmed = line.trim()
        if (!trimmed) return true
        const withoutMdLinks = trimmed
          .replace(/\[[^\]]+\]\(https?:\/\/[^\s)]+\)/g, '')
          .replace(/[|｜·•/\-\s]/g, '')
        return withoutMdLinks.length > 0
      })
      .join('\n')
  }

  // Convert [label](url) -> label
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
  // Unwrap code fences
  out = out.replace(/```[a-zA-Z0-9_-]*\n?([\s\S]*?)```/g, '$1')
  // Unwrap inline formatting tokens
  out = out.replace(/`([^`\n]+)`/g, '$1')
  out = out.replace(/\*\*([\s\S]+?)\*\*/g, '$1')
  out = out.replace(/__([\s\S]+?)__/g, '$1')
  out = out.replace(/~~([\s\S]+?)~~/g, '$1')
  out = out.replace(/\|\|([\s\S]+?)\|\|/g, '$1')
  // Clean blockquote prefixes
  out = out.replace(/^>\s?/gm, '')
  // Decode raw URLs slightly for readability or leave intact
  return out.replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * Truncate Telegram Markdown safely without cutting inside [label](url) or **bold** spans.
 */
export function truncateTelegramMarkdown(text: string, maxVisibleChars = 340): {
  content: string
  truncated: boolean
} {
  const plain = stripTelegramMarkdown(text)
  if (plain.length <= maxVisibleChars) {
    return { content: text, truncated: false }
  }

  const lines = (text || '').replace(/\r\n/g, '\n').split('\n')
  const kept: string[] = []
  let visibleCount = 0

  for (const line of lines) {
    const linePlainLen = stripTelegramMarkdown(line).length
    if (visibleCount + linePlainLen > maxVisibleChars && kept.length > 0) {
      break
    }
    if (visibleCount + linePlainLen > maxVisibleChars) {
      // Single very long line: fall back to clean plain-text slice to avoid broken markdown tokens
      kept.push(`${stripTelegramMarkdown(line).slice(0, maxVisibleChars)}…`)
      return { content: kept.join('\n'), truncated: true }
    }
    kept.push(line)
    visibleCount += linePlainLen + 1
  }

  return {
    content: `${kept.join('\n').trimEnd()}…`,
    truncated: true,
  }
}

function renderInlineTokens(text: string, keyPrefix: string, depth = 0): React.ReactNode[] {
  if (!text) return []
  if (depth > 4) return [text]

  // Order matters: inline code -> markdown link -> bold -> italic -> strike -> bare URL
  const tokenRe =
    /(`[^`\n]+`)|(\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\))|(\*\*([^*\n]+(?:\*(?!\*)[^*\n]*)*)\*\*)|(__([^_\n]+(?:_(?!_)[^_\n]*)*)__)|(~~([^~\n]+)~~)|(https?:\/\/[^\s<>()[\]"']+)/g

  const nodes: React.ReactNode[] = []
  let lastIdx = 0
  let match: RegExpExecArray | null
  let tokenIdx = 0

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(
        <React.Fragment key={`${keyPrefix}-t-${tokenIdx++}`}>
          {text.slice(lastIdx, match.index)}
        </React.Fragment>,
      )
    }

    const k = `${keyPrefix}-m-${tokenIdx++}`

    if (match[1]) {
      // `inline code`
      const code = match[1].slice(1, -1)
      nodes.push(
        <code
          key={k}
          className="px-1.5 py-0.5 rounded-md text-[0.9em] font-mono"
          style={{ backgroundColor: 'var(--g-subtle)', color: 'var(--g-ink)' }}
        >
          {code}
        </code>,
      )
    } else if (match[2]) {
      // [label](url)
      const label = match[3]
      const href = match[4]
      nodes.push(
        <a
          key={k}
          href={href}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="font-medium underline decoration-1 underline-offset-[3px] hover:opacity-75 gallery-transition"
          style={{ color: 'var(--g-accent)' }}
        >
          {renderInlineTokens(label, `${k}-l`, depth + 1)}
        </a>,
      )
    } else if (match[5]) {
      // **bold**
      nodes.push(
        <strong key={k} className="font-semibold" style={{ color: 'var(--g-ink)' }}>
          {renderInlineTokens(match[6], `${k}-b`, depth + 1)}
        </strong>,
      )
    } else if (match[7]) {
      // __italic__
      nodes.push(
        <em key={k} className="italic">
          {renderInlineTokens(match[8], `${k}-i`, depth + 1)}
        </em>,
      )
    } else if (match[9]) {
      // ~~strike~~
      nodes.push(
        <del key={k} className="line-through opacity-75">
          {renderInlineTokens(match[10], `${k}-s`, depth + 1)}
        </del>,
      )
    } else if (match[11]) {
      // Bare URL
      const { url, trailing } = cleanUrlTrailingPunct(match[11])
      const formatted = formatReadableUrl(url)
      nodes.push(
        <React.Fragment key={k}>
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="underline decoration-1 underline-offset-[3px] hover:opacity-75 break-all gallery-transition"
            style={{ color: 'var(--g-accent)' }}
          >
            {formatted.compact}
          </a>
          {trailing}
        </React.Fragment>,
      )
    }

    lastIdx = match.index + match[0].length
  }

  if (lastIdx < text.length) {
    nodes.push(
      <React.Fragment key={`${keyPrefix}-e-${tokenIdx}`}>
        {text.slice(lastIdx)}
      </React.Fragment>,
    )
  }

  return nodes
}

/**
 * Normalize Telethon Markdown quirks where bold/italic/strikethrough spans include
 * trailing/leading newlines (e.g. `**Heading\n**` or multi-line `**Line 1\nLine 2**`).
 */
export function normalizeTelegramMarkdown(text: string): string {
  let out = (text || '').replace(/\r\n/g, '\n')

  const wrapMultilineMarker = (input: string, marker: string, re: RegExp): string =>
    input.replace(re, (_full, inner: string) => {
      if (!inner || !inner.trim()) return ''
      const leadingWs = inner.match(/^[\t \n]+/)?.[0] || ''
      const trailingWs = inner.match(/[\t \n]+$/)?.[0] || ''
      const core = inner.slice(leadingWs.length, inner.length - trailingWs.length)
      if (!core) return leadingWs + trailingWs
      const wrappedLines = core
        .split('\n')
        .map((line) => {
          const t = line.trim()
          if (!t) return line
          const lPad = line.match(/^[ \t]*/)?.[0] || ''
          const rPad = line.match(/[ \t]*$/)?.[0] || ''
          return `${lPad}${marker}${t}${marker}${rPad}`
        })
        .join('\n')
      return `${leadingWs}${wrappedLines}${trailingWs}`
    })

  // Apply outside fenced code blocks only
  const parts = out.split(/(```[\s\S]*?```)/g)
  out = parts
    .map((part) => {
      if (part.startsWith('```') && part.endsWith('```') && part.length >= 6) return part
      let s = part
      s = wrapMultilineMarker(s, '**', /\*\*([\s\S]+?)\*\*/g)
      s = wrapMultilineMarker(s, '__', /(?<!\w)__([\s\S]+?)__(?!\w)/g)
      s = wrapMultilineMarker(s, '~~', /~~([\s\S]+?)~~/g)
      return s
    })
    .join('')

  return out
}

/**
 * Render Telegram-flavored Markdown cleanly for timeline entries and the reading drawer.
 * Handles **bold**, __italic__, ~~strike~~, `code`, fenced ```blocks```, > blockquotes,
 * [label](url) links, and raw URLs with decoded UTF-8 paths.
 */
export function renderTelegramMarkdown(text: string): React.ReactNode {
  const normalized = normalizeTelegramMarkdown(text)
  const segments = normalized.split(/(```[\s\S]*?```)/g)

  return segments.map((seg, segIdx) => {
    if (seg.startsWith('```') && seg.endsWith('```') && seg.length >= 6) {
      const inner = seg.slice(3, -3).replace(/^[a-zA-Z0-9_-]+\n/, '')
      return (
        <pre
          key={`code-${segIdx}`}
          className="my-2.5 p-3.5 rounded-xl overflow-x-auto text-[13px] leading-[1.6] font-mono"
          style={{
            backgroundColor: 'var(--g-subtle)',
            border: '1px solid var(--g-rule)',
            color: 'var(--g-ink)',
          }}
        >
          <code>{inner.trimEnd()}</code>
        </pre>
      )
    }

    const lines = seg.split('\n')
    const blocks: Array<{ kind: 'quote' | 'lines'; lines: string[] }> = []

    for (const line of lines) {
      const isQuote = /^>\s?/.test(line)
      const prev = blocks[blocks.length - 1]
      if (isQuote) {
        const clean = line.replace(/^>\s?/, '')
        if (prev && prev.kind === 'quote') prev.lines.push(clean)
        else blocks.push({ kind: 'quote', lines: [clean] })
      } else {
        if (prev && prev.kind === 'lines') prev.lines.push(line)
        else blocks.push({ kind: 'lines', lines: [line] })
      }
    }

    return blocks.map((blk, blkIdx) => {
      const key = `s${segIdx}-b${blkIdx}`
      if (blk.kind === 'quote') {
        return (
          <blockquote
            key={key}
            className="my-2 pl-3.5 py-0.5 italic"
            style={{
              borderLeft: '2px solid var(--g-accent)',
              color: 'var(--g-muted)',
            }}
          >
            {blk.lines.map((l, li) => (
              <React.Fragment key={li}>
                {li > 0 && <br />}
                {renderInlineTokens(l, `${key}-q${li}`)}
              </React.Fragment>
            ))}
          </blockquote>
        )
      }

      return (
        <React.Fragment key={key}>
          {blk.lines.map((l, li) => (
            <React.Fragment key={li}>
              {li > 0 && <br />}
              {renderInlineTokens(l, `${key}-l${li}`)}
            </React.Fragment>
          ))}
        </React.Fragment>
      )
    })
  })
}

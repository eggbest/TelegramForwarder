import asyncio
import html
import json
import logging
import re
import secrets
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlencode

import pytz
from sqlalchemy import func

from models.models import BriefingDeliveryLog, DailyBriefing, User, get_session
from utils.constants import DEFAULT_TIMEZONE
from version import WEB_SITE_URL
from web.mailer import is_email_delivery_configured, is_valid_email, load_email_settings, send_email

logger = logging.getLogger(__name__)

EDITION_META: Dict[str, Dict[str, str]] = {
    "morning": {
        "label": "早报",
        "full_label": "每日早报",
        "subtitle": "隔夜全球动态 · 晨间速读",
        "default_time": "07:00",
        "accent": "#b45309",
        "badge_bg": "#fef3c7",
        "badge_fg": "#92400e",
    },
    "evening": {
        "label": "晚报",
        "full_label": "每日晚报",
        "subtitle": "日间全览复盘 · 晚间情报",
        "default_time": "19:00",
        "accent": "#1d4ed8",
        "badge_bg": "#dbeafe",
        "badge_fg": "#1e40af",
    },
}

DEFAULT_MORNING_PROMPT = """你是一位极其克制、专业、注重信息密度的中文科技与国际情报主编（参考《澎湃早报》《财新晨报》与 Monocle 晨间简报风格）。
请严格基于下方「隔夜收录时段」的多频道原始消息，撰写本期《每日早报》。

【编辑纪律】
1. 100% 忠于原始素材：严禁编造素材中未出现的数字、人名、机构、时间或因果推断；信息不足处如实表述。
2. 跨频道合并去重：若同一事件在多个频道重复报道，必须合并为一条高信息密度要点，并在来源中合并列出（如：纽约时报 / BBC中文）。
3. 信息分级与去水：优先保留隔夜欧美重磅科技/AI进展、地缘政经与市场要闻、关键监管与产业信号，过滤纯情绪宣泄、广告推广与无实质信息短讯。
4. 语言克制凝练：不用感叹号、不用标题党、不空喊口号，直给事实、数据与核心影响。

【输出格式规范】
请严格仅输出一个合法 JSON 对象（不要输出 JSON 以外的解释文字）：
{
  "title": "早报|12-20字中文刊头标题（必须以“早报|”开头，提炼隔夜1-2条核心主线，克制凝练，禁用感叹号）",
  "lead": "1-2句总编导语（60-90字，概览本时段最重要的全局脉络）",
  "highlights": [
    {
      "tag": "分类短签(如: AI算力 / 科技产业 / 国际宏观 / 政策监管 / 深度观察)",
      "topic": "6-12字核心事件主题",
      "summary": "一句高密度核心事实与影响（35-65字，保留关键数据）",
      "channel": "主要来源频道名"
    }
  ],
  "content": "规范 Markdown 正文，严格按以下四个三级标题分节（若某板块本时段确无素材可省略该板块，不要硬凑）：\\n### 一、隔夜核心要闻\\n- **加粗事件关键词**：一至两句事实脉络与关键数据（来源：频道名）\\n\\n### 二、AI 与科技前沿\\n- **加粗关键词**：核心进展与行业含义（来源：频道名）\\n\\n### 三、全球宏观与政经\\n- **加粗关键词**：政策/市场/地缘动态（来源：频道名）\\n\\n### 四、今日前瞻与延伸阅读\\n- **加粗关键词**：值得深度阅读的报道或今日关注点（来源：频道名）"
}
highlights 精选 3 到 5 条最具代表性的隔夜要闻。"""

DEFAULT_EVENING_PROMPT = """你是一位极其克制、专业、注重信息密度与逻辑脉络的中文科技与资讯主编（参考《晚点》与精品晚间情报简报风格）。
请严格基于下方「日间收录时段」的多频道原始消息，撰写本期《每日晚报》。

【编辑纪律】
1. 100% 忠于原始素材：严禁编造素材中未出现的数字、人名、机构、时间或因果推断；保留关键主体、金额与时间节点。
2. 跨频道合并去重：同一事件被多个频道转载或跟进时，整合为一条完整表述，合并注明来源频道。
3. 脉络梳理与去噪：优先呈现日间科技与产业变动、政策与社会焦点、深度长文精华，剔除重复转发与无实质内容的碎讯。
4. 语言克制凝练：客观中立，不用感叹号与夸大修辞，做到 3 分钟读完当日全貌。

【输出格式规范】
请严格仅输出一个合法 JSON 对象（不要输出 JSON 以外的解释文字）：
{
  "title": "12-22字中文刊头标题（提炼全天1-2条核心主线，克制凝练，禁用感叹号）",
  "lead": "1-2句总编导语（60-90字，总结今日最值得记住的趋势与焦点）",
  "highlights": [
    {
      "tag": "分类短签(如: AI算力 / 科技产业 / 国际宏观 / 政策监管 / 深度阅读)",
      "topic": "6-12字核心事件主题",
      "summary": "一句高密度核心事实与影响（35-65字，保留关键数据）",
      "channel": "主要来源频道名"
    }
  ],
  "content": "规范 Markdown 正文，严格按以下四个三级标题分节（若某板块本时段确无素材可省略该板块，不要硬凑）：\\n### 一、今日焦点\\n- **加粗事件关键词**：一至两句事实脉络与关键数据（来源：频道名）\\n\\n### 二、科技与产业动态\\n- **加粗关键词**：产品、资本、供应链与 AI 进展（来源：频道名）\\n\\n### 三、国际、社会与政策\\n- **加粗关键词**：重要政策、公共事件与国际局势（来源：频道名）\\n\\n### 四、深度阅读与晚间观察\\n- **加粗关键词**：推荐深读的长文或当日延伸观察（来源：频道名）"
}
highlights 精选 3 到 5 条今日核心要闻。"""


def normalize_edition(raw: Optional[str], default: str = "evening") -> str:
    s = (raw or "").strip().lower()
    if s in ("morning", "am", "early", "早报"):
        return "morning"
    if s in ("evening", "pm", "night", "daily", "晚报"):
        return "evening"
    return default if default in ("morning", "evening") else "evening"


def format_briefing_title(raw_title: str, edition: str, date_str: str = "") -> str:
    """Normalize briefing title and ensure Morning edition always begins with `早报|` without duplication."""
    ed = normalize_edition(edition)
    meta = EDITION_META[ed]
    title = (raw_title or "").strip()
    if not title:
        title = f"{date_str} {meta['full_label']}".strip() if date_str else meta["full_label"]
    if ed == "morning":
        # Strip any pre-existing morning prefix variants (e.g. 早报| / 早报｜ / 早报：) before prepending exact `早报|`
        stripped = re.sub(r"^\s*早报\s*[|｜:：\-—·]\s*", "", title).strip()
        return f"早报|{stripped or title}"
    return title


def default_prompt_for_edition(edition: str) -> str:
    return DEFAULT_MORNING_PROMPT if normalize_edition(edition) == "morning" else DEFAULT_EVENING_PROMPT


def compute_briefing_window(
    date_str: str,
    edition: str,
    morning_time: str = "07:00",
    evening_time: str = "19:00",
    tz_name: str = DEFAULT_TIMEZONE,
) -> Dict[str, Any]:
    """
    Calculate the exact non-overlapping `[start_utc, end_utc)` window for a morning or evening briefing:
    - Morning (e.g. 07:00 on YYYY-MM-DD): previous day evening_time (19:00) -> current day morning_time (07:00)
    - Evening (e.g. 19:00 on YYYY-MM-DD): current day morning_time (07:00) -> current day evening_time (19:00)
    """
    ed = normalize_edition(edition)
    tz = pytz.timezone(tz_name)
    try:
        base_date = datetime.strptime(date_str[:10], "%Y-%m-%d")
    except Exception:
        base_date = datetime.now(tz).replace(tzinfo=None)
        date_str = base_date.strftime("%Y-%m-%d")

    m_hh, m_mm = (int(x) for x in morning_time.split(":"))
    e_hh, e_mm = (int(x) for x in evening_time.split(":"))

    if ed == "morning":
        prev_date = base_date - timedelta(days=1)
        start_local = tz.localize(prev_date.replace(hour=e_hh, minute=e_mm, second=0, microsecond=0))
        end_local = tz.localize(base_date.replace(hour=m_hh, minute=m_mm, second=0, microsecond=0))
        # Guard against unusual custom times where start >= end
        if start_local >= end_local:
            start_local = end_local - timedelta(hours=12)
    else:
        start_local = tz.localize(base_date.replace(hour=m_hh, minute=m_mm, second=0, microsecond=0))
        end_local = tz.localize(base_date.replace(hour=e_hh, minute=e_mm, second=0, microsecond=0))
        if start_local >= end_local:
            start_local = end_local - timedelta(hours=12)

    start_utc = start_local.astimezone(pytz.utc)
    end_utc = end_local.astimezone(pytz.utc)

    start_disp = start_local.strftime("%Y-%m-%d %H:%M")
    end_disp = end_local.strftime("%Y-%m-%d %H:%M")
    if start_local.date() == end_local.date():
        label = f"{start_local.strftime('%m月%d日 %H:%M')} — {end_local.strftime('%H:%M')}"
    else:
        label = f"{start_local.strftime('%m月%d日 %H:%M')} — {end_local.strftime('%m月%d日 %H:%M')}"

    return {
        "edition": ed,
        "date": date_str,
        "start_local": start_local,
        "end_local": end_local,
        "start_utc_str": start_utc.strftime("%Y-%m-%d %H:%M:%S"),
        "end_utc_str": end_utc.strftime("%Y-%m-%d %H:%M:%S"),
        "window_start": start_disp,
        "window_end": end_disp,
        "window_label": label,
    }


def format_window_label(window_start: Optional[str], window_end: Optional[str], edition: str, date_str: str) -> str:
    if window_start and window_end:
        try:
            s_dt = datetime.strptime(window_start[:16], "%Y-%m-%d %H:%M")
            e_dt = datetime.strptime(window_end[:16], "%Y-%m-%d %H:%M")
            if s_dt.date() == e_dt.date():
                return f"{s_dt.strftime('%m月%d日 %H:%M')} — {e_dt.strftime('%H:%M')}"
            return f"{s_dt.strftime('%m月%d日 %H:%M')} — {e_dt.strftime('%m月%d日 %H:%M')}"
        except Exception:
            return f"{window_start} — {window_end}"
    info = compute_briefing_window(date_str, edition)
    return info["window_label"]


def build_briefing_ai_prompt(
    edition: str,
    resolved_date: str,
    window_label: str,
    custom_prompt: str = "",
) -> str:
    ed = normalize_edition(edition)
    meta = EDITION_META[ed]
    base_prompt = (custom_prompt or "").strip() or default_prompt_for_edition(ed)
    header = (
        f"【本期刊期信息】\n"
        f"- 版别：{meta['full_label']}（{meta['subtitle']}）\n"
        f"- 日期：{resolved_date}\n"
        f"- 消息收录范围：{window_label}（{DEFAULT_TIMEZONE}）\n\n"
    )
    return header + base_prompt


def ensure_user_unsubscribe_token(session, user: User) -> str:
    tok = (getattr(user, "unsubscribe_token", None) or "").strip()
    if len(tok) >= 24:
        return tok
    tok = secrets.token_urlsafe(24)
    user.unsubscribe_token = tok
    session.commit()
    return tok


def _inline_md_to_email_html(text: str) -> str:
    """Convert safe escaped text with **bold** and [label](url) into clean inline email HTML."""
    raw = text or ""
    # Process markdown links and bold safely via placeholder tokens
    tokens: List[str] = []

    def _stash(html_fragment: str) -> str:
        idx = len(tokens)
        tokens.append(html_fragment)
        return f"\x00TOK{idx}\x00"

    def _repl_link(m: re.Match) -> str:
        lbl = html.escape(m.group(1).strip())
        href = html.escape(m.group(2).strip(), quote=True)
        return _stash(
            f'<a href="{href}" target="_blank" rel="noreferrer" '
            f'style="color:#1d4ed8;text-decoration:underline;">{lbl}</a>'
        )

    def _repl_bold(m: re.Match) -> str:
        inner = html.escape(m.group(1))
        return _stash(f'<strong style="color:#161614;font-weight:600;">{inner}</strong>')

    work = re.sub(r"\[([^\]]+)\]\((https?://[^\s)]+)\)", _repl_link, raw)
    work = re.sub(r"\*\*([^*]+)\*\*", _repl_bold, work)
    escaped = html.escape(work)
    for idx, frag in enumerate(tokens):
        escaped = escaped.replace(f"\x00TOK{idx}\x00", frag)
    return escaped


def _markdown_content_to_email_html(content: str) -> str:
    """Render structured briefing Markdown (### headings, bullet lists, paragraphs) into email-safe HTML."""
    lines = (content or "").replace("\r\n", "\n").split("\n")
    parts: List[str] = []
    list_buf: List[str] = []

    def flush_list() -> None:
        if not list_buf:
            return
        items_html = "".join(
            f'<li style="margin:0 0 10px;padding-left:2px;font-size:14.5px;line-height:1.78;color:#2b2a26;">'
            f"{_inline_md_to_email_html(item)}</li>"
            for item in list_buf
        )
        parts.append(f'<ul style="margin:0 0 18px;padding-left:20px;">{items_html}</ul>')
        list_buf.clear()

    for raw_line in lines:
        line = raw_line.strip()
        if not line:
            flush_list()
            continue
        if line.startswith("### ") or line.startswith("## "):
            flush_list()
            heading = line.lstrip("#").strip()
            parts.append(
                f'<h3 style="margin:22px 0 10px;padding-bottom:6px;border-bottom:1px solid #eceae4;'
                f'font-size:16px;font-weight:700;color:#161614;letter-spacing:-0.01em;">'
                f"{html.escape(heading)}</h3>"
            )
        elif line.startswith(("- ", "* ", "• ")):
            list_buf.append(line[2:].strip())
        else:
            flush_list()
            parts.append(
                f'<p style="margin:0 0 12px;font-size:14.5px;line-height:1.78;color:#2b2a26;">'
                f"{_inline_md_to_email_html(line)}</p>"
            )
    flush_list()
    return "\n".join(parts)


def _strip_md_plain(text: str) -> str:
    out = re.sub(r"\[([^\]]+)\]\((https?://[^\s)]+)\)", r"\1 (\2)", text or "")
    out = re.sub(r"\*\*([^*]+)\*\*", r"\1", out)
    return out


def render_briefing_email(
    briefing: Dict[str, Any],
    site_title: str,
    site_url: str,
    unsubscribe_token: str,
    from_email: str = "",
) -> Tuple[str, str, str, Dict[str, str]]:
    """
    Build an RFC 8058 compliant multipart email (HTML + plain text + List-Unsubscribe headers)
    for a Morning or Evening briefing.
    """
    edition = normalize_edition(briefing.get("edition"))
    meta = EDITION_META[edition]
    date_str = str(briefing.get("briefing_date") or "")
    title = format_briefing_title(str(briefing.get("title") or ""), edition, date_str)
    lead = str(briefing.get("lead") or "").strip()
    content = str(briefing.get("content") or "").strip()
    highlights = briefing.get("highlights") or []
    window_label = str(briefing.get("window_label") or format_window_label(
        briefing.get("window_start"), briefing.get("window_end"), edition, date_str
    ))
    source_count = int(briefing.get("source_count") or 0)
    message_count = int(briefing.get("message_count") or 0)

    base_url = (site_url or WEB_SITE_URL or "https://news.eggbest.net").rstrip("/")
    read_url = f"{base_url}/briefing?{urlencode({'date': date_str, 'edition': edition})}"
    unsub_all_url = f"{base_url}/api/v1/public/unsubscribe?{urlencode({'token': unsubscribe_token, 'scope': 'all'})}"
    unsub_edition_url = f"{base_url}/api/v1/public/unsubscribe?{urlencode({'token': unsubscribe_token, 'scope': edition})}"
    other_edition = "evening" if edition == "morning" else "morning"
    other_label = EDITION_META[other_edition]["label"]
    unsub_other_url = f"{base_url}/api/v1/public/unsubscribe?{urlencode({'token': unsubscribe_token, 'scope': other_edition})}"

    subject = (
        f"[{site_title}] {date_str} · {title}"
        if edition == "morning"
        else f"[{site_title} {meta['label']}] {date_str} · {title}"
    )

    # RFC 8058 One-Click Unsubscribe & Bulk Mailing Headers
    unsub_entries = [f"<{unsub_all_url}>"]
    if from_email and is_valid_email(from_email):
        unsub_entries.append(f"<mailto:{from_email}?subject=Unsubscribe>")
    headers = {
        "List-Unsubscribe": ", ".join(unsub_entries),
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        "Precedence": "bulk",
        "Auto-Submitted": "auto-generated",
    }

    # Plain-text version (essential for spam score & accessibility)
    plain_lines = [
        f"{site_title} · {meta['full_label']}（{date_str}）",
        f"收录时段：{window_label}（{DEFAULT_TIMEZONE}）｜ 涵盖 {source_count} 个频道 · {message_count} 条动态",
        "=" * 48,
        title,
        "",
    ]
    if lead:
        plain_lines.extend([lead, ""])
    if highlights:
        plain_lines.append("【核心要闻】")
        for idx, h in enumerate(highlights, 1):
            tag = f"[{h.get('tag')}] " if h.get("tag") else ""
            topic = str(h.get("topic") or "").strip()
            summary = str(h.get("summary") or "").strip()
            ch = f"（{h.get('channel')}）" if h.get("channel") else ""
            plain_lines.append(f"{idx}. {tag}{topic}{'：' if topic and summary else ''}{summary}{ch}")
        plain_lines.append("")
    plain_lines.append(_strip_md_plain(content))
    plain_lines.extend(
        [
            "",
            "-" * 48,
            f"在线阅读完整版：{read_url}",
            f"退订{meta['label']}：{unsub_edition_url}",
            f"退订全部早晚报邮件：{unsub_all_url}",
            f"您收到此邮件是因为您在 {site_title} 验证了邮箱并开启了{meta['full_label']}订阅。",
        ]
    )
    text_body = "\n".join(plain_lines)

    # HTML Highlights section
    highlights_html = ""
    if highlights:
        hl_rows = []
        for idx, h in enumerate(highlights, 1):
            tag_html = ""
            if h.get("tag"):
                tag_html = (
                    f'<span style="display:inline-block;padding:1px 7px;margin-right:6px;'
                    f'border-radius:999px;background:#ecebe6;color:#4a4842;font-size:11px;font-weight:600;">'
                    f"{html.escape(str(h.get('tag')))}</span>"
                )
            ch_html = ""
            if h.get("channel"):
                ch_html = (
                    f' <span style="color:#8d8a82;font-size:12px;">— {html.escape(str(h.get("channel")))}</span>'
                )
            topic_s = html.escape(str(h.get("topic") or "").strip())
            summary_s = html.escape(str(h.get("summary") or "").strip())
            sep = "：" if topic_s and summary_s else ""
            hl_rows.append(
                f'<tr>'
                f'<td valign="top" style="width:24px;padding:6px 6px 6px 0;font-size:15px;font-weight:700;color:{meta["accent"]};">{idx}.</td>'
                f'<td valign="top" style="padding:6px 0;font-size:14px;line-height:1.72;color:#2b2a26;">'
                f'{tag_html}<strong style="color:#161614;">{topic_s}</strong>{sep}{summary_s}{ch_html}'
                f"</td></tr>"
            )
        highlights_html = (
            '<div style="background:#f8f7f3;border:1px solid #e7e5dd;border-radius:14px;padding:18px 20px;margin:22px 0;">'
            '<div style="font-size:13px;font-weight:700;color:#161614;letter-spacing:0.04em;margin-bottom:8px;">核心要闻</div>'
            f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">{"".join(hl_rows)}</table>'
            "</div>"
        )

    body_html = _markdown_content_to_email_html(content)
    safe_site = html.escape(site_title)
    safe_title = html.escape(title)
    safe_lead = html.escape(lead)
    safe_date = html.escape(date_str)
    safe_window = html.escape(window_label)
    safe_read_url = html.escape(read_url, quote=True)
    safe_unsub_all = html.escape(unsub_all_url, quote=True)
    safe_unsub_ed = html.escape(unsub_edition_url, quote=True)
    safe_unsub_other = html.escape(unsub_other_url, quote=True)
    safe_base_url = html.escape(base_url, quote=True)

    html_body = f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>{safe_title}</title>
</head>
<body style="margin:0;padding:24px 12px;background:#f4f3ee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif;color:#161614;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:620px;background:#ffffff;border:1px solid #e5e3dc;border-radius:20px;overflow:hidden;">
          <!-- Masthead -->
          <tr>
            <td style="background:#161614;color:#f6f5f0;padding:22px 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="font-size:18px;font-weight:700;letter-spacing:-0.02em;color:#f6f5f0;">{safe_site}</td>
                  <td align="right">
                    <span style="display:inline-block;padding:3px 10px;border-radius:999px;background:{meta['badge_bg']};color:{meta['badge_fg']};font-size:12px;font-weight:700;">
                      {meta['full_label']} · {safe_date}
                    </span>
                  </td>
                </tr>
              </table>
              <div style="margin-top:8px;font-size:12px;color:#b4b0a6;">
                {html.escape(meta['subtitle'])} ｜ 收录时段：{safe_window}
              </div>
            </td>
          </tr>

          <!-- Editorial Body -->
          <tr>
            <td style="padding:28px 28px 24px;">
              <h1 style="margin:0 0 12px;font-size:24px;line-height:1.3;letter-spacing:-0.02em;color:#161614;font-weight:700;">
                {safe_title}
              </h1>
              {f'<p style="margin:0 0 16px;font-size:15px;line-height:1.75;color:#57554e;">{safe_lead}</p>' if lead else ''}
              <div style="font-size:12.5px;color:#8d8a82;padding-bottom:14px;border-bottom:1px solid #eceae4;">
                涵盖 {source_count} 个频道 · 收录 {message_count} 条动态
              </div>

              {highlights_html}

              <div style="margin-top:16px;">
                {body_html}
              </div>

              <div style="margin-top:28px;text-align:center;">
                <a href="{safe_read_url}" target="_blank" rel="noreferrer"
                   style="display:inline-block;padding:11px 26px;border-radius:999px;background:#161614;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;">
                  前往 {safe_site} 阅读完整版 →
                </a>
              </div>
            </td>
          </tr>

          <!-- Compliant Unsubscribe Footer -->
          <tr>
            <td style="background:#faf9f6;border-top:1px solid #eceae4;padding:18px 28px;font-size:12px;line-height:1.75;color:#8d8a82;">
              <p style="margin:0 0 8px;">
                您收到此邮件是因为您在 <a href="{safe_base_url}" style="color:#57554e;text-decoration:underline;">{safe_site}</a> 验证了电子邮箱并开启了{meta['full_label']}订阅。
              </p>
              <p style="margin:0;">
                <a href="{safe_unsub_ed}" style="color:#57554e;text-decoration:underline;">仅退订{meta['label']}</a>
                &nbsp;·&nbsp;
                <a href="{safe_unsub_other}" style="color:#57554e;text-decoration:underline;">仅退订{other_label}</a>
                &nbsp;·&nbsp;
                <a href="{safe_unsub_all}" style="color:#b91c1c;text-decoration:underline;font-weight:600;">取消全部邮件订阅</a>
                &nbsp;·&nbsp;
                <a href="{safe_base_url}" style="color:#57554e;text-decoration:underline;">管理订阅偏好</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""

    return subject, html_body, text_body, headers


def render_unsubscribe_html(
    site_title: str,
    site_url: str,
    token: str,
    scope: str,
    ok: bool,
    message: str,
    can_resubscribe: bool = True,
) -> str:
    safe_site = html.escape(site_title or "Signal")
    safe_url = html.escape((site_url or WEB_SITE_URL or "/").rstrip("/") or "/", quote=True)
    safe_msg = html.escape(message)
    safe_token = html.escape(token or "", quote=True)
    safe_scope = html.escape(scope or "all", quote=True)
    status_badge = "订阅已更新" if ok else "链接无效"
    badge_bg = "#ecfdf5" if ok else "#fef2f2"
    badge_fg = "#047857" if ok else "#b91c1c"

    resub_form = ""
    if ok and can_resubscribe and token:
        resub_form = f"""
        <form method="post" action="/api/v1/public/resubscribe" style="display:inline-block;margin-right:10px;">
          <input type="hidden" name="token" value="{safe_token}" />
          <input type="hidden" name="scope" value="{safe_scope}" />
          <button type="submit" style="padding:10px 20px;border-radius:999px;border:1px solid #d6d3cb;background:#ffffff;color:#161614;font-size:14px;font-weight:500;cursor:pointer;">
            误操作？恢复订阅
          </button>
        </form>"""

    return f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>邮件订阅管理 · {safe_site}</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#f4f3ee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;color:#161614;">
  <div style="max-width:460px;width:100%;background:#ffffff;border:1px solid #e5e3dc;border-radius:22px;padding:32px 28px;box-shadow:0 8px 30px rgba(22,22,20,0.06);text-align:center;">
    <span style="display:inline-block;padding:4px 12px;border-radius:999px;background:{badge_bg};color:{badge_fg};font-size:12px;font-weight:600;margin-bottom:16px;">
      {status_badge}
    </span>
    <h1 style="margin:0 0 12px;font-size:22px;font-weight:700;letter-spacing:-0.02em;">{safe_site} 邮件订阅</h1>
    <p style="margin:0 0 26px;font-size:14.5px;line-height:1.75;color:#57554e;">{safe_msg}</p>
    <div>
      {resub_form}
      <a href="{safe_url}" style="display:inline-block;padding:10px 22px;border-radius:999px;background:#161614;color:#ffffff;font-size:14px;font-weight:500;text-decoration:none;">
        返回 {safe_site}
      </a>
    </div>
  </div>
</body>
</html>"""


async def dispatch_briefing_emails(
    briefing_id: int,
    site_title: str,
    site_url: str,
    trigger_type: str = "auto",
    test_email: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Send a stored morning/evening briefing via email to subscribed verified users (or a single `test_email`),
    recording delivery telemetry in `briefing_delivery_logs`.
    """
    email_cfg = load_email_settings()
    if not is_email_delivery_configured(email_cfg):
        return {
            "skipped": True,
            "reason": "邮件发信服务尚未启用或配置不完整",
            "total_recipients": 0,
            "sent_count": 0,
            "failed_count": 0,
        }

    session = get_session()
    try:
        row = session.query(DailyBriefing).filter(DailyBriefing.id == briefing_id).first()
        if not row:
            return {
                "skipped": True,
                "reason": "简报记录不存在",
                "total_recipients": 0,
                "sent_count": 0,
                "failed_count": 0,
            }

        edition = normalize_edition(getattr(row, "edition", None))
        highlights = []
        if row.highlights_json:
            try:
                parsed = json.loads(row.highlights_json)
                if isinstance(parsed, list):
                    highlights = parsed
            except Exception:
                pass

        briefing_dict = {
            "id": row.id,
            "briefing_date": row.briefing_date,
            "edition": edition,
            "window_start": getattr(row, "window_start", None),
            "window_end": getattr(row, "window_end", None),
            "window_label": format_window_label(
                getattr(row, "window_start", None),
                getattr(row, "window_end", None),
                edition,
                row.briefing_date,
            ),
            "title": row.title,
            "lead": row.lead or "",
            "content": row.content,
            "highlights": highlights,
            "source_count": int(row.source_count or 0),
            "message_count": int(row.message_count or 0),
        }

        recipients: List[Tuple[str, str]] = []  # (email, unsubscribe_token)
        if test_email:
            clean_test = test_email.strip().lower()
            if not is_valid_email(clean_test):
                raise ValueError("测试收件邮箱格式无效")
            # Reuse matching user's token if exists so unsubscribe link is testable, else ephemeral
            existing_u = session.query(User).filter(func.lower(User.email) == clean_test).first()
            tok = ensure_user_unsubscribe_token(session, existing_u) if existing_u else "preview-token"
            recipients.append((clean_test, tok))
        else:
            q = session.query(User).filter(
                User.email.isnot(None),
                User.email != "",
                User.email_verified == True,  # noqa: E712
                (User.is_disabled == False) | (User.is_disabled.is_(None)),  # noqa: E712
            )
            if edition == "morning":
                q = q.filter((User.briefing_morning == True) | (User.briefing_morning.is_(None)))  # noqa: E712
            else:
                q = q.filter((User.briefing_evening == True) | (User.briefing_evening.is_(None)))  # noqa: E712

            users = q.order_by(User.id.asc()).all()
            seen_emails = set()
            for u in users:
                addr = (u.email or "").strip().lower()
                if not is_valid_email(addr) or addr in seen_emails:
                    continue
                seen_emails.add(addr)
                tok = ensure_user_unsubscribe_token(session, u)
                recipients.append((addr, tok))
    finally:
        session.close()

    total = len(recipients)
    if total == 0:
        return {
            "skipped": True,
            "reason": "当前没有已验证邮箱且订阅该期简报的用户",
            "total_recipients": 0,
            "sent_count": 0,
            "failed_count": 0,
        }

    from_email = str(email_cfg.get("from_email") or "").strip()
    sent_count = 0
    failed_count = 0
    errors: List[str] = []

    for idx, (addr, tok) in enumerate(recipients):
        try:
            subject, html_body, text_body, headers = render_briefing_email(
                briefing=briefing_dict,
                site_title=site_title,
                site_url=site_url,
                unsubscribe_token=tok,
                from_email=from_email,
            )
            await send_email(
                to_email=addr,
                subject=subject,
                html_body=html_body,
                text_body=text_body,
                cfg_override=email_cfg,
                headers=headers,
                reply_to=from_email,
            )
            sent_count += 1
        except Exception as exc:
            failed_count += 1
            errors.append(f"{addr}: {str(exc)[:100]}")
            logger.warning(f"推送{EDITION_META[edition]['label']}邮件失败 ({addr}): {exc}")

        # Gentle pacing between recipients to respect SMTP/Resend rate limits
        if idx + 1 < total:
            await asyncio.sleep(0.35)

    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    session2 = get_session()
    try:
        log_row = BriefingDeliveryLog(
            briefing_id=briefing_id,
            briefing_date=briefing_dict["briefing_date"],
            edition=edition,
            trigger_type="test" if test_email else trigger_type,
            total_recipients=total,
            sent_count=sent_count,
            failed_count=failed_count,
            error_summary="; ".join(errors[:5])[:800] if errors else None,
            created_at=now_str,
        )
        session2.add(log_row)

        if not test_email and sent_count > 0:
            b_row = session2.query(DailyBriefing).filter(DailyBriefing.id == briefing_id).first()
            if b_row:
                b_row.emailed_at = now_str
                b_row.emailed_count = int(b_row.emailed_count or 0) + sent_count
        session2.commit()
    except Exception as exc:
        logger.warning(f"记录简报邮件派发日志失败: {exc}")
    finally:
        session2.close()

    logger.info(
        f"[简报邮件派发] {briefing_dict['briefing_date']} {EDITION_META[edition]['label']} "
        f"({trigger_type}): 成功 {sent_count}/{total}，失败 {failed_count}"
    )
    return {
        "skipped": False,
        "total_recipients": total,
        "sent_count": sent_count,
        "failed_count": failed_count,
        "error_summary": "; ".join(errors[:3]) if errors else "",
    }

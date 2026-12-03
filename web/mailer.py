import asyncio
import email.utils
import html
import json
import logging
import os
import re
import smtplib
import ssl
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from pathlib import Path
from typing import Any, Dict, Optional

import httpx

logger = logging.getLogger(__name__)

EMAIL_SETTINGS_PATH = Path("./db/email_settings.json")
EMAIL_REGEX = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")


def is_valid_email(addr: str) -> bool:
    s = (addr or "").strip()
    return bool(s and len(s) <= 254 and EMAIL_REGEX.match(s))


def normalize_email(addr: str) -> str:
    return (addr or "").strip().lower()


def _default_email_settings() -> Dict[str, Any]:
    return {
        "enabled": os.getenv("MAIL_ENABLED", "").lower() in ("1", "true", "yes"),
        "provider": (os.getenv("MAIL_PROVIDER") or "smtp").strip().lower(),  # smtp | resend
        "allow_email_registration": os.getenv("ALLOW_EMAIL_REGISTRATION", "true").lower()
        in ("1", "true", "yes"),
        "smtp_host": (os.getenv("SMTP_HOST") or "").strip(),
        "smtp_port": int(os.getenv("SMTP_PORT") or 465),
        "smtp_user": (os.getenv("SMTP_USER") or "").strip(),
        "smtp_pass": (os.getenv("SMTP_PASS") or "").strip(),
        "smtp_use_ssl": os.getenv("SMTP_USE_SSL", "true").lower() in ("1", "true", "yes"),
        "smtp_use_tls": os.getenv("SMTP_USE_TLS", "false").lower() in ("1", "true", "yes"),
        "resend_api_key": (os.getenv("RESEND_API_KEY") or "").strip(),
        "from_email": (os.getenv("MAIL_FROM") or "").strip(),
        "from_name": (os.getenv("MAIL_FROM_NAME") or "Signal").strip() or "Signal",
    }


def load_email_settings() -> Dict[str, Any]:
    cfg = _default_email_settings()
    if EMAIL_SETTINGS_PATH.is_file():
        try:
            raw = json.loads(EMAIL_SETTINGS_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                for k in cfg.keys():
                    if k in raw and raw[k] is not None:
                        cfg[k] = raw[k]
        except Exception as e:
            logger.debug(f"读取邮件设置失败，使用默认配置: {e}")
    cfg["provider"] = "resend" if str(cfg.get("provider")).lower() == "resend" else "smtp"
    try:
        cfg["smtp_port"] = int(cfg.get("smtp_port") or 465)
    except Exception:
        cfg["smtp_port"] = 465
    return cfg


def is_email_delivery_configured(cfg: Optional[Dict[str, Any]] = None) -> bool:
    c = cfg or load_email_settings()
    if not c.get("enabled"):
        return False
    if not is_valid_email(str(c.get("from_email") or "")):
        return False
    if c.get("provider") == "resend":
        return bool(str(c.get("resend_api_key") or "").strip())
    return bool(str(c.get("smtp_host") or "").strip())


def serialize_email_settings_public(cfg: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    c = cfg or load_email_settings()
    return {
        "enabled": bool(c.get("enabled")),
        "configured": is_email_delivery_configured(c),
        "provider": c.get("provider", "smtp"),
        "allow_email_registration": bool(c.get("allow_email_registration", True)),
        "smtp_host": c.get("smtp_host", ""),
        "smtp_port": int(c.get("smtp_port") or 465),
        "smtp_user": c.get("smtp_user", ""),
        "has_smtp_pass": bool(str(c.get("smtp_pass") or "").strip()),
        "smtp_use_ssl": bool(c.get("smtp_use_ssl", True)),
        "smtp_use_tls": bool(c.get("smtp_use_tls", False)),
        "has_resend_api_key": bool(str(c.get("resend_api_key") or "").strip()),
        "from_email": c.get("from_email", ""),
        "from_name": c.get("from_name", "Signal"),
    }


def save_email_settings(patch: Dict[str, Any]) -> Dict[str, Any]:
    current = load_email_settings()
    for key in (
        "enabled",
        "provider",
        "allow_email_registration",
        "smtp_host",
        "smtp_port",
        "smtp_user",
        "smtp_use_ssl",
        "smtp_use_tls",
        "from_email",
        "from_name",
    ):
        if key in patch and patch[key] is not None:
            current[key] = patch[key]

    if patch.get("clear_smtp_pass"):
        current["smtp_pass"] = ""
    elif patch.get("smtp_pass") is not None and str(patch["smtp_pass"]).strip():
        current["smtp_pass"] = str(patch["smtp_pass"]).strip()

    if patch.get("clear_resend_api_key"):
        current["resend_api_key"] = ""
    elif patch.get("resend_api_key") is not None and str(patch["resend_api_key"]).strip():
        current["resend_api_key"] = str(patch["resend_api_key"]).strip()

    EMAIL_SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
    EMAIL_SETTINGS_PATH.write_text(
        json.dumps(current, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    try:
        os.chmod(EMAIL_SETTINGS_PATH, 0o600)
    except OSError:
        pass
    return serialize_email_settings_public(current)


def _send_via_smtp_sync(
    cfg: Dict[str, Any],
    to_email: str,
    subject: str,
    html_body: str,
    text_body: str,
    headers: Optional[Dict[str, str]] = None,
    reply_to: Optional[str] = None,
) -> None:
    host = str(cfg.get("smtp_host") or "").strip()
    port = int(cfg.get("smtp_port") or 465)
    user = str(cfg.get("smtp_user") or "").strip()
    pwd = str(cfg.get("smtp_pass") or "").strip()
    use_ssl = bool(cfg.get("smtp_use_ssl", True))
    use_tls = bool(cfg.get("smtp_use_tls", False))
    from_email = str(cfg.get("from_email") or "").strip()
    from_name = str(cfg.get("from_name") or "Signal").strip()

    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = email.utils.formataddr((from_name, from_email))
    msg["To"] = to_email
    msg["Date"] = email.utils.formatdate(localtime=True)
    domain_part = from_email.split("@", 1)[1] if "@" in from_email else "localhost"
    msg["Message-ID"] = email.utils.make_msgid(domain=domain_part)
    if reply_to and is_valid_email(reply_to):
        msg["Reply-To"] = reply_to
    for hk, hv in (headers or {}).items():
        if hk and hv:
            clean_key = re.sub(r"[\r\n:]", "", str(hk)).strip()
            clean_val = re.sub(r"[\r\n]", " ", str(hv)).strip()
            if clean_key and clean_val:
                msg[clean_key] = clean_val
    msg.attach(MIMEText(text_body, "plain", "utf-8"))
    msg.attach(MIMEText(html_body, "html", "utf-8"))

    context = ssl.create_default_context()
    if use_ssl:
        with smtplib.SMTP_SSL(host, port, timeout=15, context=context) as server:
            if user:
                server.login(user, pwd)
            server.sendmail(from_email, [to_email], msg.as_string())
    else:
        with smtplib.SMTP(host, port, timeout=15) as server:
            server.ehlo()
            if use_tls:
                server.starttls(context=context)
                server.ehlo()
            if user:
                server.login(user, pwd)
            server.sendmail(from_email, [to_email], msg.as_string())


async def send_email(
    to_email: str,
    subject: str,
    html_body: str,
    text_body: str,
    cfg_override: Optional[Dict[str, Any]] = None,
    headers: Optional[Dict[str, str]] = None,
    reply_to: Optional[str] = None,
) -> None:
    cfg = cfg_override or load_email_settings()
    if not is_email_delivery_configured(cfg):
        raise ValueError("邮件发信服务尚未启用或配置不完整，请先在后台「站点、邮件与安全 → 邮箱验证与邮箱登录服务」中配置 SMTP 或 Resend")

    provider = cfg.get("provider", "smtp")
    from_email = str(cfg.get("from_email") or "").strip()
    from_name = str(cfg.get("from_name") or "Signal").strip()

    if provider == "resend":
        api_key = str(cfg.get("resend_api_key") or "").strip()
        payload: Dict[str, Any] = {
            "from": f"{from_name} <{from_email}>",
            "to": [to_email],
            "subject": subject,
            "html": html_body,
            "text": text_body,
        }
        if reply_to and is_valid_email(reply_to):
            payload["reply_to"] = reply_to
        if headers:
            clean_headers = {
                re.sub(r"[\r\n:]", "", str(k)).strip(): re.sub(r"[\r\n]", " ", str(v)).strip()
                for k, v in headers.items()
                if k and v
            }
            if clean_headers:
                payload["headers"] = clean_headers
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                "https://api.resend.com/emails",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json=payload,
            )
            if resp.status_code >= 400:
                detail = resp.text[:240]
                raise RuntimeError(f"Resend 发信失败 (HTTP {resp.status_code}): {detail}")
        return

    await asyncio.to_thread(
        _send_via_smtp_sync,
        cfg,
        to_email,
        subject,
        html_body,
        text_body,
        headers,
        reply_to,
    )


PURPOSE_LABELS = {
    "login": "邮箱快捷登录",
    "register": "新账号邮箱验证",
    "bind": "绑定与验证邮箱",
    "reset": "重置账号密码",
}


async def send_verification_code_email(
    to_email: str,
    code: str,
    purpose: str,
    site_title: str = "Signal",
    site_url: str = "",
) -> None:
    action_label = PURPOSE_LABELS.get(purpose, "邮箱安全验证")
    spaced_code = f"{code[:3]} {code[3:]}" if len(code) == 6 else code
    subject = f"[{site_title}] {action_label}验证码：{code}"

    text_body = (
        f"您好，\n\n"
        f"您正在 {site_title} 进行「{action_label}」操作。\n"
        f"本次邮箱验证码为：{code}\n"
        f"验证码 10 分钟内有效，请勿向任何人泄露。\n\n"
        f"如非本人操作，请忽略此邮件。\n"
        f"{site_url or site_title}"
    )

    safe_site = html.escape(site_title)
    safe_action = html.escape(action_label)
    safe_url = html.escape(site_url)
    safe_code = html.escape(spaced_code)

    html_body = f"""<!doctype html>
<html lang="zh-CN">
<body style="margin:0;padding:32px 16px;background:#f4f3ee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;color:#161614;">
  <div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e5e3dc;border-radius:20px;overflow:hidden;">
    <div style="background:#161614;color:#f6f5f0;padding:22px 28px;">
      <div style="font-size:18px;font-weight:600;letter-spacing:-0.02em;">{safe_site}</div>
      <div style="font-size:12px;color:#b4b0a6;margin-top:4px;">{safe_action}</div>
    </div>
    <div style="padding:28px;">
      <p style="margin:0 0 14px;font-size:15px;line-height:1.7;color:#2b2a26;">您好，</p>
      <p style="margin:0 0 20px;font-size:14px;line-height:1.7;color:#57554e;">
        您正在 <strong>{safe_site}</strong> 请求<strong>{safe_action}</strong>。请在页面中输入以下 6 位验证码完成验证：
      </p>
      <div style="background:#f6f5f0;border:1px solid #e5e3dc;border-radius:14px;padding:18px 20px;text-align:center;margin:0 0 22px;">
        <span style="font-size:30px;font-weight:700;letter-spacing:0.22em;color:#161614;font-family:'SF Mono',Consolas,monospace;">{safe_code}</span>
      </div>
      <p style="margin:0;font-size:12.5px;line-height:1.65;color:#8d8a82;">
        该验证码将在 <strong>10 分钟</strong>后失效，且仅可使用一次。如果这不是您本人的操作，请直接忽略此邮件。
      </p>
    </div>
    <div style="padding:16px 28px;border-top:1px solid #eceae4;font-size:12px;color:#9b9890;display:flex;justify-content:space-between;">
      <span>{safe_site} · 实时频道信息流</span>
      <span>{safe_url}</span>
    </div>
  </div>
</body>
</html>"""

    await send_email(to_email, subject, html_body, text_body)

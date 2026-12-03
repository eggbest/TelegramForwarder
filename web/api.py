import asyncio
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import httpx
import jwt
import pytz
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from sqlalchemy import desc, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import joinedload
from werkzeug.security import check_password_hash, generate_password_hash

from ai.openai_oauth import (
    clear_oauth_tokens,
    exchange_pkce_callback,
    get_oauth_status,
    get_valid_oauth_credentials,
    import_oauth_credentials,
    poll_device_auth,
    refresh_oauth_token,
    start_device_auth,
    start_pkce_auth,
)
from ai.provider_store import (
    create_custom_provider,
    delete_custom_provider,
    get_effective_default_model,
    get_effective_provider_config,
    list_all_providers_public,
    set_default_model,
    update_provider_config,
)
from enums.enums import AddMode, ForwardMode, HandleMode, MessageMode, PreviewMode
from filters.ai_moderation_filter import (
    MODERATION_CATEGORY_LABELS,
    evaluate_content_with_ai,
    parse_categories,
)
from models.models import (
    AuditLog,
    BriefingDeliveryLog,
    Chat,
    DailyBriefing,
    EmailVerificationCode,
    ForwardRule,
    ForwardedMessageMapping,
    Keyword,
    MediaExtensions,
    MediaTypes,
    PushConfig,
    RSSConfig,
    ReplaceRule,
    RuleSync,
    User,
    UserBookmark,
    get_session,
)
from utils.constants import DEFAULT_AI_MODEL, DEFAULT_AI_PROMPT, DEFAULT_SUMMARY_PROMPT, DEFAULT_TIMEZONE
from utils.r2_storage import get_news_retention_days, get_r2_storage_info
from utils.settings import (
    load_ai_models,
    load_delay_times,
    load_max_media_size,
    load_media_extensions,
    load_summary_times,
)
from version import VERSION, WEB_SITE_URL
from web.briefing import (
    DEFAULT_EVENING_PROMPT,
    DEFAULT_MORNING_PROMPT,
    EDITION_META,
    build_briefing_ai_prompt,
    compute_briefing_window,
    dispatch_briefing_emails,
    ensure_user_unsubscribe_token,
    format_briefing_title,
    format_window_label,
    normalize_edition,
    render_unsubscribe_html,
)
from web.mailer import (
    is_email_delivery_configured,
    is_valid_email,
    load_email_settings,
    normalize_email,
    save_email_settings,
    send_email,
    send_verification_code_email,
    serialize_email_settings_public,
)
from web.telegraph import fetch_signed_media, fetch_telegraph_article

logger = logging.getLogger(__name__)

api_router = APIRouter(prefix="/api/v1", tags=["web-panel"])

ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 60 * 24 * 7  # 7 days


def _load_or_create_secret() -> str:
    env_secret = os.getenv("WEB_SECRET_KEY", "").strip()
    if env_secret:
        return env_secret
    secret_path = Path("./db/.web_secret")
    try:
        secret_path.parent.mkdir(parents=True, exist_ok=True)
        if secret_path.exists():
            stored = secret_path.read_text(encoding="utf-8").strip()
            if len(stored) >= 32:
                return stored
        generated = secrets.token_hex(32)
        secret_path.write_text(generated, encoding="utf-8")
        try:
            os.chmod(secret_path, 0o600)
        except OSError:
            pass
        return generated
    except OSError:
        return secrets.token_hex(32)


SECRET_KEY = _load_or_create_secret()


def create_access_token(username: str) -> str:
    tz = pytz.timezone(DEFAULT_TIMEZONE)
    expire = datetime.now(tz) + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    return jwt.encode({"sub": username, "exp": expire}, SECRET_KEY, algorithm=ALGORITHM)


def get_optional_user(request: Request) -> Optional[User]:
    token = request.cookies.get("access_token")
    if not token:
        auth_header = request.headers.get("Authorization", "")
        if auth_header.startswith("Bearer "):
            token = auth_header[7:].strip()
    if not token:
        return None
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        username = payload.get("sub")
        if not username:
            return None
    except jwt.PyJWTError:
        return None

    session = get_session()
    try:
        user = session.query(User).filter(User.username == username).first()
        if user:
            if getattr(user, "is_disabled", False):
                return None
            session.expunge(user)
        return user
    finally:
        session.close()


def require_authenticated_user(user: Optional[User] = Depends(get_optional_user)) -> User:
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="未登录或会话已过期",
        )
    return user


def require_user(user: Optional[User] = Depends(get_optional_user)) -> User:
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="未登录或会话已过期",
        )
    if (getattr(user, "role", None) or "admin") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="当前账号为普通阅读成员，仅管理员可访问后台控制台",
        )
    return user


# -------------------- Helpers / Serializers --------------------

def _enum_val(v: Any) -> Any:
    return v.value if hasattr(v, "value") else v


def _parse_enum(enum_cls, value: Any):
    if value is None:
        return None
    if isinstance(value, enum_cls):
        return value
    s = str(value).strip()
    for member in enum_cls:
        if member.value == s or member.name == s or member.value.lower() == s.lower() or member.name.lower() == s.lower():
            return member
    raise HTTPException(status_code=400, detail=f"无效的枚举值: {value} (允许: {[m.value for m in enum_cls]})")


def serialize_chat(chat: Chat) -> Dict[str, Any]:
    return {
        "id": chat.id,
        "telegram_chat_id": chat.telegram_chat_id,
        "name": chat.name or chat.telegram_chat_id,
    }


def serialize_rule_summary(rule: ForwardRule) -> Dict[str, Any]:
    return {
        "id": rule.id,
        "enable_rule": bool(rule.enable_rule),
        "source_chat_id": rule.source_chat_id,
        "target_chat_id": rule.target_chat_id,
        "source_chat": serialize_chat(rule.source_chat) if rule.source_chat else None,
        "target_chat": serialize_chat(rule.target_chat) if rule.target_chat else None,
        "forward_mode": _enum_val(rule.forward_mode),
        "handle_mode": _enum_val(rule.handle_mode),
        "use_bot": bool(rule.use_bot),
        "message_mode": _enum_val(rule.message_mode),
        "is_replace": bool(rule.is_replace),
        "is_ai": bool(rule.is_ai),
        "ai_model": rule.ai_model,
        "is_summary": bool(rule.is_summary),
        "enable_ai_filter": bool(getattr(rule, "enable_ai_filter", False)),
        "ai_filter_mode": getattr(rule, "ai_filter_mode", "block") or "block",
        "enable_dedup": bool(getattr(rule, "enable_dedup", False)),
        "dedup_window_minutes": int(getattr(rule, "dedup_window_minutes", 60) or 60),
        "enable_push": bool(rule.enable_push),
        "enable_delay": bool(rule.enable_delay),
        "delay_seconds": rule.delay_seconds or 0,
        "only_rss": bool(rule.only_rss),
        "enable_sync": bool(rule.enable_sync),
        "sync_edit": bool(getattr(rule, "sync_edit", False)),
        "sync_edit_window_hours": int(getattr(rule, "sync_edit_window_hours", 24) or 24),
        "enable_media_type_filter": bool(rule.enable_media_type_filter),
        "enable_media_size_filter": bool(rule.enable_media_size_filter),
        "enable_extension_filter": bool(rule.enable_extension_filter),
        "counts": {
            "keywords": len(rule.keywords or []),
            "blacklist_keywords": sum(1 for k in (rule.keywords or []) if k.is_blacklist),
            "whitelist_keywords": sum(1 for k in (rule.keywords or []) if not k.is_blacklist),
            "replace_rules": len(rule.replace_rules or []),
            "push_configs": len(rule.push_config or []),
            "rule_syncs": len(rule.rule_syncs or []),
            "media_extensions": len(rule.media_extensions or []),
        },
        "rss_enabled": bool(rule.rss_config.enable_rss) if rule.rss_config else False,
    }


def serialize_rule_detail(rule: ForwardRule) -> Dict[str, Any]:
    base = serialize_rule_summary(rule)
    mt = rule.media_types
    rc = rule.rss_config
    base.update(
        {
            "is_preview": _enum_val(rule.is_preview),
            "is_original_link": bool(rule.is_original_link),
            "is_ufb": bool(rule.is_ufb),
            "ufb_domain": rule.ufb_domain or "",
            "ufb_item": rule.ufb_item or "main",
            "is_delete_original": bool(rule.is_delete_original),
            "is_original_sender": bool(rule.is_original_sender),
            "userinfo_template": rule.userinfo_template or "**{name}**",
            "time_template": rule.time_template or "{time}",
            "original_link_template": rule.original_link_template or "原始连接：{original_link}",
            "is_original_time": bool(rule.is_original_time),
            "add_mode": _enum_val(rule.add_mode),
            "is_filter_user_info": bool(rule.is_filter_user_info),
            "enable_comment_button": bool(rule.enable_comment_button),
            "max_media_size": rule.max_media_size if rule.max_media_size is not None else 10,
            "is_send_over_media_size_message": bool(rule.is_send_over_media_size_message),
            "extension_filter_mode": _enum_val(rule.extension_filter_mode),
            "enable_reverse_blacklist": bool(rule.enable_reverse_blacklist),
            "enable_reverse_whitelist": bool(rule.enable_reverse_whitelist),
            "media_allow_text": bool(rule.media_allow_text),
            "enable_only_push": bool(rule.enable_only_push),
            "ai_prompt": rule.ai_prompt or "",
            "enable_ai_upload_image": bool(rule.enable_ai_upload_image),
            "summary_time": rule.summary_time or "07:00",
            "summary_prompt": rule.summary_prompt or "",
            "is_keyword_after_ai": bool(rule.is_keyword_after_ai),
            "is_top_summary": bool(rule.is_top_summary),
            # AI Moderation & Dedup
            "enable_ai_filter": bool(getattr(rule, "enable_ai_filter", False)),
            "ai_filter_model": getattr(rule, "ai_filter_model", None) or "",
            "ai_filter_mode": getattr(rule, "ai_filter_mode", "block") or "block",
            "ai_filter_categories": parse_categories(getattr(rule, "ai_filter_categories", "ads,spam,nsfw,scam")),
            "ai_filter_prompt": getattr(rule, "ai_filter_prompt", None) or "",
            "ai_filter_threshold": int(getattr(rule, "ai_filter_threshold", 70) or 70),
            "ai_filter_on_error": getattr(rule, "ai_filter_on_error", "allow") or "allow",
            "enable_dedup": bool(getattr(rule, "enable_dedup", False)),
            "dedup_window_minutes": int(getattr(rule, "dedup_window_minutes", 60) or 60),
            "keywords": [
                {
                    "id": k.id,
                    "keyword": k.keyword,
                    "is_regex": bool(k.is_regex),
                    "is_blacklist": bool(k.is_blacklist),
                }
                for k in (rule.keywords or [])
            ],
            "replace_rules": [
                {
                    "id": r.id,
                    "pattern": r.pattern,
                    "content": r.content or "",
                }
                for r in (rule.replace_rules or [])
            ],
            "media_types": {
                "photo": bool(mt.photo) if mt else False,
                "document": bool(mt.document) if mt else False,
                "video": bool(mt.video) if mt else False,
                "audio": bool(mt.audio) if mt else False,
                "voice": bool(mt.voice) if mt else False,
            },
            "media_extensions": [
                {"id": e.id, "extension": e.extension}
                for e in (rule.media_extensions or [])
            ],
            "push_configs": [
                {
                    "id": p.id,
                    "enable_push_channel": bool(p.enable_push_channel),
                    "push_channel": p.push_channel,
                    "media_send_mode": p.media_send_mode or "Single",
                }
                for p in (rule.push_config or [])
            ],
            "rule_syncs": [
                {"id": s.id, "sync_rule_id": s.sync_rule_id}
                for s in (rule.rule_syncs or [])
            ],
            "rss_config": {
                "enable_rss": bool(rc.enable_rss) if rc else False,
                "rule_title": (rc.rule_title or "") if rc else "",
                "rule_description": (rc.rule_description or "") if rc else "",
                "language": (rc.language or "zh-CN") if rc else "zh-CN",
                "max_items": (rc.max_items or 50) if rc else 50,
                "is_auto_title": bool(rc.is_auto_title) if rc else False,
                "is_auto_content": bool(rc.is_auto_content) if rc else False,
                "is_ai_extract": bool(rc.is_ai_extract) if rc else False,
                "ai_extract_prompt": (rc.ai_extract_prompt or "") if rc else "",
                "is_auto_markdown_to_html": bool(rc.is_auto_markdown_to_html) if rc else False,
                "enable_custom_title_pattern": bool(rc.enable_custom_title_pattern) if rc else False,
                "enable_custom_content_pattern": bool(rc.enable_custom_content_pattern) if rc else False,
            },
        }
    )
    return base


def serialize_audit_log(log: AuditLog) -> Dict[str, Any]:
    return {
        "id": log.id,
        "rule_id": log.rule_id,
        "source_chat_name": log.source_chat_name or "",
        "target_chat_name": log.target_chat_name or "",
        "created_at": log.created_at,
        "status": log.status,
        "filter_stage": log.filter_stage or "",
        "original_text": log.original_text or "",
        "processed_text": log.processed_text or "",
        "ai_score": log.ai_score,
        "ai_category": log.ai_category or "",
        "ai_reason": log.ai_reason or "",
        "error_message": log.error_message or "",
    }


def _load_rule(session, rule_id: int) -> ForwardRule:
    rule = (
        session.query(ForwardRule)
        .options(
            joinedload(ForwardRule.source_chat),
            joinedload(ForwardRule.target_chat),
            joinedload(ForwardRule.keywords),
            joinedload(ForwardRule.replace_rules),
            joinedload(ForwardRule.media_types),
            joinedload(ForwardRule.media_extensions),
            joinedload(ForwardRule.push_config),
            joinedload(ForwardRule.rule_syncs),
            joinedload(ForwardRule.rss_config),
        )
        .filter(ForwardRule.id == rule_id)
        .first()
    )
    if not rule:
        raise HTTPException(status_code=404, detail=f"规则 #{rule_id} 不存在")
    return rule


def _get_session_status() -> Dict[str, Any]:
    def _info(path: Path) -> Dict[str, Any]:
        if path.exists():
            st = path.stat()
            return {
                "exists": True,
                "size_bytes": st.st_size,
                "updated_at": datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M:%S"),
            }
        return {"exists": False, "size_bytes": 0, "updated_at": None}

    return {
        "user_session": _info(Path("./sessions/user.session")),
        "bot_session": _info(Path("./sessions/bot.session")),
    }


def _get_provider_status() -> List[Dict[str, Any]]:
    return list_all_providers_public()


PROMPT_PRESETS = {
    "moderation": [
        {
            "id": "anti_ads_strict",
            "name": "严格去广告与引流",
            "categories": ["ads", "spam", "scam"],
            "threshold": 65,
            "prompt": "严格拦截一切商业推广、返利链接、优惠券软文、微商招代理、引流加群/加好友、博彩及虚拟币喊单信息；正常的行业新闻、产品发布与技术讨论请放行。",
        },
        {
            "id": "tech_curated",
            "name": "仅放行高质量科技/AI 资讯",
            "categories": ["ads", "spam", "low_quality"],
            "threshold": 60,
            "prompt": "仅放行与软件开发、人工智能、开源项目、云原生、网络安全或重要科技新闻相关的高价值内容。拦截日常闲聊、抽奖活动、无实质内容的转评与情绪宣泄。",
        },
        {
            "id": "safe_community",
            "name": "全维度安全合规审查",
            "categories": ["ads", "spam", "nsfw", "scam", "politics", "violence"],
            "threshold": 70,
            "prompt": "全面审查涉黄、涉暴、诈骗、灰黑产、政治极端与垃圾广告内容，保护目标频道环境安全纯净。",
        },
        {
            "id": "news_verify",
            "name": "新闻去水与防标题党",
            "categories": ["ads", "spam", "low_quality"],
            "threshold": 75,
            "prompt": "拦截明显夸张震惊体、无信源谣言、软广推广及重复水贴，保留客观陈述的新闻快讯与公告。",
        },
    ],
    "rewrite": [
        {
            "id": "news_brief",
            "name": "精炼新闻快讯（保留核心事实）",
            "prompt": "请将以下内容提炼为简洁清晰的中文快讯：保留时间、主体、关键数据与原链接，去除营销话术与无意义感叹词，控制在 3~5 句话以内。",
        },
        {
            "id": "zh_translate",
            "name": "高质量简体中文翻译",
            "prompt": "请尊重原意与原有排版格式，将下面的内容翻译为自然流畅的简体中文，专有名词与代码保留英文原文。",
        },
        {
            "id": "bilingual_card",
            "name": "中英对照要点卡片",
            "prompt": "请用简体中文提炼 3 条核心要点（每条不超过 25 字），并在下方附上原文关键摘录，输出结构清晰易读。",
        },
        {
            "id": "de_marketing",
            "name": "去营销化客观改写",
            "prompt": "请去除原文中的广告宣传语气、过度修饰和引导关注话术，以中立客观的第三方口吻用简体中文重写核心信息。",
        },
    ],
    "summary": [
        {
            "id": "daily_digest",
            "name": "每日情报早报",
            "prompt": "请按主题分类总结过去 24 小时内的全部消息：1）列出最重要的 3~5 条核心动态；2）按分类汇总其余有价值条目；3）忽略重复与无意义闲聊，语言简洁专业。",
        },
        {
            "id": "tech_radar",
            "name": "技术与开源雷达摘要",
            "prompt": "请重点提取过去 24 小时内的开源项目发布、AI 模型更新、安全漏洞与深度技术文章，按「项目/事件 + 一句话亮点」格式输出。",
        },
    ],
}


# -------------------- Request Schemas --------------------

class AuthCredentials(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)


class RegisterRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=64)
    password: str = Field(..., min_length=6, max_length=128)
    confirm_password: str = Field(..., min_length=6, max_length=128)


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str = Field(..., min_length=6, max_length=128)
    confirm_password: str


class ChatCreate(BaseModel):
    telegram_chat_id: str = Field(..., min_length=1)
    name: Optional[str] = None


class ChatUpdate(BaseModel):
    telegram_chat_id: Optional[str] = None
    name: Optional[str] = None


class RuleCreate(BaseModel):
    source_chat_id: Optional[int] = None
    target_chat_id: Optional[int] = None
    source_telegram_chat_id: Optional[str] = None
    source_name: Optional[str] = None
    target_telegram_chat_id: Optional[str] = None
    target_name: Optional[str] = None
    forward_mode: str = "blacklist"
    use_bot: bool = True
    enable_rule: bool = True
    enable_ai_filter: bool = False
    enable_dedup: bool = False
    sync_edit: bool = False
    sync_edit_window_hours: int = 24


class RuleBatchAction(BaseModel):
    rule_ids: List[int]
    action: str  # enable / disable / delete


class RuleDuplicateRequest(BaseModel):
    source_chat_id: int
    target_chat_id: int


class RuleSandboxTestRequest(BaseModel):
    message_text: str = Field(..., min_length=1)
    run_ai_moderation: bool = True
    save_to_audit: bool = False


class KeywordBatchCreate(BaseModel):
    keywords: List[str]
    is_regex: bool = False
    is_blacklist: bool = True


class ReplaceRuleCreate(BaseModel):
    pattern: str = Field(..., min_length=1)
    content: str = ""


class MediaTypesUpdate(BaseModel):
    photo: bool = False
    document: bool = False
    video: bool = False
    audio: bool = False
    voice: bool = False


class MediaExtensionBatchCreate(BaseModel):
    extensions: List[str]


class PushConfigCreate(BaseModel):
    push_channel: str = Field(..., min_length=1)
    enable_push_channel: bool = True
    media_send_mode: str = "Single"


class PushConfigUpdate(BaseModel):
    push_channel: Optional[str] = None
    enable_push_channel: Optional[bool] = None
    media_send_mode: Optional[str] = None


class RuleSyncCreate(BaseModel):
    sync_rule_id: int


class RSSConfigUpdate(BaseModel):
    enable_rss: Optional[bool] = None
    rule_title: Optional[str] = None
    rule_description: Optional[str] = None
    language: Optional[str] = None
    max_items: Optional[int] = None
    is_auto_title: Optional[bool] = None
    is_auto_content: Optional[bool] = None
    is_ai_extract: Optional[bool] = None
    ai_extract_prompt: Optional[str] = None
    is_auto_markdown_to_html: Optional[bool] = None
    enable_custom_title_pattern: Optional[bool] = None
    enable_custom_content_pattern: Optional[bool] = None


class AuditDecisionRequest(BaseModel):
    action: str  # approve / reject


class AIModelsConfigUpdate(BaseModel):
    models_by_provider: Dict[str, List[str]]


class DefaultModelUpdateRequest(BaseModel):
    default_model: str = Field(..., min_length=1)


class AIProviderUpdateRequest(BaseModel):
    api_key: Optional[str] = None
    clear_api_key: bool = False
    base_url: Optional[str] = None
    auth_mode: Optional[str] = None
    enabled: Optional[bool] = None
    extra_headers: Optional[Dict[str, str]] = None
    name: Optional[str] = None
    description: Optional[str] = None


class AICustomProviderCreate(BaseModel):
    id: str = Field(..., min_length=2, max_length=40)
    name: str = Field(..., min_length=1, max_length=80)
    base_url: str = Field(..., min_length=1)
    api_key: str = ""
    protocol: str = "openai_compatible"
    description: str = ""
    models: List[str] = Field(default_factory=list)


class AIProviderTestRequest(BaseModel):
    model: Optional[str] = None


class AIProviderFetchModelsRequest(BaseModel):
    sync_to_catalog: bool = False


class OpenAIPKCEStartRequest(BaseModel):
    client_id: Optional[str] = None
    redirect_uri: Optional[str] = None


class OpenAIPKCEExchangeRequest(BaseModel):
    callback_input: str = Field(..., min_length=1)
    state: Optional[str] = None


class OpenAIDeviceStartRequest(BaseModel):
    client_id: Optional[str] = None


class OpenAIDevicePollRequest(BaseModel):
    device_auth_id: str = Field(..., min_length=1)
    user_code: str = Field(..., min_length=1)
    client_id: Optional[str] = None


class OpenAIOAuthImportRequest(BaseModel):
    raw_json: Optional[str] = None
    access_token: Optional[str] = None
    refresh_token: Optional[str] = None
    account_id: Optional[str] = None


# -------------------- Auth & Email Verification Helpers --------------------

def _serialize_user_auth(user: Optional[User], has_user: bool) -> Dict[str, Any]:
    email_cfg = load_email_settings()
    return {
        "initialized": has_user,
        "authenticated": user is not None,
        "username": user.username if user else None,
        "email": (getattr(user, "email", None) or None) if user else None,
        "email_verified": bool(getattr(user, "email_verified", False)) if user else False,
        "role": (getattr(user, "role", None) or "admin") if user else None,
        "display_name": (getattr(user, "display_name", None) or user.username) if user else None,
        "briefing_morning": bool(getattr(user, "briefing_morning", True)) if user else False,
        "briefing_evening": bool(getattr(user, "briefing_evening", True)) if user else False,
        "email_enabled": is_email_delivery_configured(email_cfg),
        "allow_email_registration": bool(email_cfg.get("allow_email_registration", True)),
        "version": VERSION,
    }


def _set_auth_cookie(response: Response, username: str) -> None:
    token = create_access_token(username)
    response.set_cookie(
        key="access_token",
        value=token,
        httponly=True,
        samesite="lax",
        max_age=ACCESS_TOKEN_EXPIRE_MINUTES * 60,
    )


def _hash_otp_code(email_addr: str, purpose: str, code: str) -> str:
    payload = f"{email_addr}:{purpose}:{code.strip()}".encode("utf-8")
    return hmac.new(SECRET_KEY.encode("utf-8"), payload, hashlib.sha256).hexdigest()


def _generate_unique_username(session, base_hint: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9_.\-]", "", (base_hint or "").strip())[:24]
    if len(clean) < 2:
        clean = "reader"
    candidate = clean
    idx = 1
    while session.query(User).filter(func.lower(User.username) == candidate.lower()).first():
        suffix = f"_{idx}"
        candidate = f"{clean[: max(1, 24 - len(suffix))]}{suffix}"
        idx += 1
    return candidate


def _issue_email_code(session, email_addr: str, purpose: str) -> str:
    now_utc = datetime.utcnow()
    one_min_ago = (now_utc - timedelta(seconds=60)).strftime("%Y-%m-%d %H:%M:%S")
    one_hour_ago = (now_utc - timedelta(hours=1)).strftime("%Y-%m-%d %H:%M:%S")

    recent = (
        session.query(EmailVerificationCode)
        .filter(
            EmailVerificationCode.email == email_addr,
            EmailVerificationCode.purpose == purpose,
            EmailVerificationCode.created_at >= one_min_ago,
        )
        .order_by(desc(EmailVerificationCode.id))
        .first()
    )
    if recent:
        raise HTTPException(status_code=429, detail="验证码发送过于频繁，请 60 秒后再试")

    hourly_count = (
        session.query(EmailVerificationCode)
        .filter(
            EmailVerificationCode.email == email_addr,
            EmailVerificationCode.created_at >= one_hour_ago,
        )
        .count()
    )
    if hourly_count >= 10:
        raise HTTPException(status_code=429, detail="该邮箱本小时验证码请求已达上限，请稍后再试")

    # Invalidate older unused codes for the same (email, purpose)
    session.query(EmailVerificationCode).filter(
        EmailVerificationCode.email == email_addr,
        EmailVerificationCode.purpose == purpose,
        EmailVerificationCode.used == False,  # noqa: E712
    ).update({"used": True})

    code = f"{secrets.randbelow(1000000):06d}"
    row = EmailVerificationCode(
        email=email_addr,
        purpose=purpose,
        code_hash=_hash_otp_code(email_addr, purpose, code),
        attempts=0,
        used=False,
        expires_at=(now_utc + timedelta(minutes=10)).strftime("%Y-%m-%d %H:%M:%S"),
        created_at=now_utc.strftime("%Y-%m-%d %H:%M:%S"),
    )
    session.add(row)
    session.commit()
    return code


def _verify_and_consume_email_code(session, email_addr: str, purpose: str, raw_code: str) -> None:
    code = re.sub(r"\s+", "", raw_code or "")
    if not re.fullmatch(r"\d{6}", code):
        raise HTTPException(status_code=400, detail="请输入 6 位数字验证码")

    row = (
        session.query(EmailVerificationCode)
        .filter(
            EmailVerificationCode.email == email_addr,
            EmailVerificationCode.purpose == purpose,
            EmailVerificationCode.used == False,  # noqa: E712
        )
        .order_by(desc(EmailVerificationCode.id))
        .first()
    )
    if not row:
        raise HTTPException(status_code=400, detail="验证码不存在或已失效，请重新获取")

    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    if row.expires_at < now_str:
        row.used = True
        session.commit()
        raise HTTPException(status_code=400, detail="验证码已过期，请重新获取")

    expected_hash = _hash_otp_code(email_addr, purpose, code)
    if not hmac.compare_digest(row.code_hash, expected_hash):
        row.attempts = int(row.attempts or 0) + 1
        if row.attempts >= 5:
            row.used = True
            session.commit()
            raise HTTPException(status_code=400, detail="验证码错误次数过多，已作废，请重新获取")
        session.commit()
        raise HTTPException(status_code=400, detail=f"验证码不正确（还可重试 {5 - row.attempts} 次）")

    row.used = True
    session.commit()


class EmailCodeSendRequest(BaseModel):
    email: str
    purpose: str = "login"  # login | register | bind | reset


class EmailCodeLoginRequest(BaseModel):
    email: str
    code: str


class EmailRegisterRequest(BaseModel):
    email: str
    code: str
    username: Optional[str] = None
    password: str = Field(..., min_length=6)
    confirm_password: str = Field(..., min_length=6)
    briefing_morning: bool = True
    briefing_evening: bool = True


class UserSubscriptionUpdate(BaseModel):
    briefing_morning: Optional[bool] = None
    briefing_evening: Optional[bool] = None
    display_name: Optional[str] = None


class AdminUserUpdate(BaseModel):
    role: Optional[str] = None
    is_disabled: Optional[bool] = None
    briefing_morning: Optional[bool] = None
    briefing_evening: Optional[bool] = None
    display_name: Optional[str] = None


class BriefingEmailSendRequest(BaseModel):
    test_email: Optional[str] = None


class EmailBindRequest(BaseModel):
    email: str
    code: str


class EmailResetPasswordRequest(BaseModel):
    email: str
    code: str
    new_password: str = Field(..., min_length=6)
    confirm_password: str = Field(..., min_length=6)


class EmailSettingsUpdate(BaseModel):
    enabled: Optional[bool] = None
    provider: Optional[str] = None
    allow_email_registration: Optional[bool] = None
    smtp_host: Optional[str] = None
    smtp_port: Optional[int] = None
    smtp_user: Optional[str] = None
    smtp_pass: Optional[str] = None
    clear_smtp_pass: bool = False
    smtp_use_ssl: Optional[bool] = None
    smtp_use_tls: Optional[bool] = None
    resend_api_key: Optional[str] = None
    clear_resend_api_key: bool = False
    from_email: Optional[str] = None
    from_name: Optional[str] = None


class EmailTestRequest(BaseModel):
    to_email: str


class BookmarkSaveRequest(BaseModel):
    item_id: str = Field(..., min_length=1, max_length=64)
    snapshot: Dict[str, Any]


# -------------------- Auth Endpoints --------------------

@api_router.get("/auth/status")
def auth_status(user: Optional[User] = Depends(get_optional_user)):
    session = get_session()
    try:
        has_user = session.query(User).count() > 0
    finally:
        session.close()
    return _serialize_user_auth(user, has_user)


@api_router.post("/auth/register")
def auth_register(payload: RegisterRequest, response: Response):
    if payload.password != payload.confirm_password:
        raise HTTPException(status_code=400, detail="两次输入的密码不一致")

    session = get_session()
    try:
        if session.query(User).count() > 0:
            raise HTTPException(status_code=403, detail="管理员账号已初始化，请直接登录或使用邮箱注册")

        user = User(
            username=payload.username.strip(),
            password=generate_password_hash(payload.password),
            role="admin",
            display_name=payload.username.strip(),
            created_at=datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S"),
        )
        session.add(user)
        session.commit()

        _set_auth_cookie(response, user.username)
        return {"success": True, **_serialize_user_auth(user, True)}
    finally:
        session.close()


@api_router.post("/auth/login")
def auth_login(payload: AuthCredentials, response: Response):
    ident = payload.username.strip()
    session = get_session()
    try:
        user = session.query(User).filter(User.username == ident).first()
        if not user and is_valid_email(ident):
            user = (
                session.query(User)
                .filter(func.lower(User.email) == normalize_email(ident))
                .first()
            )
        if not user or not check_password_hash(user.password, payload.password):
            raise HTTPException(status_code=401, detail="用户名/邮箱或密码错误")
        if getattr(user, "is_disabled", False):
            raise HTTPException(status_code=403, detail="该账号已被管理员禁用，请联系站点管理员")

        user.last_login_at = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
        if not getattr(user, "unsubscribe_token", None):
            user.unsubscribe_token = secrets.token_urlsafe(24)
        session.commit()

        _set_auth_cookie(response, user.username)
        return {"success": True, **_serialize_user_auth(user, True)}
    finally:
        session.close()


@api_router.post("/auth/email/send-code")
async def auth_send_email_code(
    payload: EmailCodeSendRequest,
    user: Optional[User] = Depends(get_optional_user),
):
    purpose = (payload.purpose or "login").strip().lower()
    if purpose not in ("login", "register", "bind", "reset"):
        raise HTTPException(status_code=400, detail="不支持的验证用途")

    email_addr = normalize_email(payload.email)
    if not is_valid_email(email_addr):
        raise HTTPException(status_code=400, detail="请输入有效的电子邮箱地址")

    email_cfg = load_email_settings()
    if not is_email_delivery_configured(email_cfg):
        raise HTTPException(
            status_code=503,
            detail="站点尚未配置邮件发信服务，请管理员前往后台「备份与安全」配置 SMTP 或 Resend",
        )

    session = get_session()
    try:
        existing = session.query(User).filter(func.lower(User.email) == email_addr).first()
        if purpose == "register":
            if not email_cfg.get("allow_email_registration", True):
                raise HTTPException(status_code=403, detail="站点当前未开放新用户邮箱注册")
            if existing:
                raise HTTPException(status_code=409, detail="该邮箱已被注册，请直接选择邮箱登录")
        elif purpose == "login":
            if not existing and not email_cfg.get("allow_email_registration", True):
                raise HTTPException(status_code=404, detail="该邮箱尚未绑定任何账号")
        elif purpose == "reset":
            if not existing:
                raise HTTPException(status_code=404, detail="未找到绑定该邮箱的账号")
        elif purpose == "bind":
            if not user:
                raise HTTPException(status_code=401, detail="请先登录后再绑定邮箱")
            if existing and existing.id != user.id:
                raise HTTPException(status_code=409, detail="该邮箱已被其他账号绑定")

        code = _issue_email_code(session, email_addr, purpose)
    finally:
        session.close()

    site = _load_site_settings()
    try:
        await send_verification_code_email(
            to_email=email_addr,
            code=code,
            purpose=purpose,
            site_title=site.get("title") or "Signal",
            site_url=WEB_SITE_URL or "",
        )
    except Exception as e:
        logger.error(f"发送邮箱验证码失败 ({email_addr}): {e}")
        raise HTTPException(status_code=502, detail=f"发送验证邮件失败: {str(e)[:160]}")

    return {"success": True, "message": "6 位验证码已发送至您的邮箱，10 分钟内有效", "cooldown": 60}


@api_router.post("/auth/email/verify-login")
def auth_email_verify_login(payload: EmailCodeLoginRequest, response: Response):
    email_addr = normalize_email(payload.email)
    if not is_valid_email(email_addr):
        raise HTTPException(status_code=400, detail="请输入有效的电子邮箱地址")

    email_cfg = load_email_settings()
    session = get_session()
    try:
        _verify_and_consume_email_code(session, email_addr, "login", payload.code)

        user = session.query(User).filter(func.lower(User.email) == email_addr).first()
        now_utc_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
        if not user:
            if not email_cfg.get("allow_email_registration", True):
                raise HTTPException(status_code=403, detail="站点当前未开放新用户邮箱注册")
            prefix = email_addr.split("@")[0]
            uname = _generate_unique_username(session, prefix)
            user = User(
                username=uname,
                password=generate_password_hash(secrets.token_urlsafe(24)),
                email=email_addr,
                email_verified=True,
                role="reader",
                display_name=prefix[:32] or uname,
                created_at=now_utc_str,
                last_login_at=now_utc_str,
                is_disabled=False,
                briefing_morning=True,
                briefing_evening=True,
                unsubscribe_token=secrets.token_urlsafe(24),
            )
            session.add(user)
            session.commit()
        else:
            if getattr(user, "is_disabled", False):
                raise HTTPException(status_code=403, detail="该账号已被管理员禁用，请联系站点管理员")
            if not user.email_verified:
                user.email_verified = True
            user.last_login_at = now_utc_str
            if not getattr(user, "unsubscribe_token", None):
                user.unsubscribe_token = secrets.token_urlsafe(24)
            session.commit()

        _set_auth_cookie(response, user.username)
        return {"success": True, **_serialize_user_auth(user, True)}
    finally:
        session.close()


@api_router.post("/auth/email/register")
def auth_email_register(payload: EmailRegisterRequest, response: Response):
    email_addr = normalize_email(payload.email)
    if not is_valid_email(email_addr):
        raise HTTPException(status_code=400, detail="请输入有效的电子邮箱地址")
    if payload.password != payload.confirm_password:
        raise HTTPException(status_code=400, detail="两次输入的密码不一致")

    email_cfg = load_email_settings()
    if not email_cfg.get("allow_email_registration", True):
        raise HTTPException(status_code=403, detail="站点当前未开放新用户邮箱注册")

    session = get_session()
    try:
        if session.query(User).filter(func.lower(User.email) == email_addr).first():
            raise HTTPException(status_code=409, detail="该邮箱已被注册，请直接登录")

        _verify_and_consume_email_code(session, email_addr, "register", payload.code)

        desired = (payload.username or "").strip() or email_addr.split("@")[0]
        uname = _generate_unique_username(session, desired)
        is_first_user = session.query(User).count() == 0
        now_utc_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
        user = User(
            username=uname,
            password=generate_password_hash(payload.password),
            email=email_addr,
            email_verified=True,
            role="admin" if is_first_user else "reader",
            display_name=(payload.username or "").strip()[:32] or uname,
            created_at=now_utc_str,
            last_login_at=now_utc_str,
            is_disabled=False,
            briefing_morning=bool(payload.briefing_morning),
            briefing_evening=bool(payload.briefing_evening),
            unsubscribe_token=secrets.token_urlsafe(24),
        )
        session.add(user)
        session.commit()

        _set_auth_cookie(response, user.username)
        return {"success": True, **_serialize_user_auth(user, True)}
    finally:
        session.close()


@api_router.post("/auth/email/bind")
def auth_email_bind(
    payload: EmailBindRequest,
    user: User = Depends(require_authenticated_user),
):
    email_addr = normalize_email(payload.email)
    if not is_valid_email(email_addr):
        raise HTTPException(status_code=400, detail="请输入有效的电子邮箱地址")

    session = get_session()
    try:
        taken = (
            session.query(User)
            .filter(func.lower(User.email) == email_addr, User.id != user.id)
            .first()
        )
        if taken:
            raise HTTPException(status_code=409, detail="该邮箱已被其他账号绑定")

        _verify_and_consume_email_code(session, email_addr, "bind", payload.code)

        db_user = session.query(User).filter(User.id == user.id).first()
        if not db_user:
            raise HTTPException(status_code=404, detail="账号不存在")
        db_user.email = email_addr
        db_user.email_verified = True
        if not getattr(db_user, "unsubscribe_token", None):
            db_user.unsubscribe_token = secrets.token_urlsafe(24)
        session.commit()
        return {"success": True, **_serialize_user_auth(db_user, True)}
    finally:
        session.close()


@api_router.post("/auth/email/reset-password")
def auth_email_reset_password(payload: EmailResetPasswordRequest):
    email_addr = normalize_email(payload.email)
    if not is_valid_email(email_addr):
        raise HTTPException(status_code=400, detail="请输入有效的电子邮箱地址")
    if payload.new_password != payload.confirm_password:
        raise HTTPException(status_code=400, detail="两次输入的新密码不一致")

    session = get_session()
    try:
        db_user = session.query(User).filter(func.lower(User.email) == email_addr).first()
        if not db_user:
            raise HTTPException(status_code=404, detail="未找到绑定该邮箱的账号")

        _verify_and_consume_email_code(session, email_addr, "reset", payload.code)

        db_user.password = generate_password_hash(payload.new_password)
        db_user.email_verified = True
        session.commit()
        return {"success": True, "message": "密码已重置，请使用新密码登录"}
    finally:
        session.close()


@api_router.post("/auth/logout")
def auth_logout(response: Response):
    response.delete_cookie("access_token")
    return {"success": True}


@api_router.post("/auth/change-password")
def auth_change_password(
    payload: ChangePasswordRequest,
    user: User = Depends(require_authenticated_user),
):
    if payload.new_password != payload.confirm_password:
        raise HTTPException(status_code=400, detail="两次输入的新密码不一致")

    session = get_session()
    try:
        db_user = session.query(User).filter(User.username == user.username).first()
        if not db_user or not check_password_hash(db_user.password, payload.current_password):
            raise HTTPException(status_code=400, detail="当前密码不正确")

        db_user.password = generate_password_hash(payload.new_password)
        session.commit()
        return {"success": True, "message": "密码修改成功"}
    finally:
        session.close()


# -------------------- Email Delivery Settings (Admin) & Cloud Bookmarks --------------------

@api_router.get("/email-settings")
def get_email_settings(user: User = Depends(require_user)):
    return serialize_email_settings_public()


@api_router.put("/email-settings")
def update_email_settings(payload: EmailSettingsUpdate, user: User = Depends(require_user)):
    patch = payload.model_dump(exclude_none=True)
    if "from_email" in patch and patch["from_email"] and not is_valid_email(patch["from_email"]):
        raise HTTPException(status_code=400, detail="发件人邮箱格式无效")
    return save_email_settings(patch)


@api_router.post("/email-settings/test")
async def test_email_delivery(payload: EmailTestRequest, user: User = Depends(require_user)):
    to_email = normalize_email(payload.to_email)
    if not is_valid_email(to_email):
        raise HTTPException(status_code=400, detail="请输入有效的测试收件邮箱")
    site = _load_site_settings()
    site_title = site.get("title") or "Signal"
    try:
        await send_email(
            to_email=to_email,
            subject=f"[{site_title}] 邮件发信连通性测试",
            html_body=(
                f"<p>您好，这是一封来自 <strong>{site_title}</strong> 的测试邮件。</p>"
                f"<p>如果您收到此邮件，说明 SMTP / Resend 发信配置已经正常工作，可以启用邮箱验证与邮箱登录功能。</p>"
            ),
            text_body=f"您好，这是一封来自 {site_title} 的测试邮件。如果您收到此邮件，说明邮件发信配置已正常工作。",
        )
        return {"success": True, "message": f"测试邮件已发送至 {to_email}"}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"发信测试失败: {str(e)[:200]}")


@api_router.get("/bookmarks")
def list_user_bookmarks(user: User = Depends(require_authenticated_user)):
    session = get_session()
    try:
        rows = (
            session.query(UserBookmark)
            .filter(UserBookmark.user_id == user.id)
            .order_by(desc(UserBookmark.id))
            .limit(200)
            .all()
        )
        items = []
        for r in rows:
            try:
                snap = json.loads(r.snapshot_json)
                if isinstance(snap, dict):
                    items.append(snap)
            except Exception:
                pass
        return {"items": items}
    finally:
        session.close()


@api_router.post("/bookmarks")
def save_user_bookmark(
    payload: BookmarkSaveRequest,
    user: User = Depends(require_authenticated_user),
):
    session = get_session()
    try:
        existing = (
            session.query(UserBookmark)
            .filter(UserBookmark.user_id == user.id, UserBookmark.item_id == payload.item_id)
            .first()
        )
        raw_json = json.dumps(payload.snapshot, ensure_ascii=False)
        if existing:
            existing.snapshot_json = raw_json
        else:
            session.add(
                UserBookmark(
                    user_id=user.id,
                    item_id=payload.item_id,
                    snapshot_json=raw_json,
                    created_at=datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S"),
                )
            )
        session.commit()
        return {"success": True}
    finally:
        session.close()


@api_router.delete("/bookmarks/{item_id}")
def delete_user_bookmark(
    item_id: str,
    user: User = Depends(require_authenticated_user),
):
    session = get_session()
    try:
        session.query(UserBookmark).filter(
            UserBookmark.user_id == user.id,
            UserBookmark.item_id == item_id,
        ).delete()
        session.commit()
        return {"success": True}
    finally:
        session.close()


# -------------------- Overview & Meta --------------------

def _audit_summary(session) -> Dict[str, int]:
    all_logs = session.query(AuditLog.status).all()
    counts: Dict[str, int] = {
        "total": len(all_logs),
        "forwarded": 0,
        "tagged_ai": 0,
        "blocked_ai": 0,
        "blocked_keyword": 0,
        "blocked_media": 0,
        "blocked_dedup": 0,
        "pending_review": 0,
        "approved": 0,
        "rejected": 0,
        "error": 0,
    }
    for (st,) in all_logs:
        if st in counts:
            counts[st] += 1
    return counts


@api_router.get("/overview")
def get_overview(user: User = Depends(require_user)):
    session = get_session()
    try:
        rules = (
            session.query(ForwardRule)
            .options(
                joinedload(ForwardRule.source_chat),
                joinedload(ForwardRule.target_chat),
                joinedload(ForwardRule.keywords),
                joinedload(ForwardRule.replace_rules),
                joinedload(ForwardRule.push_config),
                joinedload(ForwardRule.rule_syncs),
                joinedload(ForwardRule.media_extensions),
                joinedload(ForwardRule.rss_config),
            )
            .order_by(ForwardRule.id.desc())
            .all()
        )
        total_chats = session.query(Chat).count()
        total_keywords = session.query(Keyword).count()
        total_replaces = session.query(ReplaceRule).count()
        audit_stats = _audit_summary(session)

        db_path = Path("./db/forward.db")
        db_size_bytes = db_path.stat().st_size if db_path.exists() else 0

        return {
            "version": VERSION,
            "stats": {
                "total_rules": len(rules),
                "enabled_rules": sum(1 for r in rules if r.enable_rule),
                "disabled_rules": sum(1 for r in rules if not r.enable_rule),
                "total_chats": total_chats,
                "total_keywords": total_keywords,
                "total_replaces": total_replaces,
                "ai_rules": sum(1 for r in rules if r.is_ai or r.is_summary),
                "ai_filter_rules": sum(1 for r in rules if getattr(r, "enable_ai_filter", False)),
                "dedup_rules": sum(1 for r in rules if getattr(r, "enable_dedup", False)),
                "push_rules": sum(1 for r in rules if r.enable_push),
                "rss_rules": sum(1 for r in rules if r.rss_config and r.rss_config.enable_rss),
                "db_size_bytes": db_size_bytes,
            },
            "audit": audit_stats,
            "sessions": _get_session_status(),
            "ai_providers": _get_provider_status(),
            "recent_rules": [serialize_rule_summary(r) for r in rules[:6]],
        }
    finally:
        session.close()


@api_router.get("/meta")
def get_meta(user: User = Depends(require_user)):
    return {
        "version": VERSION,
        "enums": {
            "forward_modes": [
                {"value": ForwardMode.BLACKLIST.value, "label": "仅黑名单"},
                {"value": ForwardMode.WHITELIST.value, "label": "仅白名单"},
                {"value": ForwardMode.BLACKLIST_THEN_WHITELIST.value, "label": "先黑名单后白名单"},
                {"value": ForwardMode.WHITELIST_THEN_BLACKLIST.value, "label": "先白名单后黑名单"},
            ],
            "preview_modes": [
                {"value": PreviewMode.FOLLOW.value, "label": "跟随原消息"},
                {"value": PreviewMode.ON.value, "label": "开启预览"},
                {"value": PreviewMode.OFF.value, "label": "关闭预览"},
            ],
            "message_modes": [
                {"value": MessageMode.MARKDOWN.value, "label": "Markdown"},
                {"value": MessageMode.HTML.value, "label": "HTML"},
            ],
            "add_modes": [
                {"value": AddMode.BLACKLIST.value, "label": "黑名单"},
                {"value": AddMode.WHITELIST.value, "label": "白名单"},
            ],
            "handle_modes": [
                {"value": HandleMode.FORWARD.value, "label": "转发模式"},
                {"value": HandleMode.EDIT.value, "label": "编辑原消息"},
            ],
            "ai_filter_modes": [
                {"value": "block", "label": "严格拦截", "desc": "命中风险阈值时直接阻止转发"},
                {"value": "tag", "label": "打标放行", "desc": "放行转发但在顶部附加 AI 审查警示标签"},
                {"value": "review", "label": "进入待审队列", "desc": "暂缓转发，转入网页「AI 待审队列」人工决策"},
            ],
            "ai_filter_categories": [
                {"value": k, "label": v} for k, v in MODERATION_CATEGORY_LABELS.items()
            ],
        },
        "ai_models": load_ai_models("list"),
        "ai_models_by_provider": load_ai_models("dict"),
        "prompt_presets": PROMPT_PRESETS,
        "summary_times": load_summary_times(),
        "delay_times": [int(x) for x in load_delay_times() if str(x).isdigit()],
        "max_media_sizes": [int(x) for x in load_max_media_size() if str(x).isdigit()],
        "common_media_extensions": list(dict.fromkeys(load_media_extensions())),
    }


# -------------------- Chats CRUD --------------------

@api_router.get("/chats")
def list_chats(user: User = Depends(require_user)):
    session = get_session()
    try:
        chats = (
            session.query(Chat)
            .options(joinedload(Chat.source_rules), joinedload(Chat.target_rules))
            .order_by(Chat.id.asc())
            .all()
        )
        return [
            {
                "id": c.id,
                "telegram_chat_id": c.telegram_chat_id,
                "name": c.name or c.telegram_chat_id,
                "source_rule_count": len(c.source_rules or []),
                "target_rule_count": len(c.target_rules or []),
            }
            for c in chats
        ]
    finally:
        session.close()


@api_router.post("/chats", status_code=201)
def create_chat(payload: ChatCreate, user: User = Depends(require_user)):
    session = get_session()
    try:
        tid = payload.telegram_chat_id.strip()
        existing = session.query(Chat).filter(Chat.telegram_chat_id == tid).first()
        if existing:
            raise HTTPException(status_code=409, detail=f"聊天 ID {tid} 已存在")
        chat = Chat(telegram_chat_id=tid, name=(payload.name or "").strip() or tid)
        session.add(chat)
        session.commit()
        return serialize_chat(chat)
    finally:
        session.close()


@api_router.put("/chats/{chat_id}")
def update_chat(chat_id: int, payload: ChatUpdate, user: User = Depends(require_user)):
    session = get_session()
    try:
        chat = session.query(Chat).filter(Chat.id == chat_id).first()
        if not chat:
            raise HTTPException(status_code=404, detail="聊天记录不存在")
        if payload.telegram_chat_id is not None and payload.telegram_chat_id.strip():
            chat.telegram_chat_id = payload.telegram_chat_id.strip()
        if payload.name is not None:
            chat.name = payload.name.strip()
        try:
            session.commit()
        except IntegrityError:
            session.rollback()
            raise HTTPException(status_code=409, detail="该 Telegram Chat ID 已被其他记录占用")
        return serialize_chat(chat)
    finally:
        session.close()


@api_router.delete("/chats/{chat_id}")
def delete_chat(chat_id: int, user: User = Depends(require_user)):
    session = get_session()
    try:
        chat = session.query(Chat).filter(Chat.id == chat_id).first()
        if not chat:
            raise HTTPException(status_code=404, detail="聊天记录不存在")
        ref_count = (
            session.query(ForwardRule)
            .filter((ForwardRule.source_chat_id == chat_id) | (ForwardRule.target_chat_id == chat_id))
            .count()
        )
        if ref_count > 0:
            raise HTTPException(
                status_code=409,
                detail=f"该聊天正被 {ref_count} 条转发规则引用，请先删除或修改相关规则",
            )
        session.delete(chat)
        session.commit()
        return {"success": True}
    finally:
        session.close()


# -------------------- Forward Rules CRUD & Batch --------------------

@api_router.get("/rules")
def list_rules(q: Optional[str] = None, enabled: Optional[bool] = None, user: User = Depends(require_user)):
    session = get_session()
    try:
        rules = (
            session.query(ForwardRule)
            .options(
                joinedload(ForwardRule.source_chat),
                joinedload(ForwardRule.target_chat),
                joinedload(ForwardRule.keywords),
                joinedload(ForwardRule.replace_rules),
                joinedload(ForwardRule.push_config),
                joinedload(ForwardRule.rule_syncs),
                joinedload(ForwardRule.media_extensions),
                joinedload(ForwardRule.rss_config),
            )
            .order_by(ForwardRule.id.asc())
            .all()
        )
        items = [serialize_rule_summary(r) for r in rules]
        if enabled is not None:
            items = [item for item in items if item["enable_rule"] == enabled]
        if q and q.strip():
            needle = q.strip().lower()
            items = [
                item
                for item in items
                if needle in str(item["id"])
                or needle in ((item["source_chat"] or {}).get("name", "")).lower()
                or needle in ((item["source_chat"] or {}).get("telegram_chat_id", "")).lower()
                or needle in ((item["target_chat"] or {}).get("name", "")).lower()
                or needle in ((item["target_chat"] or {}).get("telegram_chat_id", "")).lower()
            ]
        return items
    finally:
        session.close()


@api_router.post("/rules/batch")
def batch_rules(payload: RuleBatchAction, user: User = Depends(require_user)):
    if not payload.rule_ids:
        return {"affected": 0}
    session = get_session()
    try:
        rules = session.query(ForwardRule).filter(ForwardRule.id.in_(payload.rule_ids)).all()
        affected = 0
        for rule in rules:
            if payload.action == "enable":
                rule.enable_rule = True
                affected += 1
            elif payload.action == "disable":
                rule.enable_rule = False
                affected += 1
            elif payload.action == "delete":
                session.query(Keyword).filter(Keyword.rule_id == rule.id).delete()
                session.query(RuleSync).filter(RuleSync.sync_rule_id == rule.id).delete()
                session.delete(rule)
                affected += 1
            else:
                raise HTTPException(status_code=400, detail=f"不支持的批量操作: {payload.action}")
        session.commit()
        return {"success": True, "affected": affected}
    finally:
        session.close()


@api_router.get("/rules/{rule_id}")
def get_rule(rule_id: int, user: User = Depends(require_user)):
    session = get_session()
    try:
        rule = _load_rule(session, rule_id)
        return serialize_rule_detail(rule)
    finally:
        session.close()


def _resolve_or_create_chat(session, chat_id: Optional[int], tg_id: Optional[str], name: Optional[str]) -> Chat:
    if chat_id is not None:
        chat = session.query(Chat).filter(Chat.id == chat_id).first()
        if not chat:
            raise HTTPException(status_code=404, detail=f"找不到聊天记录 #{chat_id}")
        return chat
    if tg_id and tg_id.strip():
        clean_tid = tg_id.strip()
        chat = session.query(Chat).filter(Chat.telegram_chat_id == clean_tid).first()
        if not chat:
            chat = Chat(telegram_chat_id=clean_tid, name=(name or "").strip() or clean_tid)
            session.add(chat)
            session.flush()
        return chat
    raise HTTPException(status_code=400, detail="请提供已有聊天 ID 或新的 Telegram Chat ID")


@api_router.post("/rules", status_code=201)
def create_rule(payload: RuleCreate, user: User = Depends(require_user)):
    session = get_session()
    try:
        src = _resolve_or_create_chat(session, payload.source_chat_id, payload.source_telegram_chat_id, payload.source_name)
        dst = _resolve_or_create_chat(session, payload.target_chat_id, payload.target_telegram_chat_id, payload.target_name)

        exists = (
            session.query(ForwardRule)
            .filter(ForwardRule.source_chat_id == src.id, ForwardRule.target_chat_id == dst.id)
            .first()
        )
        if exists:
            raise HTTPException(status_code=409, detail=f"该源聊天到目标聊天的转发规则已存在 (规则 #{exists.id})")

        rule = ForwardRule(
            source_chat_id=src.id,
            target_chat_id=dst.id,
            forward_mode=_parse_enum(ForwardMode, payload.forward_mode),
            use_bot=payload.use_bot,
            enable_rule=payload.enable_rule,
            enable_ai_filter=payload.enable_ai_filter,
            enable_dedup=payload.enable_dedup,
            sync_edit=payload.sync_edit,
            sync_edit_window_hours=max(1, min(168, int(payload.sync_edit_window_hours or 24))),
        )
        session.add(rule)
        session.flush()

        mt = MediaTypes(rule_id=rule.id)
        session.add(mt)
        session.commit()

        loaded = _load_rule(session, rule.id)
        return serialize_rule_detail(loaded)
    finally:
        session.close()


BOOLEAN_RULE_FIELDS = {
    "enable_rule",
    "use_bot",
    "is_replace",
    "is_original_link",
    "is_ufb",
    "is_delete_original",
    "is_original_sender",
    "is_original_time",
    "is_filter_user_info",
    "enable_comment_button",
    "enable_media_type_filter",
    "enable_media_size_filter",
    "is_send_over_media_size_message",
    "enable_extension_filter",
    "enable_reverse_blacklist",
    "enable_reverse_whitelist",
    "media_allow_text",
    "enable_push",
    "enable_only_push",
    "is_ai",
    "enable_ai_upload_image",
    "is_summary",
    "is_keyword_after_ai",
    "is_top_summary",
    "enable_ai_filter",
    "enable_dedup",
    "enable_delay",
    "only_rss",
    "enable_sync",
    "sync_edit",
}

STRING_RULE_FIELDS = {
    "ufb_domain",
    "ufb_item",
    "userinfo_template",
    "time_template",
    "original_link_template",
    "ai_model",
    "ai_prompt",
    "summary_time",
    "summary_prompt",
    "ai_filter_model",
    "ai_filter_mode",
    "ai_filter_prompt",
    "ai_filter_on_error",
}

INT_RULE_FIELDS = {
    "source_chat_id",
    "target_chat_id",
    "max_media_size",
    "delay_seconds",
    "ai_filter_threshold",
    "dedup_window_minutes",
    "sync_edit_window_hours",
}

ENUM_RULE_FIELDS = {
    "forward_mode": ForwardMode,
    "is_preview": PreviewMode,
    "message_mode": MessageMode,
    "add_mode": AddMode,
    "handle_mode": HandleMode,
    "extension_filter_mode": AddMode,
}


@api_router.patch("/rules/{rule_id}")
def update_rule(rule_id: int, updates: Dict[str, Any], user: User = Depends(require_user)):
    session = get_session()
    try:
        rule = _load_rule(session, rule_id)
        for key, value in updates.items():
            if key == "ai_filter_categories":
                if isinstance(value, list):
                    rule.ai_filter_categories = ",".join(str(x).strip() for x in value if str(x).strip())
                elif isinstance(value, str):
                    rule.ai_filter_categories = value.strip()
            elif key in BOOLEAN_RULE_FIELDS:
                setattr(rule, key, bool(value))
            elif key in STRING_RULE_FIELDS:
                setattr(rule, key, None if value is None else str(value))
            elif key in INT_RULE_FIELDS:
                if value is not None:
                    val = int(value)
                    if key == "ai_filter_threshold":
                        val = max(0, min(100, val))
                    elif key == "dedup_window_minutes":
                        val = max(1, min(10080, val))
                    elif key == "sync_edit_window_hours":
                        val = max(1, min(168, val))
                    setattr(rule, key, val)
            elif key in ENUM_RULE_FIELDS:
                setattr(rule, key, _parse_enum(ENUM_RULE_FIELDS[key], value))

        try:
            session.commit()
        except IntegrityError:
            session.rollback()
            raise HTTPException(status_code=409, detail="相同的源聊天与目标聊天规则已存在")

        loaded = _load_rule(session, rule_id)
        return serialize_rule_detail(loaded)
    finally:
        session.close()


@api_router.delete("/rules/{rule_id}")
def delete_rule(rule_id: int, user: User = Depends(require_user)):
    session = get_session()
    try:
        rule = session.query(ForwardRule).filter(ForwardRule.id == rule_id).first()
        if not rule:
            raise HTTPException(status_code=404, detail="规则不存在")
        session.query(Keyword).filter(Keyword.rule_id == rule_id).delete()
        session.query(RuleSync).filter(RuleSync.sync_rule_id == rule_id).delete()
        session.delete(rule)
        session.commit()
        return {"success": True}
    finally:
        session.close()


@api_router.post("/rules/{rule_id}/duplicate", status_code=201)
def duplicate_rule(rule_id: int, payload: RuleDuplicateRequest, user: User = Depends(require_user)):
    session = get_session()
    try:
        src_rule = _load_rule(session, rule_id)
        exists = (
            session.query(ForwardRule)
            .filter(
                ForwardRule.source_chat_id == payload.source_chat_id,
                ForwardRule.target_chat_id == payload.target_chat_id,
            )
            .first()
        )
        if exists:
            raise HTTPException(status_code=409, detail=f"目标组合已存在规则 #{exists.id}")

        new_rule = ForwardRule(
            source_chat_id=payload.source_chat_id,
            target_chat_id=payload.target_chat_id,
            forward_mode=src_rule.forward_mode,
            use_bot=src_rule.use_bot,
            message_mode=src_rule.message_mode,
            is_replace=src_rule.is_replace,
            is_preview=src_rule.is_preview,
            is_original_link=src_rule.is_original_link,
            is_ufb=src_rule.is_ufb,
            ufb_domain=src_rule.ufb_domain,
            ufb_item=src_rule.ufb_item,
            is_delete_original=src_rule.is_delete_original,
            is_original_sender=src_rule.is_original_sender,
            userinfo_template=src_rule.userinfo_template,
            time_template=src_rule.time_template,
            original_link_template=src_rule.original_link_template,
            is_original_time=src_rule.is_original_time,
            add_mode=src_rule.add_mode,
            enable_rule=src_rule.enable_rule,
            is_filter_user_info=src_rule.is_filter_user_info,
            handle_mode=src_rule.handle_mode,
            enable_comment_button=src_rule.enable_comment_button,
            enable_media_type_filter=src_rule.enable_media_type_filter,
            enable_media_size_filter=src_rule.enable_media_size_filter,
            max_media_size=src_rule.max_media_size,
            is_send_over_media_size_message=src_rule.is_send_over_media_size_message,
            enable_extension_filter=src_rule.enable_extension_filter,
            extension_filter_mode=src_rule.extension_filter_mode,
            enable_reverse_blacklist=src_rule.enable_reverse_blacklist,
            enable_reverse_whitelist=src_rule.enable_reverse_whitelist,
            media_allow_text=src_rule.media_allow_text,
            enable_push=src_rule.enable_push,
            enable_only_push=src_rule.enable_only_push,
            is_ai=src_rule.is_ai,
            ai_model=src_rule.ai_model,
            ai_prompt=src_rule.ai_prompt,
            enable_ai_upload_image=src_rule.enable_ai_upload_image,
            is_summary=src_rule.is_summary,
            summary_time=src_rule.summary_time,
            summary_prompt=src_rule.summary_prompt,
            is_keyword_after_ai=src_rule.is_keyword_after_ai,
            is_top_summary=src_rule.is_top_summary,
            enable_ai_filter=getattr(src_rule, "enable_ai_filter", False),
            ai_filter_model=getattr(src_rule, "ai_filter_model", None),
            ai_filter_mode=getattr(src_rule, "ai_filter_mode", "block"),
            ai_filter_categories=getattr(src_rule, "ai_filter_categories", "ads,spam,nsfw,scam"),
            ai_filter_prompt=getattr(src_rule, "ai_filter_prompt", None),
            ai_filter_threshold=getattr(src_rule, "ai_filter_threshold", 70),
            ai_filter_on_error=getattr(src_rule, "ai_filter_on_error", "allow"),
            enable_dedup=getattr(src_rule, "enable_dedup", False),
            dedup_window_minutes=getattr(src_rule, "dedup_window_minutes", 60),
            enable_delay=src_rule.enable_delay,
            delay_seconds=src_rule.delay_seconds,
            only_rss=src_rule.only_rss,
            enable_sync=False,
        )
        session.add(new_rule)
        session.flush()

        for kw in src_rule.keywords or []:
            session.add(
                Keyword(
                    rule_id=new_rule.id,
                    keyword=kw.keyword,
                    is_regex=kw.is_regex,
                    is_blacklist=kw.is_blacklist,
                )
            )
        for rep in src_rule.replace_rules or []:
            session.add(ReplaceRule(rule_id=new_rule.id, pattern=rep.pattern, content=rep.content))
        if src_rule.media_types:
            mt = src_rule.media_types
            session.add(
                MediaTypes(
                    rule_id=new_rule.id,
                    photo=mt.photo,
                    document=mt.document,
                    video=mt.video,
                    audio=mt.audio,
                    voice=mt.voice,
                )
            )
        for ext in src_rule.media_extensions or []:
            session.add(MediaExtensions(rule_id=new_rule.id, extension=ext.extension))

        session.commit()
        return serialize_rule_detail(_load_rule(session, new_rule.id))
    finally:
        session.close()


# -------------------- Rule Sandbox / Dry-Run Simulator --------------------

def _match_keywords(text: str, keywords: List[Keyword]) -> List[str]:
    matched = []
    for kw in keywords:
        pat = kw.keyword or ""
        if not pat:
            continue
        if kw.is_regex:
            try:
                if re.search(pat, text, flags=re.IGNORECASE):
                    matched.append(f"[正则] {pat}")
            except re.error:
                continue
        else:
            if pat.lower() in text.lower():
                matched.append(pat)
    return matched


def _heuristic_moderation(text: str, categories: List[str], threshold: int) -> Dict[str, Any]:
    """当未配置真实 AI API Key 时，在沙盒中提供启发式本地模拟审查"""
    lowered = text.lower()
    score = 10
    hit_cat = "clean"
    reasons = []
    ad_signals = ["优惠券", "返利", "加微信", "加v", "限时特价", "广告", "推广", "招代理", "私聊领取", "promo", "discount"]
    scam_signals = ["博彩", "刷单", "日赚", "稳赚", "兼职高薪", "色情", "裸聊", "casino"]
    if "scam" in categories or "nsfw" in categories:
        hits = [w for w in scam_signals if w in lowered]
        if hits:
            score = max(score, 88)
            hit_cat = "scam"
            reasons.append(f"命中高风险词: {', '.join(hits[:3])}")
    if "ads" in categories or "spam" in categories:
        hits = [w for w in ad_signals if w in lowered]
        if hits:
            score = max(score, 78)
            hit_cat = "ads" if hit_cat == "clean" else hit_cat
            reasons.append(f"疑似营销推广词: {', '.join(hits[:3])}")
    return {
        "allow": score < threshold,
        "score": score,
        "category": hit_cat,
        "reason": "；".join(reasons) if reasons else "未发现明显违规特征（本地启发式模拟，配置 AI Key 后将调用真实大模型）",
        "model": "heuristic-fallback",
        "triggered": score >= threshold,
        "simulated": True,
    }


@api_router.post("/rules/{rule_id}/test")
async def test_rule_sandbox(rule_id: int, payload: RuleSandboxTestRequest, user: User = Depends(require_user)):
    session = get_session()
    try:
        rule = _load_rule(session, rule_id)
        text = payload.message_text
        steps: List[Dict[str, Any]] = []
        will_forward = True
        final_status = "forwarded"
        ai_result: Optional[Dict[str, Any]] = None

        # Step 1: Keyword Filter
        black_kws = [k for k in (rule.keywords or []) if k.is_blacklist]
        white_kws = [k for k in (rule.keywords or []) if not k.is_blacklist]
        black_hits = _match_keywords(text, black_kws)
        white_hits = _match_keywords(text, white_kws)

        mode = _enum_val(rule.forward_mode)
        kw_pass = True
        kw_detail = "通过关键词检查"

        if mode == ForwardMode.BLACKLIST.value:
            hit = len(black_hits) > 0
            kw_pass = hit if rule.enable_reverse_blacklist else (not hit)
            kw_detail = f"命中黑名单: {', '.join(black_hits)}" if hit else "未命中黑名单"
        elif mode == ForwardMode.WHITELIST.value:
            hit = len(white_hits) > 0
            kw_pass = (not hit) if rule.enable_reverse_whitelist else hit
            kw_detail = f"命中白名单: {', '.join(white_hits)}" if hit else "未命中任何白名单关键词"
        elif mode == ForwardMode.BLACKLIST_THEN_WHITELIST.value:
            if black_hits and not rule.enable_reverse_blacklist:
                kw_pass = False
                kw_detail = f"被黑名单拦截: {', '.join(black_hits)}"
            elif white_kws and not white_hits:
                kw_pass = False
                kw_detail = "通过黑名单但未命中白名单"
            else:
                kw_detail = "依次通过黑名单与白名单"
        elif mode == ForwardMode.WHITELIST_THEN_BLACKLIST.value:
            if white_kws and not white_hits:
                kw_pass = False
                kw_detail = "未命中白名单"
            elif black_hits:
                kw_pass = False
                kw_detail = f"命中白名单但被黑名单拦截: {', '.join(black_hits)}"
            else:
                kw_detail = "依次通过白名单与黑名单"

        steps.append(
            {
                "stage": "关键词过滤 (KeywordFilter)",
                "passed": kw_pass,
                "detail": kw_detail,
                "matches": black_hits + white_hits,
            }
        )
        if not kw_pass:
            will_forward = False
            final_status = "blocked_keyword"

        # Step 2: Replace Rules
        transformed = text
        applied_replaces = []
        if will_forward and rule.is_replace and rule.replace_rules:
            for rep in rule.replace_rules:
                try:
                    new_text, count = re.subn(rep.pattern, rep.content or "", transformed)
                    if count > 0:
                        applied_replaces.append(f"{rep.pattern} → {rep.content or '(删除)'} (×{count})")
                        transformed = new_text
                except re.error as err:
                    applied_replaces.append(f"正则语法错误 {rep.pattern}: {err}")
            steps.append(
                {
                    "stage": "内容替换 (ReplaceFilter)",
                    "passed": True,
                    "detail": f"执行了 {len(applied_replaces)} 处替换" if applied_replaces else "无命中替换项",
                    "matches": applied_replaces,
                }
            )
        elif will_forward:
            steps.append(
                {
                    "stage": "内容替换 (ReplaceFilter)",
                    "passed": True,
                    "detail": "未启用替换或无替换规则",
                    "matches": [],
                }
            )

        # Step 3: AI Moderation
        if will_forward and getattr(rule, "enable_ai_filter", False) and payload.run_ai_moderation:
            cats = parse_categories(getattr(rule, "ai_filter_categories", "ads,spam,nsfw,scam"))
            threshold = int(getattr(rule, "ai_filter_threshold", 70) or 70)
            ai_mode = getattr(rule, "ai_filter_mode", "block") or "block"
            model_name = (
                (getattr(rule, "ai_filter_model", None) or "").strip()
                or (rule.ai_model or "").strip()
                or get_effective_default_model()
            )
            custom_prompt = getattr(rule, "ai_filter_prompt", "") or ""
            try:
                ai_result = await evaluate_content_with_ai(
                    message_text=transformed,
                    model_name=model_name,
                    categories=cats,
                    custom_prompt=custom_prompt,
                    threshold=threshold,
                )
                ai_result["simulated"] = False
            except Exception as exc:
                logger.info(f"沙盒真实 AI 调用不可用，回退启发式模拟: {exc}")
                ai_result = _heuristic_moderation(transformed, cats, threshold)
                ai_result["fallback_notice"] = str(exc)

            triggered = bool(ai_result["triggered"])
            cat_label = MODERATION_CATEGORY_LABELS.get(ai_result["category"], ai_result["category"])
            if not triggered:
                steps.append(
                    {
                        "stage": "AI 内容审查 (AIModerationFilter)",
                        "passed": True,
                        "detail": f"审查通过 · 风险分 {ai_result['score']}/{threshold} · {ai_result['reason']}",
                        "matches": [f"模型: {ai_result['model']}"],
                    }
                )
            elif ai_mode == "tag":
                transformed = f"⚠️ [AI审查 · {cat_label} · 风险{ai_result['score']}] {ai_result['reason']}\n\n{transformed}"
                final_status = "tagged_ai"
                steps.append(
                    {
                        "stage": "AI 内容审查 (AIModerationFilter)",
                        "passed": True,
                        "detail": f"触发打标放行 · 风险分 {ai_result['score']}/{threshold} · {cat_label}",
                        "matches": [ai_result["reason"]],
                    }
                )
            elif ai_mode == "review":
                will_forward = False
                final_status = "pending_review"
                steps.append(
                    {
                        "stage": "AI 内容审查 (AIModerationFilter)",
                        "passed": False,
                        "detail": f"转入人工待审队列 · 风险分 {ai_result['score']}/{threshold} · {cat_label}",
                        "matches": [ai_result["reason"]],
                    }
                )
            else:
                will_forward = False
                final_status = "blocked_ai"
                steps.append(
                    {
                        "stage": "AI 内容审查 (AIModerationFilter)",
                        "passed": False,
                        "detail": f"AI 严格拦截 · 风险分 {ai_result['score']}/{threshold} · {cat_label}",
                        "matches": [ai_result["reason"]],
                    }
                )
        elif will_forward:
            steps.append(
                {
                    "stage": "AI 内容审查 (AIModerationFilter)",
                    "passed": True,
                    "detail": "该规则未开启 AI 内容审查",
                    "matches": [],
                }
            )

        if payload.save_to_audit:
            log = AuditLog(
                rule_id=rule.id,
                source_chat_name=rule.source_chat.name if rule.source_chat else str(rule.source_chat_id),
                target_chat_name=rule.target_chat.name if rule.target_chat else str(rule.target_chat_id),
                created_at=datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S"),
                status=final_status,
                filter_stage="SandboxTest",
                original_text=text[:4000],
                processed_text=transformed[:4000],
                ai_score=ai_result.get("score") if ai_result else None,
                ai_category=ai_result.get("category") if ai_result else None,
                ai_reason=ai_result.get("reason") if ai_result else None,
            )
            session.add(log)
            session.commit()

        return {
            "rule_id": rule.id,
            "will_forward": will_forward,
            "final_status": final_status,
            "original_text": text,
            "output_text": transformed,
            "ai_result": ai_result,
            "steps": steps,
        }
    finally:
        session.close()


# -------------------- Audit Logs & AI Review Queue --------------------

@api_router.get("/logs")
def list_audit_logs(
    status_filter: Optional[str] = None,
    rule_id: Optional[int] = None,
    q: Optional[str] = None,
    page: int = 1,
    page_size: int = 30,
    user: User = Depends(require_user),
):
    session = get_session()
    try:
        query = session.query(AuditLog)
        if status_filter and status_filter != "all":
            query = query.filter(AuditLog.status == status_filter)
        if rule_id is not None:
            query = query.filter(AuditLog.rule_id == rule_id)
        if q and q.strip():
            like = f"%{q.strip()}%"
            query = query.filter(
                (AuditLog.original_text.ilike(like))
                | (AuditLog.ai_reason.ilike(like))
                | (AuditLog.source_chat_name.ilike(like))
                | (AuditLog.target_chat_name.ilike(like))
            )

        total = query.count()
        page = max(1, page)
        page_size = max(1, min(100, page_size))
        rows = (
            query.order_by(desc(AuditLog.id))
            .offset((page - 1) * page_size)
            .limit(page_size)
            .all()
        )
        return {
            "items": [serialize_audit_log(r) for r in rows],
            "total": total,
            "page": page,
            "page_size": page_size,
            "summary": _audit_summary(session),
        }
    finally:
        session.close()


@api_router.post("/logs/{log_id}/decision")
def decide_audit_log(log_id: int, payload: AuditDecisionRequest, user: User = Depends(require_user)):
    session = get_session()
    try:
        log = session.query(AuditLog).filter(AuditLog.id == log_id).first()
        if not log:
            raise HTTPException(status_code=404, detail="审计记录不存在")
        if payload.action == "approve":
            log.status = "approved"
        elif payload.action == "reject":
            log.status = "rejected"
        else:
            raise HTTPException(status_code=400, detail="无效操作，仅支持 approve / reject")
        session.commit()
        return serialize_audit_log(log)
    finally:
        session.close()


@api_router.delete("/logs")
def clear_audit_logs(status_filter: Optional[str] = None, user: User = Depends(require_user)):
    session = get_session()
    try:
        q = session.query(AuditLog)
        if status_filter and status_filter != "all":
            q = q.filter(AuditLog.status == status_filter)
        deleted = q.delete()
        session.commit()
        return {"deleted": deleted}
    finally:
        session.close()


# -------------------- AI Models Config & System Status/Logs --------------------

@api_router.get("/ai-config")
def get_ai_config(user: User = Depends(require_user)):
    return {
        "default_model": get_effective_default_model(),
        "default_ai_prompt": DEFAULT_AI_PROMPT,
        "default_summary_prompt": DEFAULT_SUMMARY_PROMPT,
        "providers": _get_provider_status(),
        "openai_oauth": get_oauth_status(),
        "models_by_provider": load_ai_models("dict"),
        "prompt_presets": PROMPT_PRESETS,
    }


@api_router.put("/ai-config/default-model")
def update_default_model(payload: DefaultModelUpdateRequest, user: User = Depends(require_user)):
    model = set_default_model(payload.default_model)
    return {"success": True, "default_model": model}


@api_router.put("/ai-config/providers/{provider_id}")
def save_ai_provider_config(provider_id: str, payload: AIProviderUpdateRequest, user: User = Depends(require_user)):
    try:
        updated = update_provider_config(
            provider_id=provider_id,
            api_key=payload.api_key,
            clear_api_key=payload.clear_api_key,
            base_url=payload.base_url,
            auth_mode=payload.auth_mode,
            enabled=payload.enabled,
            extra_headers=payload.extra_headers,
            name=payload.name,
            description=payload.description,
        )
        return {"success": True, "provider": updated}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@api_router.post("/ai-config/providers", status_code=201)
def add_custom_ai_provider(payload: AICustomProviderCreate, user: User = Depends(require_user)):
    try:
        created = create_custom_provider(
            provider_id=payload.id,
            name=payload.name,
            base_url=payload.base_url,
            api_key=payload.api_key,
            protocol=payload.protocol,
            description=payload.description,
            models=payload.models,
        )
        return {"success": True, "provider": created, "models_by_provider": load_ai_models("dict")}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@api_router.delete("/ai-config/providers/{provider_id}")
def remove_custom_ai_provider(provider_id: str, user: User = Depends(require_user)):
    try:
        delete_custom_provider(provider_id)
        return {"success": True}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@api_router.post("/ai-config/providers/{provider_id}/test")
async def test_ai_provider_connection(
    provider_id: str,
    payload: Optional[AIProviderTestRequest] = None,
    user: User = Depends(require_user),
):
    cfg = get_effective_provider_config(provider_id)
    started = time.perf_counter()

    try:
        # 1. OpenAI OAuth mode (auto-probe compatible ChatGPT/Codex models across Plus/ProLite/Pro)
        if cfg["id"] == "openai_oauth" or cfg.get("auth_mode") == "oauth":
            from ai.openai_oauth_provider import OpenAIOAuthProvider

            if payload and payload.model and payload.model.strip():
                candidates = [payload.model.strip()]
            else:
                candidates = [
                    "gpt-5.1-codex-mini",
                    "gpt-5.1-codex",
                    "gpt-5.2-codex",
                    "gpt-5-codex",
                    "gpt-5",
                    "gpt-5.3-codex",
                ]

            last_err = ""
            for test_model in candidates:
                oauth_provider = OpenAIOAuthProvider(default_model=test_model)
                reply = await oauth_provider.process_message(
                    message="Reply with exactly: OK",
                    prompt="You are a health check responder. Reply with OK.",
                    model=test_model,
                )
                if not reply.startswith("AI处理失败"):
                    elapsed_ms = int((time.perf_counter() - started) * 1000)
                    return {
                        "ok": True,
                        "latency_ms": elapsed_ms,
                        "message": f"OpenAI OAuth 连通正常 ({test_model})，返回: {reply[:60]}",
                    }
                last_err = reply
                # Stop probing early on auth/network errors rather than unsupported-model 400s
                if "返回 400" not in reply and "not supported" not in reply.lower():
                    break

            elapsed_ms = int((time.perf_counter() - started) * 1000)
            return {"ok": False, "latency_ms": elapsed_ms, "message": last_err}

        api_key = (cfg.get("api_key") or "").strip()
        if not api_key and not cfg.get("allow_empty_key"):
            return {"ok": False, "latency_ms": 0, "message": "未配置 API Key，请先填写并保存"}

        base_url = (cfg.get("base_url") or cfg.get("default_base_url") or "").strip().rstrip("/")
        extra_headers = dict(cfg.get("extra_headers") or {})

        async with httpx.AsyncClient(timeout=15.0) as client:
            # 2. Anthropic native protocol
            if cfg.get("protocol") == "anthropic":
                url = f"{base_url or 'https://api.anthropic.com'}/v1/models"
                headers = {
                    "x-api-key": api_key,
                    "anthropic-version": "2023-06-01",
                    **extra_headers,
                }
                resp = await client.get(url, headers=headers)
            # 3. Gemini native SDK URL (when custom OpenAI base_url is not set)
            elif cfg.get("protocol") == "gemini" and not cfg.get("base_url"):
                url = f"https://generativelanguage.googleapis.com/v1beta/models?key={api_key}"
                resp = await client.get(url, headers=extra_headers)
            # 4. OpenAI / OpenAI-compatible protocol
            else:
                if not base_url:
                    return {"ok": False, "latency_ms": 0, "message": "请先填写有效的 API Base URL"}
                url = f"{base_url}/models"
                headers = {
                    "Authorization": f"Bearer {api_key or 'ollama'}",
                    **extra_headers,
                }
                resp = await client.get(url, headers=headers)

        elapsed_ms = int((time.perf_counter() - started) * 1000)
        if resp.status_code < 400:
            model_count = 0
            try:
                j = resp.json()
                if isinstance(j.get("data"), list):
                    model_count = len(j["data"])
                elif isinstance(j.get("models"), list):
                    model_count = len(j["models"])
            except Exception:
                pass
            suffix = f"（检测到 {model_count} 个可用模型）" if model_count else ""
            return {
                "ok": True,
                "latency_ms": elapsed_ms,
                "status_code": resp.status_code,
                "message": f"连接成功{suffix}",
            }

        return {
            "ok": False,
            "latency_ms": elapsed_ms,
            "status_code": resp.status_code,
            "message": f"接口返回 HTTP {resp.status_code}: {resp.text[:220]}",
        }
    except Exception as e:
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        return {"ok": False, "latency_ms": elapsed_ms, "message": f"连接失败: {e}"}


@api_router.post("/ai-config/providers/{provider_id}/fetch-models")
async def fetch_provider_remote_models(
    provider_id: str,
    payload: Optional[AIProviderFetchModelsRequest] = None,
    user: User = Depends(require_user),
):
    cfg = get_effective_provider_config(provider_id)
    if cfg["id"] == "openai_oauth":
        models = list(cfg.get("default_models") or ["gpt-5.3-codex", "gpt-5.2-codex", "gpt-5.1-codex-mini", "gpt-5.1", "gpt-5"])
        return {"success": True, "models": models, "synced": False}

    api_key = (cfg.get("api_key") or "").strip()
    if not api_key and not cfg.get("allow_empty_key"):
        raise HTTPException(status_code=400, detail="请先配置该服务商的 API Key")

    base_url = (cfg.get("base_url") or cfg.get("default_base_url") or "").strip().rstrip("/")
    extra_headers = dict(cfg.get("extra_headers") or {})

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            if cfg.get("protocol") == "anthropic":
                resp = await client.get(
                    f"{base_url or 'https://api.anthropic.com'}/v1/models",
                    headers={"x-api-key": api_key, "anthropic-version": "2023-06-01", **extra_headers},
                )
            elif cfg.get("protocol") == "gemini" and not cfg.get("base_url"):
                resp = await client.get(
                    f"https://generativelanguage.googleapis.com/v1beta/models?key={api_key}",
                    headers=extra_headers,
                )
            else:
                if not base_url:
                    raise HTTPException(status_code=400, detail="请先填写 Base URL")
                resp = await client.get(
                    f"{base_url}/models",
                    headers={"Authorization": f"Bearer {api_key or 'ollama'}", **extra_headers},
                )

        if resp.status_code >= 400:
            raise HTTPException(status_code=resp.status_code, detail=f"拉取模型列表失败: {resp.text[:200]}")

        data = resp.json()
        models: List[str] = []
        if isinstance(data.get("data"), list):
            for item in data["data"]:
                mid = str(item.get("id") or "").strip()
                if mid and mid not in models:
                    models.append(mid)
        elif isinstance(data.get("models"), list):
            for item in data["models"]:
                mid = str(item.get("name") or item.get("id") or "").strip()
                if mid.startswith("models/"):
                    mid = mid[len("models/"):]
                if mid and mid not in models:
                    models.append(mid)

        models = sorted(models)[:200]
        synced = False
        if payload and payload.sync_to_catalog and models:
            config_dir = Path("./config")
            config_dir.mkdir(parents=True, exist_ok=True)
            models_path = config_dir / "ai_models.json"
            catalog = load_ai_models("dict")
            catalog[provider_id] = models
            models_path.write_text(json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8")
            synced = True

        return {"success": True, "models": models, "synced": synced}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"拉取模型失败: {e}")


# -------------------- OpenAI OAuth 2.0 Endpoints --------------------

@api_router.get("/ai-config/openai-oauth/status")
def openai_oauth_status(user: User = Depends(require_user)):
    return get_oauth_status()


@api_router.post("/ai-config/openai-oauth/pkce/start")
def openai_oauth_pkce_start(payload: Optional[OpenAIPKCEStartRequest] = None, user: User = Depends(require_user)):
    return start_pkce_auth(
        client_id=(payload.client_id if payload and payload.client_id else None) or "",
        redirect_uri=(payload.redirect_uri if payload and payload.redirect_uri else None) or "",
    )


@api_router.post("/ai-config/openai-oauth/pkce/exchange")
async def openai_oauth_pkce_exchange(payload: OpenAIPKCEExchangeRequest, user: User = Depends(require_user)):
    try:
        status = await exchange_pkce_callback(payload.callback_input, payload.state)
        return {"success": True, "oauth": status}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"OAuth 换取 Token 失败: {e}")


@api_router.post("/ai-config/openai-oauth/device/start")
async def openai_oauth_device_start(payload: Optional[OpenAIDeviceStartRequest] = None, user: User = Depends(require_user)):
    try:
        return await start_device_auth(client_id=(payload.client_id if payload and payload.client_id else None) or "")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"发起设备码登录失败: {e}")


@api_router.post("/ai-config/openai-oauth/device/poll")
async def openai_oauth_device_poll(payload: OpenAIDevicePollRequest, user: User = Depends(require_user)):
    try:
        return await poll_device_auth(
            device_auth_id=payload.device_auth_id,
            user_code=payload.user_code,
            client_id=payload.client_id or "",
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"设备码轮询异常: {e}")


@api_router.post("/ai-config/openai-oauth/import")
def openai_oauth_import(payload: OpenAIOAuthImportRequest, user: User = Depends(require_user)):
    try:
        status = import_oauth_credentials(
            raw_json=payload.raw_json,
            access_token=payload.access_token,
            refresh_token=payload.refresh_token,
            account_id=payload.account_id,
        )
        return {"success": True, "oauth": status}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@api_router.post("/ai-config/openai-oauth/refresh")
async def openai_oauth_refresh(user: User = Depends(require_user)):
    try:
        status = await refresh_oauth_token()
        return {"success": True, "oauth": status}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"刷新 Token 失败: {e}")


@api_router.post("/ai-config/openai-oauth/logout")
def openai_oauth_logout(user: User = Depends(require_user)):
    status = clear_oauth_tokens()
    return {"success": True, "oauth": status}


@api_router.put("/ai-config/models")
def update_ai_models_config(payload: AIModelsConfigUpdate, user: User = Depends(require_user)):
    config_dir = Path("./config")
    config_dir.mkdir(parents=True, exist_ok=True)
    models_path = config_dir / "ai_models.json"
    cleaned: Dict[str, List[str]] = {}
    for provider, models in payload.models_by_provider.items():
        p = provider.strip()
        if not p:
            continue
        cleaned[p] = [m.strip() for m in models if m and m.strip()]
    models_path.write_text(json.dumps(cleaned, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"success": True, "models_by_provider": cleaned}


@api_router.get("/system/status")
def get_system_status(user: User = Depends(require_user)):
    db_path = Path("./db/forward.db")
    log_path = Path("./logs/telegram_forwarder.log")
    return {
        "version": VERSION,
        "timezone": DEFAULT_TIMEZONE,
        "web_enabled": os.getenv("WEB_ENABLED", "true").lower() == "true",
        "rss_enabled": os.getenv("RSS_ENABLED", "").lower() == "true",
        "ufb_enabled": os.getenv("UFB_ENABLED", "").lower() == "true",
        "sessions": _get_session_status(),
        "providers": _get_provider_status(),
        "db_size_bytes": db_path.stat().st_size if db_path.exists() else 0,
        "log_size_bytes": log_path.stat().st_size if log_path.exists() else 0,
        "r2_storage": get_r2_storage_info(),
    }


@api_router.post("/system/retention-cleanup")
async def trigger_retention_cleanup(user: User = Depends(require_user)):
    from scheduler.retention_scheduler import run_retention_cleanup_once

    stats = await run_retention_cleanup_once()
    return {"success": True, "stats": stats}


@api_router.get("/system/logs")
def get_system_logs(lines: int = 120, level: Optional[str] = None, q: Optional[str] = None, user: User = Depends(require_user)):
    log_path = Path("./logs/telegram_forwarder.log")
    if not log_path.exists():
        return {"exists": False, "lines": [], "path": str(log_path)}
    lines = max(20, min(500, lines))
    try:
        raw_lines = log_path.read_text(encoding="utf-8", errors="replace").splitlines()
        sliced = raw_lines[-lines:]
        if level and level.upper() in ("INFO", "WARNING", "ERROR", "DEBUG"):
            lvl = f" - {level.upper()} - "
            sliced = [ln for ln in sliced if lvl in ln or level.upper() in ln]
        if q and q.strip():
            needle = q.strip().lower()
            sliced = [ln for ln in sliced if needle in ln.lower()]
        return {"exists": True, "lines": sliced, "total_lines": len(raw_lines), "path": str(log_path)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"读取系统日志失败: {e}")


# -------------------- Keywords --------------------

@api_router.post("/rules/{rule_id}/keywords")
def add_keywords(rule_id: int, payload: KeywordBatchCreate, user: User = Depends(require_user)):
    session = get_session()
    try:
        _load_rule(session, rule_id)
        added = 0
        skipped = 0
        for raw in payload.keywords:
            kw = raw.strip()
            if not kw:
                continue
            exists = (
                session.query(Keyword)
                .filter(
                    Keyword.rule_id == rule_id,
                    Keyword.keyword == kw,
                    Keyword.is_regex == payload.is_regex,
                    Keyword.is_blacklist == payload.is_blacklist,
                )
                .first()
            )
            if exists:
                skipped += 1
                continue
            session.add(
                Keyword(
                    rule_id=rule_id,
                    keyword=kw,
                    is_regex=payload.is_regex,
                    is_blacklist=payload.is_blacklist,
                )
            )
            added += 1
        session.commit()
        return {"added": added, "skipped": skipped, "rule": serialize_rule_detail(_load_rule(session, rule_id))}
    finally:
        session.close()


@api_router.delete("/rules/{rule_id}/keywords/{kw_id}")
def delete_keyword(rule_id: int, kw_id: int, user: User = Depends(require_user)):
    session = get_session()
    try:
        kw = session.query(Keyword).filter(Keyword.id == kw_id, Keyword.rule_id == rule_id).first()
        if not kw:
            raise HTTPException(status_code=404, detail="关键词不存在")
        session.delete(kw)
        session.commit()
        return {"success": True}
    finally:
        session.close()


@api_router.delete("/rules/{rule_id}/keywords")
def clear_keywords(rule_id: int, is_blacklist: Optional[bool] = None, user: User = Depends(require_user)):
    session = get_session()
    try:
        q = session.query(Keyword).filter(Keyword.rule_id == rule_id)
        if is_blacklist is not None:
            q = q.filter(Keyword.is_blacklist == is_blacklist)
        deleted = q.delete()
        session.commit()
        return {"deleted": deleted}
    finally:
        session.close()


# -------------------- Replace Rules --------------------

@api_router.post("/rules/{rule_id}/replaces", status_code=201)
def add_replace_rule(rule_id: int, payload: ReplaceRuleCreate, user: User = Depends(require_user)):
    session = get_session()
    try:
        _load_rule(session, rule_id)
        rep = ReplaceRule(rule_id=rule_id, pattern=payload.pattern, content=payload.content)
        session.add(rep)
        try:
            session.commit()
        except IntegrityError:
            session.rollback()
            raise HTTPException(status_code=409, detail="相同的替换规则已存在")
        return {"id": rep.id, "pattern": rep.pattern, "content": rep.content or ""}
    finally:
        session.close()


@api_router.delete("/rules/{rule_id}/replaces/{rep_id}")
def delete_replace_rule(rule_id: int, rep_id: int, user: User = Depends(require_user)):
    session = get_session()
    try:
        rep = session.query(ReplaceRule).filter(ReplaceRule.id == rep_id, ReplaceRule.rule_id == rule_id).first()
        if not rep:
            raise HTTPException(status_code=404, detail="替换规则不存在")
        session.delete(rep)
        session.commit()
        return {"success": True}
    finally:
        session.close()


# -------------------- Media Types & Extensions --------------------

@api_router.put("/rules/{rule_id}/media-types")
def update_media_types(rule_id: int, payload: MediaTypesUpdate, user: User = Depends(require_user)):
    session = get_session()
    try:
        _load_rule(session, rule_id)
        mt = session.query(MediaTypes).filter(MediaTypes.rule_id == rule_id).first()
        if not mt:
            mt = MediaTypes(rule_id=rule_id)
            session.add(mt)
        mt.photo = payload.photo
        mt.document = payload.document
        mt.video = payload.video
        mt.audio = payload.audio
        mt.voice = payload.voice
        session.commit()
        return {
            "photo": bool(mt.photo),
            "document": bool(mt.document),
            "video": bool(mt.video),
            "audio": bool(mt.audio),
            "voice": bool(mt.voice),
        }
    finally:
        session.close()


@api_router.post("/rules/{rule_id}/media-extensions")
def add_media_extensions(rule_id: int, payload: MediaExtensionBatchCreate, user: User = Depends(require_user)):
    session = get_session()
    try:
        _load_rule(session, rule_id)
        added = 0
        for raw in payload.extensions:
            ext = raw.strip().lstrip(".").lower()
            if not ext:
                continue
            exists = (
                session.query(MediaExtensions)
                .filter(MediaExtensions.rule_id == rule_id, MediaExtensions.extension == ext)
                .first()
            )
            if not exists:
                session.add(MediaExtensions(rule_id=rule_id, extension=ext))
                added += 1
        session.commit()
        return {"added": added, "rule": serialize_rule_detail(_load_rule(session, rule_id))}
    finally:
        session.close()


@api_router.delete("/rules/{rule_id}/media-extensions/{ext_id}")
def delete_media_extension(rule_id: int, ext_id: int, user: User = Depends(require_user)):
    session = get_session()
    try:
        ext = session.query(MediaExtensions).filter(MediaExtensions.id == ext_id, MediaExtensions.rule_id == rule_id).first()
        if not ext:
            raise HTTPException(status_code=404, detail="扩展名记录不存在")
        session.delete(ext)
        session.commit()
        return {"success": True}
    finally:
        session.close()


# -------------------- Push Configs --------------------

@api_router.post("/rules/{rule_id}/push-configs", status_code=201)
def add_push_config(rule_id: int, payload: PushConfigCreate, user: User = Depends(require_user)):
    session = get_session()
    try:
        _load_rule(session, rule_id)
        pc = PushConfig(
            rule_id=rule_id,
            push_channel=payload.push_channel.strip(),
            enable_push_channel=payload.enable_push_channel,
            media_send_mode=payload.media_send_mode if payload.media_send_mode in ("Single", "Multiple") else "Single",
        )
        session.add(pc)
        session.commit()
        return {
            "id": pc.id,
            "push_channel": pc.push_channel,
            "enable_push_channel": bool(pc.enable_push_channel),
            "media_send_mode": pc.media_send_mode,
        }
    finally:
        session.close()


@api_router.patch("/rules/{rule_id}/push-configs/{push_id}")
def update_push_config(rule_id: int, push_id: int, payload: PushConfigUpdate, user: User = Depends(require_user)):
    session = get_session()
    try:
        pc = session.query(PushConfig).filter(PushConfig.id == push_id, PushConfig.rule_id == rule_id).first()
        if not pc:
            raise HTTPException(status_code=404, detail="推送配置不存在")
        if payload.push_channel is not None:
            pc.push_channel = payload.push_channel.strip()
        if payload.enable_push_channel is not None:
            pc.enable_push_channel = payload.enable_push_channel
        if payload.media_send_mode in ("Single", "Multiple"):
            pc.media_send_mode = payload.media_send_mode
        session.commit()
        return {
            "id": pc.id,
            "push_channel": pc.push_channel,
            "enable_push_channel": bool(pc.enable_push_channel),
            "media_send_mode": pc.media_send_mode,
        }
    finally:
        session.close()


@api_router.delete("/rules/{rule_id}/push-configs/{push_id}")
def delete_push_config(rule_id: int, push_id: int, user: User = Depends(require_user)):
    session = get_session()
    try:
        pc = session.query(PushConfig).filter(PushConfig.id == push_id, PushConfig.rule_id == rule_id).first()
        if not pc:
            raise HTTPException(status_code=404, detail="推送配置不存在")
        session.delete(pc)
        session.commit()
        return {"success": True}
    finally:
        session.close()


# -------------------- Rule Syncs --------------------

@api_router.post("/rules/{rule_id}/syncs", status_code=201)
def add_rule_sync(rule_id: int, payload: RuleSyncCreate, user: User = Depends(require_user)):
    session = get_session()
    try:
        if payload.sync_rule_id == rule_id:
            raise HTTPException(status_code=400, detail="不能将规则同步到自身")
        _load_rule(session, rule_id)
        _load_rule(session, payload.sync_rule_id)
        exists = (
            session.query(RuleSync)
            .filter(RuleSync.rule_id == rule_id, RuleSync.sync_rule_id == payload.sync_rule_id)
            .first()
        )
        if exists:
            raise HTTPException(status_code=409, detail="该同步目标已存在")
        sync_row = RuleSync(rule_id=rule_id, sync_rule_id=payload.sync_rule_id)
        session.add(sync_row)
        session.commit()
        return {"id": sync_row.id, "sync_rule_id": sync_row.sync_rule_id}
    finally:
        session.close()


@api_router.delete("/rules/{rule_id}/syncs/{sync_id}")
def delete_rule_sync(rule_id: int, sync_id: int, user: User = Depends(require_user)):
    session = get_session()
    try:
        row = session.query(RuleSync).filter(RuleSync.id == sync_id, RuleSync.rule_id == rule_id).first()
        if not row:
            raise HTTPException(status_code=404, detail="同步记录不存在")
        session.delete(row)
        session.commit()
        return {"success": True}
    finally:
        session.close()


# -------------------- RSS Config --------------------

@api_router.put("/rules/{rule_id}/rss-config")
def update_rss_config(rule_id: int, payload: RSSConfigUpdate, user: User = Depends(require_user)):
    session = get_session()
    try:
        _load_rule(session, rule_id)
        rc = session.query(RSSConfig).filter(RSSConfig.rule_id == rule_id).first()
        if not rc:
            rc = RSSConfig(rule_id=rule_id)
            session.add(rc)
        for field, value in payload.model_dump(exclude_unset=True).items():
            setattr(rc, field, value)
        session.commit()
        return serialize_rule_detail(_load_rule(session, rule_id))["rss_config"]
    finally:
        session.close()


# -------------------- Export / Import --------------------

@api_router.get("/export")
def export_backup(user: User = Depends(require_user)):
    session = get_session()
    try:
        chats = session.query(Chat).order_by(Chat.id.asc()).all()
        rules = (
            session.query(ForwardRule)
            .options(
                joinedload(ForwardRule.source_chat),
                joinedload(ForwardRule.target_chat),
                joinedload(ForwardRule.keywords),
                joinedload(ForwardRule.replace_rules),
                joinedload(ForwardRule.media_types),
                joinedload(ForwardRule.media_extensions),
                joinedload(ForwardRule.push_config),
                joinedload(ForwardRule.rule_syncs),
                joinedload(ForwardRule.rss_config),
            )
            .order_by(ForwardRule.id.asc())
            .all()
        )
        return {
            "exported_at": datetime.utcnow().isoformat() + "Z",
            "version": VERSION,
            "chats": [serialize_chat(c) for c in chats],
            "rules": [serialize_rule_detail(r) for r in rules],
        }
    finally:
        session.close()


@api_router.post("/import")
def import_backup(payload: Dict[str, Any], user: User = Depends(require_user)):
    session = get_session()
    try:
        chats_created = 0
        rules_created = 0
        rules_skipped = 0

        for c in payload.get("chats", []):
            tid = str(c.get("telegram_chat_id", "")).strip()
            if not tid:
                continue
            if not session.query(Chat).filter(Chat.telegram_chat_id == tid).first():
                session.add(Chat(telegram_chat_id=tid, name=c.get("name") or tid))
                chats_created += 1
        session.flush()

        for r in payload.get("rules", []):
            src_info = r.get("source_chat") or {}
            dst_info = r.get("target_chat") or {}
            src_tid = str(src_info.get("telegram_chat_id", "")).strip()
            dst_tid = str(dst_info.get("telegram_chat_id", "")).strip()
            if not src_tid or not dst_tid:
                rules_skipped += 1
                continue
            src = _resolve_or_create_chat(session, None, src_tid, src_info.get("name"))
            dst = _resolve_or_create_chat(session, None, dst_tid, dst_info.get("name"))
            if (
                session.query(ForwardRule)
                .filter(ForwardRule.source_chat_id == src.id, ForwardRule.target_chat_id == dst.id)
                .first()
            ):
                rules_skipped += 1
                continue

            new_rule = ForwardRule(source_chat_id=src.id, target_chat_id=dst.id)
            for key in BOOLEAN_RULE_FIELDS:
                if key in r:
                    setattr(new_rule, key, bool(r[key]))
            for key in STRING_RULE_FIELDS:
                if key in r and r[key] is not None:
                    setattr(new_rule, key, str(r[key]))
            if "ai_filter_categories" in r:
                cats = r["ai_filter_categories"]
                new_rule.ai_filter_categories = ",".join(cats) if isinstance(cats, list) else str(cats)
            for key in ("max_media_size", "delay_seconds", "ai_filter_threshold", "dedup_window_minutes"):
                if key in r and r[key] is not None:
                    setattr(new_rule, key, int(r[key]))
            for key, enum_cls in ENUM_RULE_FIELDS.items():
                if key in r and r[key] is not None:
                    setattr(new_rule, key, _parse_enum(enum_cls, r[key]))
            session.add(new_rule)
            session.flush()

            for kw in r.get("keywords", []):
                if kw.get("keyword"):
                    session.add(
                        Keyword(
                            rule_id=new_rule.id,
                            keyword=kw["keyword"],
                            is_regex=bool(kw.get("is_regex", False)),
                            is_blacklist=bool(kw.get("is_blacklist", True)),
                        )
                    )
            for rep in r.get("replace_rules", []):
                if rep.get("pattern"):
                    session.add(
                        ReplaceRule(
                            rule_id=new_rule.id,
                            pattern=rep["pattern"],
                            content=rep.get("content", ""),
                        )
                    )
            mt = r.get("media_types") or {}
            session.add(
                MediaTypes(
                    rule_id=new_rule.id,
                    photo=bool(mt.get("photo", False)),
                    document=bool(mt.get("document", False)),
                    video=bool(mt.get("video", False)),
                    audio=bool(mt.get("audio", False)),
                    voice=bool(mt.get("voice", False)),
                )
            )
            for ext in r.get("media_extensions", []):
                val = ext.get("extension") if isinstance(ext, dict) else str(ext)
                if val:
                    session.add(MediaExtensions(rule_id=new_rule.id, extension=val.strip().lstrip(".").lower()))
            for pc in r.get("push_configs", []):
                if pc.get("push_channel"):
                    session.add(
                        PushConfig(
                            rule_id=new_rule.id,
                            push_channel=pc["push_channel"],
                            enable_push_channel=bool(pc.get("enable_push_channel", True)),
                            media_send_mode=pc.get("media_send_mode", "Single"),
                        )
                    )
            rules_created += 1

        session.commit()
        return {
            "success": True,
            "chats_created": chats_created,
            "rules_created": rules_created,
            "rules_skipped": rules_skipped,
        }
    finally:
        session.close()



# -------------------- Public Stream, Daily Briefings & Site Settings --------------------

SITE_SETTINGS_PATH = Path("./db/site_settings.json")


def _validate_hhmm(raw: str, fallback: str = "19:00") -> str:
    s = (raw or "").strip()
    m = re.fullmatch(r"(\d{1,2}):(\d{2})", s)
    if not m:
        return fallback
    hh, mm = int(m.group(1)), int(m.group(2))
    if 0 <= hh <= 23 and 0 <= mm <= 59:
        return f"{hh:02d}:{mm:02d}"
    return fallback


def _compute_next_edition_run(cfg: Dict[str, Any], edition: str) -> str:
    ed = normalize_edition(edition)
    if not cfg.get("briefing_auto_enabled", True):
        return "未启用"
    if not cfg.get(f"briefing_{ed}_enabled", True):
        return "未启用"
    fallback = "07:00" if ed == "morning" else "19:00"
    sched = _validate_hhmm(str(cfg.get(f"briefing_{ed}_time") or fallback), fallback=fallback)
    hh, mm = (int(x) for x in sched.split(":"))
    tz = pytz.timezone(DEFAULT_TIMEZONE)
    now = datetime.now(tz)
    today_str = now.strftime("%Y-%m-%d")
    scheduled_today = now.replace(hour=hh, minute=mm, second=0, microsecond=0)
    already_ran_today = cfg.get(f"briefing_{ed}_last_run_date") == today_str
    if not already_ran_today and now < scheduled_today:
        return f"今天 {sched}"
    if not already_ran_today and scheduled_today <= now <= scheduled_today + timedelta(hours=2):
        return f"即将执行（今日 {sched}）"
    return f"明天 {sched}"


def _compute_next_briefing_run(cfg: Dict[str, Any]) -> str:
    if not cfg.get("briefing_auto_enabled", True):
        return "未启用"
    parts = []
    if cfg.get("briefing_morning_enabled", True):
        parts.append(f"早报 {_compute_next_edition_run(cfg, 'morning')}")
    if cfg.get("briefing_evening_enabled", True):
        parts.append(f"晚报 {_compute_next_edition_run(cfg, 'evening')}")
    return " · ".join(parts) if parts else "未启用"


def _load_site_settings() -> Dict[str, Any]:
    defaults: Dict[str, Any] = {
        "title": "Signal",
        "subtitle": "克制、实时的频道信息流与每日早晚报",
        "public_feed": True,
        "briefing_auto_enabled": True,
        "briefing_morning_enabled": True,
        "briefing_morning_time": "07:00",
        "briefing_evening_enabled": True,
        "briefing_evening_time": "19:00",
        "briefing_email_auto_send": True,
        "briefing_schedule_time": "19:00",
        "briefing_model": "",
        "briefing_morning_prompt": "",
        "briefing_evening_prompt": "",
        "briefing_morning_last_run_date": "",
        "briefing_morning_last_run_at": "",
        "briefing_morning_last_status": "",
        "briefing_evening_last_run_date": "",
        "briefing_evening_last_run_at": "",
        "briefing_evening_last_status": "",
        "briefing_last_run_date": "",
        "briefing_last_run_at": "",
        "briefing_last_status": "",
    }
    if not SITE_SETTINGS_PATH.exists():
        return defaults
    try:
        raw = json.loads(SITE_SETTINGS_PATH.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            evening_time = _validate_hhmm(
                str(raw.get("briefing_evening_time") or raw.get("briefing_schedule_time") or "19:00"),
                fallback="19:00",
            )
            morning_time = _validate_hhmm(
                str(raw.get("briefing_morning_time") or "07:00"),
                fallback="07:00",
            )
            ev_last_date = str(raw.get("briefing_evening_last_run_date") or raw.get("briefing_last_run_date") or "").strip()
            ev_last_at = str(raw.get("briefing_evening_last_run_at") or raw.get("briefing_last_run_at") or "").strip()
            ev_last_status = str(raw.get("briefing_evening_last_status") or raw.get("briefing_last_status") or "").strip()
            return {
                "title": str(raw.get("title") or defaults["title"]).strip() or defaults["title"],
                "subtitle": str(raw.get("subtitle") or defaults["subtitle"]).strip() or defaults["subtitle"],
                "public_feed": bool(raw.get("public_feed", True)),
                "briefing_auto_enabled": bool(raw.get("briefing_auto_enabled", True)),
                "briefing_morning_enabled": bool(raw.get("briefing_morning_enabled", True)),
                "briefing_morning_time": morning_time,
                "briefing_evening_enabled": bool(raw.get("briefing_evening_enabled", True)),
                "briefing_evening_time": evening_time,
                "briefing_email_auto_send": bool(raw.get("briefing_email_auto_send", True)),
                "briefing_schedule_time": evening_time,
                "briefing_model": str(raw.get("briefing_model") or "").strip(),
                "briefing_morning_prompt": str(raw.get("briefing_morning_prompt") or "").strip(),
                "briefing_evening_prompt": str(raw.get("briefing_evening_prompt") or "").strip(),
                "briefing_morning_last_run_date": str(raw.get("briefing_morning_last_run_date") or "").strip(),
                "briefing_morning_last_run_at": str(raw.get("briefing_morning_last_run_at") or "").strip(),
                "briefing_morning_last_status": str(raw.get("briefing_morning_last_status") or "").strip(),
                "briefing_evening_last_run_date": ev_last_date,
                "briefing_evening_last_run_at": ev_last_at,
                "briefing_evening_last_status": ev_last_status,
                "briefing_last_run_date": ev_last_date,
                "briefing_last_run_at": ev_last_at,
                "briefing_last_status": ev_last_status,
            }
    except Exception:
        pass
    return defaults


def _enrich_site_settings(cfg: Dict[str, Any]) -> Dict[str, Any]:
    return {
        **cfg,
        "timezone": DEFAULT_TIMEZONE,
        "briefing_next_run": _compute_next_briefing_run(cfg),
        "briefing_morning_next_run": _compute_next_edition_run(cfg, "morning"),
        "briefing_evening_next_run": _compute_next_edition_run(cfg, "evening"),
    }


def _save_site_settings(data: Dict[str, Any]) -> Dict[str, Any]:
    SITE_SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
    current = _load_site_settings()
    current.update(data)
    if "briefing_evening_time" in data:
        current["briefing_schedule_time"] = current["briefing_evening_time"]
    SITE_SETTINGS_PATH.write_text(json.dumps(current, ensure_ascii=False, indent=2), encoding="utf-8")
    return _enrich_site_settings(current)


class SiteSettingsUpdate(BaseModel):
    title: Optional[str] = None
    subtitle: Optional[str] = None
    public_feed: Optional[bool] = None
    briefing_auto_enabled: Optional[bool] = None
    briefing_morning_enabled: Optional[bool] = None
    briefing_morning_time: Optional[str] = None
    briefing_evening_enabled: Optional[bool] = None
    briefing_evening_time: Optional[str] = None
    briefing_email_auto_send: Optional[bool] = None
    briefing_schedule_time: Optional[str] = None
    briefing_model: Optional[str] = None
    briefing_morning_prompt: Optional[str] = None
    briefing_evening_prompt: Optional[str] = None


class BriefingGenerateRequest(BaseModel):
    date: Optional[str] = None
    edition: Optional[str] = None  # morning | evening
    model: Optional[str] = None
    channel: Optional[str] = None
    send_email: bool = False


def _ensure_feed_access(user: Optional[User]) -> Dict[str, Any]:
    site = _load_site_settings()
    if not site["public_feed"] and user is None:
        raise HTTPException(status_code=401, detail="前台信息流当前设置为仅管理员可见，请先登录后台")
    return site


def _utc_str_to_local_parts(utc_str: str) -> Dict[str, str]:
    try:
        tz = pytz.timezone(DEFAULT_TIMEZONE)
        dt_utc = datetime.strptime(utc_str[:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=pytz.utc)
        dt_local = dt_utc.astimezone(tz)
        return {
            "iso": dt_local.isoformat(),
            "date": dt_local.strftime("%Y-%m-%d"),
            "display": dt_local.strftime("%Y-%m-%d %H:%M"),
            "time": dt_local.strftime("%H:%M"),
        }
    except Exception:
        return {
            "iso": utc_str,
            "date": utc_str[:10] if len(utc_str) >= 10 else "",
            "display": utc_str[:16],
            "time": utc_str[11:16] if len(utc_str) >= 16 else "",
        }


def _parse_media_urls(raw: Optional[str]) -> List[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            return [u.strip() for u in parsed if isinstance(u, str) and u.strip()]
    except Exception:
        pass
    return []


def _serialize_mapping_stream_item(
    m: ForwardedMessageMapping,
    linked_audit: Optional[AuditLog] = None,
) -> Optional[Dict[str, Any]]:
    content = (m.forwarded_text or m.original_text or "").strip()
    media_urls = _parse_media_urls(getattr(m, "media_urls_json", None))
    if not content and not media_urls:
        return None
    t = _utc_str_to_local_parts(m.created_at)
    edit_t = _utc_str_to_local_parts(m.last_edited_at) if m.last_edited_at else None
    return {
        "id": f"m-{m.id}",
        "mapping_id": m.id,
        "rule_id": m.rule_id,
        "source_channel": m.source_chat_name or m.source_chat_id,
        "target_channel": m.target_chat_name or m.target_chat_id,
        "content": content,
        "original_text": (m.original_text or "").strip(),
        "created_at": t["iso"],
        "created_date": t["date"],
        "created_display": t["display"],
        "created_time": t["time"],
        "sort_key": m.created_at,
        "edited": int(m.edit_count or 0) > 0,
        "edit_count": int(m.edit_count or 0),
        "last_edited_at": edit_t["display"] if edit_t else None,
        "source_link": m.source_link or "",
        "is_media": bool(media_urls or m.is_media),
        "media_urls": media_urls,
        "ai_category": (linked_audit.ai_category or "") if linked_audit else "",
        "ai_score": linked_audit.ai_score if linked_audit else None,
        "status": linked_audit.status if linked_audit else "forwarded",
    }


def _serialize_audit_stream_item(a: AuditLog) -> Optional[Dict[str, Any]]:
    content = (a.processed_text or a.original_text or "").strip()
    if not content:
        return None
    t = _utc_str_to_local_parts(a.created_at)
    return {
        "id": f"a-{a.id}",
        "mapping_id": None,
        "rule_id": a.rule_id,
        "source_channel": a.source_chat_name or "未知频道",
        "target_channel": a.target_chat_name or "",
        "content": content,
        "original_text": (a.original_text or "").strip(),
        "created_at": t["iso"],
        "created_date": t["date"],
        "created_display": t["display"],
        "created_time": t["time"],
        "sort_key": a.created_at,
        "edited": False,
        "edit_count": 0,
        "last_edited_at": None,
        "source_link": "",
        "is_media": False,
        "media_urls": [],
        "ai_category": a.ai_category or "",
        "ai_score": a.ai_score,
        "status": a.status,
    }


def get_public_stream_item_by_id(session, item_id: str) -> Optional[Dict[str, Any]]:
    raw = (item_id or "").strip()
    if raw.startswith("m-"):
        try:
            pk = int(raw[2:])
        except ValueError:
            return None
        m = session.query(ForwardedMessageMapping).filter(ForwardedMessageMapping.id == pk).first()
        if not m:
            return None
        linked = (
            session.query(AuditLog).filter(AuditLog.id == m.audit_log_id).first()
            if m.audit_log_id
            else None
        )
        return _serialize_mapping_stream_item(m, linked)
    if raw.startswith("a-"):
        try:
            pk = int(raw[2:])
        except ValueError:
            return None
        a = (
            session.query(AuditLog)
            .filter(
                AuditLog.id == pk,
                AuditLog.status.in_(("forwarded", "tagged_ai", "approved")),
            )
            .first()
        )
        if not a:
            return None
        return _serialize_audit_stream_item(a)
    return None


def _strip_markdown_for_preview(text: str) -> str:
    """Remove Telegram Markdown markers and trailing link bars for clean OG/briefing previews."""
    lines = (text or "").replace("\r\n", "\n").split("\n")
    kept = []
    for line in lines:
        trimmed = line.strip()
        if not trimmed:
            continue
        without_links = re.sub(r"\[[^\]]+\]\(https?://[^\s)]+\)", "", trimmed)
        without_links = re.sub(r"[|｜·•/\-\s]+", "", without_links)
        if without_links:
            kept.append(trimmed)
    cleaned = " ".join(kept) if kept else (text or "")
    cleaned = re.sub(r"\[([^\]]+)\]\(https?://[^\s)]+\)", r"\1", cleaned)
    cleaned = re.sub(r"\*\*([^*]+)\*\*", r"\1", cleaned)
    cleaned = re.sub(r"__([^_]+)__", r"\1", cleaned)
    cleaned = re.sub(r"~~([^~]+)~~", r"\1", cleaned)
    cleaned = re.sub(r"`([^`]+)`", r"\1", cleaned)
    return " ".join(cleaned.split()).strip()


def get_public_og_metadata(
    post_id: Optional[str] = None,
    is_briefing: bool = False,
    briefing_date: Optional[str] = None,
    briefing_edition: Optional[str] = None,
) -> Dict[str, str]:
    """Build dynamic OpenGraph title/description for shared post & briefing links."""
    site = _load_site_settings()
    site_title = site.get("title") or "Signal"
    site_subtitle = site.get("subtitle") or "克制、实时的频道信息流与每日情报简报"
    default_meta = {
        "title": f"{site_title} · 信息流与每日简报",
        "description": site_subtitle,
    }
    if not site.get("public_feed", True):
        return default_meta

    session = get_session()
    try:
        if post_id:
            item = get_public_stream_item_by_id(session, post_id)
            if item:
                single_line = _strip_markdown_for_preview(item["content"])
                excerpt = (single_line[:156] + "…") if len(single_line) > 156 else single_line
                first_img = (item.get("media_urls") or [""])[0]
                return {
                    "title": f"{item['source_channel']} · {site_title}",
                    "description": excerpt or site_subtitle,
                    "image": first_img,
                }
        if is_briefing:
            q = session.query(DailyBriefing)
            ed_filter = normalize_edition(briefing_edition) if briefing_edition else None
            if briefing_date and briefing_date.strip():
                q = q.filter(DailyBriefing.briefing_date == briefing_date.strip())
                if ed_filter:
                    q = q.filter(DailyBriefing.edition == ed_filter)
                row = q.order_by(desc(DailyBriefing.id)).first()
            else:
                if ed_filter:
                    q = q.filter(DailyBriefing.edition == ed_filter)
                row = q.order_by(desc(DailyBriefing.briefing_date), desc(DailyBriefing.id)).first()
            if row:
                ed = normalize_edition(getattr(row, "edition", None))
                ed_lbl = EDITION_META[ed]["label"]
                formatted_title = format_briefing_title(row.title, ed, row.briefing_date)
                desc_text = " ".join((row.lead or row.content or "").split())
                excerpt = (desc_text[:156] + "…") if len(desc_text) > 156 else desc_text
                og_title = (
                    f"{formatted_title} · {site_title}"
                    if ed == "morning"
                    else f"[{ed_lbl}] {formatted_title} · {site_title}"
                )
                return {
                    "title": og_title,
                    "description": excerpt or site_subtitle,
                }
            ed_lbl = EDITION_META[ed_filter]["full_label"] if ed_filter else "每日早晚报"
            if briefing_date and briefing_date.strip():
                return {
                    "title": f"{briefing_date.strip()} {ed_lbl} · {site_title}",
                    "description": site_subtitle,
                }
            return {
                "title": f"{ed_lbl} · {site_title}",
                "description": site_subtitle,
            }
    except Exception as e:
        logger.debug(f"构建分享 OG 元信息失败: {e}")
    finally:
        session.close()
    return default_meta


def _collect_stream_entries(session) -> List[Dict[str, Any]]:
    """Merge ForwardedMessageMapping and visible AuditLog rows within the 6-month retention window."""
    retention_days = get_news_retention_days()
    cutoff_ts = int(time.time()) - retention_days * 86400
    cutoff_str = (datetime.utcnow() - timedelta(days=retention_days)).strftime("%Y-%m-%d %H:%M:%S")

    mappings = (
        session.query(ForwardedMessageMapping)
        .filter(ForwardedMessageMapping.created_ts >= cutoff_ts)
        .order_by(desc(ForwardedMessageMapping.id))
        .limit(3000)
        .all()
    )
    linked_audit_ids = {m.audit_log_id for m in mappings if m.audit_log_id}

    audit_rows = (
        session.query(AuditLog)
        .filter(
            AuditLog.status.in_(("forwarded", "tagged_ai", "approved")),
            AuditLog.created_at >= cutoff_str,
        )
        .order_by(desc(AuditLog.id))
        .limit(3000)
        .all()
    )
    audit_by_id = {a.id: a for a in audit_rows}

    items: List[Dict[str, Any]] = []

    for m in mappings:
        linked_audit = audit_by_id.get(m.audit_log_id) if m.audit_log_id else None
        entry = _serialize_mapping_stream_item(m, linked_audit)
        if entry:
            items.append(entry)

    for a in audit_rows:
        if a.id in linked_audit_ids:
            continue
        entry = _serialize_audit_stream_item(a)
        if entry:
            items.append(entry)

    items.sort(key=lambda x: x["sort_key"], reverse=True)
    return items


@api_router.get("/site-settings")
def get_site_settings():
    return _enrich_site_settings(_load_site_settings())


@api_router.put("/site-settings")
def update_site_settings(payload: SiteSettingsUpdate, user: User = Depends(require_user)):
    patch: Dict[str, Any] = {}
    if payload.title is not None:
        patch["title"] = payload.title.strip() or "Signal"
    if payload.subtitle is not None:
        patch["subtitle"] = payload.subtitle.strip()
    if payload.public_feed is not None:
        patch["public_feed"] = bool(payload.public_feed)
    if payload.briefing_auto_enabled is not None:
        patch["briefing_auto_enabled"] = bool(payload.briefing_auto_enabled)
    if payload.briefing_morning_enabled is not None:
        patch["briefing_morning_enabled"] = bool(payload.briefing_morning_enabled)
    if payload.briefing_evening_enabled is not None:
        patch["briefing_evening_enabled"] = bool(payload.briefing_evening_enabled)
    if payload.briefing_email_auto_send is not None:
        patch["briefing_email_auto_send"] = bool(payload.briefing_email_auto_send)
    if payload.briefing_morning_time is not None:
        s = payload.briefing_morning_time.strip()
        if not re.fullmatch(r"([01]?\d|2[0-3]):[0-5]\d", s):
            raise HTTPException(status_code=400, detail="早报时间格式须为 HH:MM（如 07:00）")
        patch["briefing_morning_time"] = _validate_hhmm(s, fallback="07:00")
    raw_evening_time = payload.briefing_evening_time if payload.briefing_evening_time is not None else payload.briefing_schedule_time
    if raw_evening_time is not None:
        s = raw_evening_time.strip()
        if not re.fullmatch(r"([01]?\d|2[0-3]):[0-5]\d", s):
            raise HTTPException(status_code=400, detail="晚报时间格式须为 HH:MM（如 19:00）")
        validated_ev = _validate_hhmm(s, fallback="19:00")
        patch["briefing_evening_time"] = validated_ev
        patch["briefing_schedule_time"] = validated_ev
    if payload.briefing_model is not None:
        patch["briefing_model"] = payload.briefing_model.strip()
    if payload.briefing_morning_prompt is not None:
        patch["briefing_morning_prompt"] = payload.briefing_morning_prompt.strip()
    if payload.briefing_evening_prompt is not None:
        patch["briefing_evening_prompt"] = payload.briefing_evening_prompt.strip()
    return _save_site_settings(patch)


@api_router.get("/public/stream")
def get_public_stream(
    q: Optional[str] = None,
    channel: Optional[str] = None,
    scope: str = "all",
    page: int = 1,
    page_size: int = 25,
    user: Optional[User] = Depends(get_optional_user),
):
    site = _ensure_feed_access(user)
    session = get_session()
    try:
        all_items = _collect_stream_entries(session)

        tz = pytz.timezone(DEFAULT_TIMEZONE)
        today_str = datetime.now(tz).strftime("%Y-%m-%d")

        # Build channel index with edit-sync capability flag
        rules = (
            session.query(ForwardRule)
            .options(joinedload(ForwardRule.source_chat))
            .all()
        )
        sync_edit_channels = {
            (r.source_chat.name or r.source_chat.telegram_chat_id)
            for r in rules
            if r.source_chat and getattr(r, "sync_edit", False)
        }

        channel_counts: Dict[str, int] = {}
        for r in rules:
            if r.source_chat:
                cname = r.source_chat.name or r.source_chat.telegram_chat_id
                channel_counts.setdefault(cname, 0)
        for it in all_items:
            cname = it["source_channel"]
            channel_counts[cname] = channel_counts.get(cname, 0) + 1

        channels = [
            {
                "name": name,
                "count": cnt,
                "sync_edit_enabled": name in sync_edit_channels,
            }
            for name, cnt in sorted(channel_counts.items(), key=lambda kv: (-kv[1], kv[0]))
        ]

        today_count = sum(1 for it in all_items if it["created_date"] == today_str)
        edited_count = sum(1 for it in all_items if it["edited"])

        filtered = all_items
        if scope == "today":
            filtered = [it for it in filtered if it["created_date"] == today_str]
        elif scope == "edited":
            filtered = [it for it in filtered if it["edited"]]
        elif scope == "media":
            filtered = [it for it in filtered if it["is_media"]]

        if channel and channel.strip():
            target_ch = channel.strip()
            filtered = [it for it in filtered if it["source_channel"] == target_ch]

        if q and q.strip():
            needle = q.strip().lower()
            filtered = [
                it
                for it in filtered
                if needle in it["content"].lower()
                or needle in it["source_channel"].lower()
                or needle in (it["target_channel"] or "").lower()
            ]

        total = len(filtered)
        page = max(1, page)
        page_size = max(1, min(60, page_size))
        start = (page - 1) * page_size
        page_items = filtered[start : start + page_size]

        return {
            "site": site,
            "items": page_items,
            "total": total,
            "page": page,
            "page_size": page_size,
            "has_more": start + page_size < total,
            "channels": channels,
            "stats": {
                "today_count": today_count,
                "total_count": len(all_items),
                "edited_count": edited_count,
                "channel_count": len(channels),
            },
        }
    finally:
        session.close()


@api_router.get("/public/stream/{item_id}")
def get_public_stream_item(
    item_id: str,
    user: Optional[User] = Depends(get_optional_user),
):
    site = _ensure_feed_access(user)
    session = get_session()
    try:
        item = get_public_stream_item_by_id(session, item_id)
        if not item:
            raise HTTPException(status_code=404, detail="未找到该条动态，可能已被清理")
        return {"site": site, "item": item}
    finally:
        session.close()


@api_router.get("/public/telegraph")
async def get_public_telegraph_article(
    url: str,
    refresh: bool = False,
    user: Optional[User] = Depends(get_optional_user),
):
    _ensure_feed_access(user)
    try:
        article = await fetch_telegraph_article(url, secret_key=SECRET_KEY, refresh=refresh)
        return {"article": article}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.warning(f"抓取 Telegraph 全文失败 ({url}): {e}")
        raise HTTPException(status_code=502, detail="抓取 Telegraph 全文失败，请稍后重试或访问原文")


@api_router.get("/public/telegraph/media")
async def proxy_telegraph_media(u: str, sig: str):
    try:
        data, content_type = await fetch_signed_media(u, sig, secret_key=SECRET_KEY)
        return Response(
            content=data,
            media_type=content_type,
            headers={"Cache-Control": "public, max-age=86400"},
        )
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.debug(f"代理 Telegraph 图片失败: {e}")
        raise HTTPException(status_code=502, detail="图片加载失败")


def _serialize_briefing(row: DailyBriefing) -> Dict[str, Any]:
    highlights: List[Dict[str, str]] = []
    if row.highlights_json:
        try:
            parsed = json.loads(row.highlights_json)
            if isinstance(parsed, list):
                highlights = parsed
        except Exception:
            pass
    edition = normalize_edition(getattr(row, "edition", None))
    meta = EDITION_META[edition]
    t = _utc_str_to_local_parts(row.created_at)
    emailed_t = _utc_str_to_local_parts(row.emailed_at) if getattr(row, "emailed_at", None) else None
    w_start = getattr(row, "window_start", None) or ""
    w_end = getattr(row, "window_end", None) or ""
    return {
        "id": row.id,
        "briefing_date": row.briefing_date,
        "edition": edition,
        "edition_label": meta["full_label"],
        "edition_short": meta["label"],
        "edition_subtitle": meta["subtitle"],
        "window_start": w_start,
        "window_end": w_end,
        "window_label": format_window_label(w_start, w_end, edition, row.briefing_date),
        "title": format_briefing_title(row.title, edition, row.briefing_date),
        "lead": row.lead or "",
        "content": row.content,
        "highlights": highlights,
        "source_count": int(row.source_count or 0),
        "message_count": int(row.message_count or 0),
        "model_used": row.model_used or "",
        "rule_id": row.rule_id,
        "emailed_at": emailed_t["display"] if emailed_t else None,
        "emailed_count": int(getattr(row, "emailed_count", 0) or 0),
        "created_at": t["display"],
        "is_auto_preview": False,
    }


def _build_heuristic_briefing(
    date_str: str,
    window_items: List[Dict[str, Any]],
    edition: str = "evening",
    window_info: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Synthesize a crisp structured morning/evening briefing when no AI briefing is archived yet."""
    ed = normalize_edition(edition)
    meta = EDITION_META[ed]
    w_info = window_info or compute_briefing_window(date_str, ed)

    by_channel: Dict[str, List[Dict[str, Any]]] = {}
    for it in window_items:
        by_channel.setdefault(it["source_channel"], []).append(it)

    highlights: List[Dict[str, str]] = []
    sections: List[str] = []

    for ch, posts in list(by_channel.items())[:8]:
        top_post = posts[0]
        clean_top = _strip_markdown_for_preview(top_post["content"])
        snippet = (clean_top[:92] + "…") if len(clean_top) > 92 else clean_top
        highlights.append({"tag": meta["label"], "topic": ch, "summary": snippet, "channel": ch})

        bullet_lines = []
        for p in posts[:5]:
            line = _strip_markdown_for_preview(p["content"])
            bullet_lines.append(f"- {line[:180]}{'…' if len(line) > 180 else ''}")
        sections.append(f"### {ch}（{len(posts)} 条）\n" + "\n".join(bullet_lines))

    lead = (
        f"本时段（{w_info['window_label']}）共收录来自 {len(by_channel)} 个频道的 {len(window_items)} 条动态，涵盖 {', '.join(list(by_channel.keys())[:4])} 等来源。"
        if window_items
        else f"本时段（{w_info['window_label']}）暂无已转发消息记录，新消息到达或定时任务触发后将自动汇总于此。"
    )

    return {
        "id": 0,
        "briefing_date": date_str,
        "edition": ed,
        "edition_label": meta["full_label"],
        "edition_short": meta["label"],
        "edition_subtitle": meta["subtitle"],
        "window_start": w_info["window_start"],
        "window_end": w_info["window_end"],
        "window_label": w_info["window_label"],
        "title": format_briefing_title(f"{date_str} {meta['full_label']}", ed, date_str),
        "lead": lead,
        "content": "\n\n".join(sections) if sections else f"本时段（{w_info['window_label']}）暂无可汇总内容。",
        "highlights": highlights[:5],
        "source_count": len(by_channel),
        "message_count": len(window_items),
        "model_used": "自动结构化摘要",
        "rule_id": None,
        "emailed_at": None,
        "emailed_count": 0,
        "created_at": date_str,
        "is_auto_preview": True,
    }


def _filter_items_for_briefing_window(
    all_items: List[Dict[str, Any]],
    window_info: Dict[str, Any],
    channel: Optional[str] = None,
) -> List[Dict[str, Any]]:
    start_utc = window_info["start_utc_str"]
    end_utc = window_info["end_utc_str"]
    matched = [
        it
        for it in all_items
        if start_utc <= str(it.get("sort_key") or "") < end_utc
    ]
    if channel and channel.strip():
        target_ch = channel.strip()
        matched = [it for it in matched if it["source_channel"] == target_ch]
    return matched


@api_router.get("/public/briefings")
def get_public_briefings(
    date: Optional[str] = None,
    edition: Optional[str] = None,
    user: Optional[User] = Depends(get_optional_user),
):
    site = _ensure_feed_access(user)
    tz = pytz.timezone(DEFAULT_TIMEZONE)
    now_local = datetime.now(tz)
    today_str = now_local.strftime("%Y-%m-%d")
    morning_time = str(site.get("briefing_morning_time") or "07:00")
    evening_time = str(site.get("briefing_evening_time") or "19:00")

    session = get_session()
    try:
        rows = (
            session.query(DailyBriefing)
            .order_by(desc(DailyBriefing.briefing_date), desc(DailyBriefing.id))
            .limit(180)
            .all()
        )
        date_set = {today_str}
        for r in rows:
            date_set.add(r.briefing_date)

        all_stream = _collect_stream_entries(session)
        for it in all_stream[:300]:
            if it["created_date"]:
                date_set.add(it["created_date"])

        dates = sorted(date_set, reverse=True)[:45]
        target_date = (date or "").strip() or (rows[0].briefing_date if rows else today_str)

        day_briefings = [_serialize_briefing(r) for r in rows if r.briefing_date == target_date]
        by_edition: Dict[str, Dict[str, Any]] = {}
        for b in day_briefings:
            ed = b["edition"]
            if ed not in by_edition:
                by_edition[ed] = b

        editions_available = {
            "morning": "morning" in by_edition,
            "evening": "evening" in by_edition,
        }

        if edition and edition.strip():
            selected_edition = normalize_edition(edition)
        else:
            # Prefer evening if available (or after 19:00), else morning if available, else current time-of-day
            if "evening" in by_edition and (target_date != today_str or now_local.hour >= 19 or "morning" not in by_edition):
                selected_edition = "evening"
            elif "morning" in by_edition:
                selected_edition = "morning"
            else:
                selected_edition = "evening" if now_local.hour >= 19 else "morning"

        if selected_edition in by_edition:
            current = by_edition[selected_edition]
        else:
            w_info = compute_briefing_window(target_date, selected_edition, morning_time, evening_time)
            window_items = _filter_items_for_briefing_window(all_stream, w_info)
            current = _build_heuristic_briefing(target_date, window_items, selected_edition, w_info)

        return {
            "site": _enrich_site_settings(site),
            "today": today_str,
            "selected_date": target_date,
            "selected_edition": selected_edition,
            "editions_available": editions_available,
            "dates": dates,
            "current": current,
            "briefings": day_briefings,
        }
    finally:
        session.close()


async def generate_and_store_daily_briefing(
    target_date: Optional[str] = None,
    edition: Optional[str] = None,
    model: Optional[str] = None,
    channel: Optional[str] = None,
    raise_if_empty: bool = True,
    send_email_flag: bool = False,
    trigger_type: str = "manual",
) -> Optional[Dict[str, Any]]:
    cfg = _load_site_settings()
    tz = pytz.timezone(DEFAULT_TIMEZONE)
    now_local = datetime.now(tz)
    today_str = now_local.strftime("%Y-%m-%d")
    resolved_date = (target_date or "").strip() or today_str
    resolved_edition = normalize_edition(edition, default="evening" if now_local.hour >= 15 else "morning")
    meta = EDITION_META[resolved_edition]

    morning_time = str(cfg.get("briefing_morning_time") or "07:00")
    evening_time = str(cfg.get("briefing_evening_time") or "19:00")
    window_info = compute_briefing_window(resolved_date, resolved_edition, morning_time, evening_time)

    target_channel = (channel or "").strip() or None
    requested_model = (model or "").strip() or (cfg.get("briefing_model") or "").strip() or get_effective_default_model()

    session = get_session()
    try:
        all_items = _collect_stream_entries(session)
        window_items = _filter_items_for_briefing_window(all_items, window_info, channel=target_channel)

        if not window_items:
            if raise_if_empty:
                raise HTTPException(
                    status_code=400,
                    detail=f"{resolved_date} {meta['full_label']}收录时段（{window_info['window_label']}）暂无已转发消息",
                )
            return None

        channels_used = sorted({it["source_channel"] for it in window_items})
        digest_input_lines = []
        for idx, it in enumerate(window_items[:80], 1):
            body = _strip_markdown_for_preview(it["content"])[:420]
            digest_input_lines.append(f"[{idx}] ({it['source_channel']} · {it['created_display']}) {body}")
        digest_input = "\n".join(digest_input_lines)

        custom_prompt = str(cfg.get(f"briefing_{resolved_edition}_prompt") or "").strip()
        prompt = build_briefing_ai_prompt(
            edition=resolved_edition,
            resolved_date=resolved_date,
            window_label=window_info["window_label"],
            custom_prompt=custom_prompt,
        )

        title = ""
        lead = ""
        highlights: List[Dict[str, str]] = []
        content = ""
        model_used = requested_model

        try:
            from ai import get_ai_provider

            provider = await get_ai_provider(requested_model)
            raw = await provider.process_message(message=digest_input, prompt=prompt, model=requested_model)
            if not raw or raw.startswith("AI处理失败"):
                raise RuntimeError(raw or "AI 返回空内容")

            fence = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", raw, flags=re.S | re.I)
            candidate = (
                fence.group(1)
                if fence
                else (re.search(r"\{.*\}", raw, flags=re.S).group(0) if re.search(r"\{.*\}", raw, flags=re.S) else "")
            )
            parsed = json.loads(candidate) if candidate else {}
            title = format_briefing_title(
                str(parsed.get("title") or f"{resolved_date} {meta['full_label']}"),
                resolved_edition,
                resolved_date,
            )
            lead = str(parsed.get("lead") or "").strip()
            if isinstance(parsed.get("highlights"), list):
                highlights = [
                    {
                        "tag": str(h.get("tag") or "").strip()[:16],
                        "topic": str(h.get("topic") or "").strip(),
                        "summary": str(h.get("summary") or "").strip(),
                        "channel": str(h.get("channel") or "").strip(),
                    }
                    for h in parsed["highlights"]
                    if isinstance(h, dict) and (h.get("topic") or h.get("summary"))
                ][:6]
            content = str(parsed.get("content") or raw).strip()
        except Exception as ai_err:
            logger.info(f"AI 生成{meta['full_label']}降级为结构化摘要: {ai_err}")
            fallback = _build_heuristic_briefing(resolved_date, window_items, resolved_edition, window_info)
            title = fallback["title"]
            lead = fallback["lead"]
            highlights = fallback["highlights"]
            content = fallback["content"]
            model_used = f"结构化速览（AI 未就绪: {str(ai_err)[:60]}）"

        row = DailyBriefing(
            briefing_date=resolved_date,
            edition=resolved_edition,
            window_start=window_info["window_start"],
            window_end=window_info["window_end"],
            title=title,
            lead=lead,
            content=content,
            highlights_json=json.dumps(highlights, ensure_ascii=False),
            source_count=len(channels_used),
            message_count=len(window_items),
            model_used=model_used,
            rule_id=None,
            emailed_at=None,
            emailed_count=0,
            created_at=datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S"),
        )
        session.add(row)
        session.commit()
        briefing_id = row.id
        serialized = _serialize_briefing(row)
    finally:
        session.close()

    if send_email_flag:
        try:
            delivery = await dispatch_briefing_emails(
                briefing_id=briefing_id,
                site_title=cfg.get("title") or "Signal",
                site_url=WEB_SITE_URL or "",
                trigger_type=trigger_type,
            )
            serialized["email_delivery"] = delivery
            if delivery.get("sent_count"):
                serialized["emailed_count"] = int(delivery["sent_count"])
        except Exception as mail_err:
            logger.warning(f"{meta['full_label']}自动邮件推送异常: {mail_err}")
            serialized["email_delivery"] = {"skipped": True, "reason": str(mail_err)[:160]}

    return serialized


async def _run_scheduled_edition_if_due(cfg: Dict[str, Any], edition: str, now: datetime) -> None:
    ed = normalize_edition(edition)
    meta = EDITION_META[ed]
    if not cfg.get(f"briefing_{ed}_enabled", True):
        return

    fallback = "07:00" if ed == "morning" else "19:00"
    sched = _validate_hhmm(str(cfg.get(f"briefing_{ed}_time") or fallback), fallback=fallback)
    hh, mm = (int(x) for x in sched.split(":"))
    today_str = now.strftime("%Y-%m-%d")

    if cfg.get(f"briefing_{ed}_last_run_date") == today_str:
        return

    scheduled_dt = now.replace(hour=hh, minute=mm, second=0, microsecond=0)
    # Only auto-run within [scheduled_dt, scheduled_dt + 2h] so deploying at 20:00 never fires a stale 07:00 morning email
    if not (scheduled_dt <= now <= scheduled_dt + timedelta(hours=2)):
        return

    # Guard against duplicate DB generation if already created today for this edition
    session = get_session()
    try:
        exists_today = (
            session.query(DailyBriefing)
            .filter(DailyBriefing.briefing_date == today_str, DailyBriefing.edition == ed)
            .first()
        )
    finally:
        session.close()

    if exists_today is not None:
        _save_site_settings(
            {
                f"briefing_{ed}_last_run_date": today_str,
                f"briefing_{ed}_last_run_at": now.strftime("%Y-%m-%d %H:%M:%S"),
                f"briefing_{ed}_last_status": f"今日{meta['label']}已存在：{exists_today.title}",
            }
        )
        return

    now_disp = now.strftime("%Y-%m-%d %H:%M:%S")
    _save_site_settings(
        {
            f"briefing_{ed}_last_run_date": today_str,
            f"briefing_{ed}_last_run_at": now_disp,
            f"briefing_{ed}_last_status": f"正在生成今日{meta['label']}...",
        }
    )

    auto_send = bool(cfg.get("briefing_email_auto_send", True)) and is_email_delivery_configured()
    try:
        briefing = await generate_and_store_daily_briefing(
            target_date=today_str,
            edition=ed,
            model=cfg.get("briefing_model") or None,
            raise_if_empty=False,
            send_email_flag=auto_send,
            trigger_type="auto",
        )
        if briefing:
            mail_note = ""
            delivery = briefing.get("email_delivery") or {}
            if auto_send and not delivery.get("skipped"):
                mail_note = f"；已邮件推送 {delivery.get('sent_count', 0)}/{delivery.get('total_recipients', 0)} 人"
            status_msg = f"已自动更新：{briefing['title']}（{briefing['model_used']}）{mail_note}"
            logger.info(f"{meta['full_label']}定时任务完成 ({sched}): {briefing['title']}{mail_note}")
        else:
            status_msg = f"{today_str} {meta['label']}时段暂无消息，已跳过"
            logger.info(f"{meta['full_label']}定时任务 ({sched}): {status_msg}")

        patch = {
            f"briefing_{ed}_last_run_date": today_str,
            f"briefing_{ed}_last_run_at": datetime.now(now.tzinfo).strftime("%Y-%m-%d %H:%M:%S"),
            f"briefing_{ed}_last_status": status_msg,
        }
        if ed == "evening":
            patch["briefing_last_run_date"] = today_str
            patch["briefing_last_run_at"] = patch["briefing_evening_last_run_at"]
            patch["briefing_last_status"] = status_msg
        _save_site_settings(patch)
    except Exception as exc:
        logger.error(f"{meta['full_label']}定时任务执行失败: {exc}")
        _save_site_settings(
            {
                f"briefing_{ed}_last_run_date": today_str,
                f"briefing_{ed}_last_run_at": datetime.now(now.tzinfo).strftime("%Y-%m-%d %H:%M:%S"),
                f"briefing_{ed}_last_status": f"执行异常：{str(exc)[:100]}",
            }
        )


async def run_daily_briefing_scheduler_tick() -> None:
    """Check whether today's Morning (07:00) or Evening (19:00) briefing is due."""
    cfg = _load_site_settings()
    if not cfg.get("briefing_auto_enabled", True):
        return
    tz = pytz.timezone(DEFAULT_TIMEZONE)
    now = datetime.now(tz)
    await _run_scheduled_edition_if_due(cfg, "morning", now)
    # Reload fresh config between checks
    cfg = _load_site_settings()
    await _run_scheduled_edition_if_due(cfg, "evening", now)


async def daily_briefing_scheduler_loop() -> None:
    """Background asyncio loop that checks every 30s for Morning (07:00) & Evening (19:00) briefings."""
    logger.info(f"每日早晚报定时更新器已启动（时区: {DEFAULT_TIMEZONE}，默认早报 07:00 / 晚报 19:00）")
    await asyncio.sleep(5)
    while True:
        try:
            await run_daily_briefing_scheduler_tick()
        except asyncio.CancelledError:
            raise
        except Exception as e:
            logger.debug(f"每日早晚报定时检查异常: {e}")
        await asyncio.sleep(30)


@api_router.get("/briefings/default-prompts")
def get_default_briefing_prompts(user: User = Depends(require_user)):
    return {
        "morning": DEFAULT_MORNING_PROMPT,
        "evening": DEFAULT_EVENING_PROMPT,
    }


@api_router.post("/briefings/generate")
async def generate_daily_briefing(
    payload: Optional[BriefingGenerateRequest] = None,
    user: User = Depends(require_user),
):
    tz = pytz.timezone(DEFAULT_TIMEZONE)
    now = datetime.now(tz)
    ed = normalize_edition(payload.edition if payload else None, default="evening" if now.hour >= 15 else "morning")
    briefing = await generate_and_store_daily_briefing(
        target_date=payload.date if payload else None,
        edition=ed,
        model=payload.model if payload else None,
        channel=payload.channel if payload else None,
        raise_if_empty=True,
        send_email_flag=bool(payload.send_email) if payload else False,
        trigger_type="manual",
    )
    if briefing and briefing.get("briefing_date") == now.strftime("%Y-%m-%d"):
        status_msg = f"手动更新：{briefing['title']}"
        delivery = briefing.get("email_delivery") or {}
        if delivery and not delivery.get("skipped"):
            status_msg += f"（已推送 {delivery.get('sent_count', 0)}/{delivery.get('total_recipients', 0)} 人）"
        patch = {
            f"briefing_{ed}_last_run_date": briefing["briefing_date"],
            f"briefing_{ed}_last_run_at": now.strftime("%Y-%m-%d %H:%M:%S"),
            f"briefing_{ed}_last_status": status_msg,
        }
        if ed == "evening":
            patch["briefing_last_run_date"] = briefing["briefing_date"]
            patch["briefing_last_run_at"] = patch["briefing_evening_last_run_at"]
            patch["briefing_last_status"] = status_msg
        _save_site_settings(patch)
    return {"success": True, "briefing": briefing}


@api_router.post("/briefings/{briefing_id}/send-email")
async def send_briefing_email_endpoint(
    briefing_id: int,
    payload: Optional[BriefingEmailSendRequest] = None,
    user: User = Depends(require_user),
):
    cfg = _load_site_settings()
    test_addr = (payload.test_email or "").strip() if payload else ""
    try:
        result = await dispatch_briefing_emails(
            briefing_id=briefing_id,
            site_title=cfg.get("title") or "Signal",
            site_url=WEB_SITE_URL or "",
            trigger_type="test" if test_addr else "manual",
            test_email=test_addr or None,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"发送简报邮件失败: {str(e)[:180]}")

    if result.get("skipped"):
        raise HTTPException(status_code=400, detail=result.get("reason") or "未满足邮件推送条件")
    return {"success": True, "delivery": result}


@api_router.delete("/briefings/{briefing_id}")
def delete_briefing(briefing_id: int, user: User = Depends(require_user)):
    session = get_session()
    try:
        row = session.query(DailyBriefing).filter(DailyBriefing.id == briefing_id).first()
        if not row:
            raise HTTPException(status_code=404, detail="简报记录不存在")
        session.delete(row)
        session.commit()
        return {"success": True}
    finally:
        session.close()


# -------------------- User Email Subscriptions & RFC 8058 Unsubscribe --------------------

@api_router.put("/me/subscriptions")
def update_my_subscriptions(
    payload: UserSubscriptionUpdate,
    user: User = Depends(require_authenticated_user),
):
    session = get_session()
    try:
        db_user = session.query(User).filter(User.id == user.id).first()
        if not db_user:
            raise HTTPException(status_code=404, detail="账号不存在")
        if payload.briefing_morning is not None:
            db_user.briefing_morning = bool(payload.briefing_morning)
        if payload.briefing_evening is not None:
            db_user.briefing_evening = bool(payload.briefing_evening)
        if payload.display_name is not None and payload.display_name.strip():
            db_user.display_name = payload.display_name.strip()[:48]
        if not getattr(db_user, "unsubscribe_token", None):
            db_user.unsubscribe_token = secrets.token_urlsafe(24)
        session.commit()
        return {"success": True, **_serialize_user_auth(db_user, True)}
    finally:
        session.close()


def _apply_subscription_token_change(token: str, scope: str, subscribe: bool) -> Tuple[bool, str]:
    clean_tok = (token or "").strip()
    clean_scope = (scope or "all").strip().lower()
    if clean_scope not in ("all", "morning", "evening"):
        clean_scope = "all"
    if not clean_tok or len(clean_tok) < 12:
        return False, "退订凭证无效或已过期，请直接登录站点在账号中心管理订阅偏好。"

    session = get_session()
    try:
        u = session.query(User).filter(User.unsubscribe_token == clean_tok).first()
        if not u:
            return False, "未找到对应的订阅记录，链接可能已失效或账号已注销。"

        if clean_scope == "morning":
            u.briefing_morning = subscribe
            label = "每日早报（07:00）"
        elif clean_scope == "evening":
            u.briefing_evening = subscribe
            label = "每日晚报（19:00）"
        else:
            u.briefing_morning = subscribe
            u.briefing_evening = subscribe
            label = "全部早报与晚报"

        session.commit()
        masked_email = u.email or u.username
        if subscribe:
            return True, f"已为 {masked_email} 恢复订阅「{label}」邮件推送，您可随时在邮件底部或账号中心再次退订。"
        return True, f"已为 {masked_email} 取消「{label}」邮件推送，后续将不再向该邮箱发送对应期刊。"
    finally:
        session.close()


@api_router.get("/public/unsubscribe", response_class=HTMLResponse)
def public_unsubscribe_get(token: str = "", scope: str = "all"):
    site = _load_site_settings()
    ok, msg = _apply_subscription_token_change(token, scope, subscribe=False)
    page = render_unsubscribe_html(
        site_title=site.get("title") or "Signal",
        site_url=WEB_SITE_URL or "/",
        token=token,
        scope=scope,
        ok=ok,
        message=msg,
        can_resubscribe=ok,
    )
    return HTMLResponse(content=page, status_code=200 if ok else 400)


async def _extract_token_and_scope(request: Request, token: str, scope: str) -> Tuple[str, str]:
    tok = (token or "").strip()
    sc = (scope or "").strip()
    if tok and sc:
        return tok, sc
    try:
        raw_body = (await request.body()).decode("utf-8", errors="ignore").strip()
        if raw_body:
            ct = (request.headers.get("content-type") or "").lower()
            if "application/json" in ct or raw_body.startswith("{"):
                data = json.loads(raw_body)
                if isinstance(data, dict):
                    tok = tok or str(data.get("token") or "").strip()
                    sc = sc or str(data.get("scope") or "").strip()
            else:
                from urllib.parse import parse_qs

                parsed = parse_qs(raw_body, keep_blank_values=False)
                tok = tok or (parsed.get("token", [""])[0] or "").strip()
                sc = sc or (parsed.get("scope", [""])[0] or "").strip()
    except Exception:
        pass
    return tok, sc or "all"


@api_router.post("/public/unsubscribe")
async def public_unsubscribe_post(request: Request, token: str = "", scope: str = "all"):
    """RFC 8058 One-Click List-Unsubscribe POST endpoint (supports query, form-urlencoded, and JSON)."""
    tok, sc = await _extract_token_and_scope(request, token, scope)
    ok, msg = _apply_subscription_token_change(tok, sc, subscribe=False)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"success": True, "message": msg}


@api_router.post("/public/resubscribe", response_class=HTMLResponse)
async def public_resubscribe_post(request: Request, token: str = "", scope: str = "all"):
    tok, sc = await _extract_token_and_scope(request, token, scope)
    site = _load_site_settings()
    ok, msg = _apply_subscription_token_change(tok, sc, subscribe=True)
    page = render_unsubscribe_html(
        site_title=site.get("title") or "Signal",
        site_url=WEB_SITE_URL or "/",
        token=tok,
        scope=sc,
        ok=ok,
        message=msg,
        can_resubscribe=False,
    )
    return HTMLResponse(content=page, status_code=200 if ok else 400)


# -------------------- Admin User Dashboard --------------------

@api_router.get("/admin/users")
def admin_list_users(
    q: Optional[str] = None,
    role: Optional[str] = None,
    verified: Optional[str] = None,
    subscribed: Optional[str] = None,
    page: int = 1,
    page_size: int = 20,
    user: User = Depends(require_user),
):
    session = get_session()
    try:
        all_users = session.query(User).order_by(desc(User.id)).all()

        # Bookmark counts per user
        bm_rows = (
            session.query(UserBookmark.user_id, func.count(UserBookmark.id))
            .group_by(UserBookmark.user_id)
            .all()
        )
        bm_map = {uid: int(cnt) for uid, cnt in bm_rows}

        # Summary KPIs across all users
        total_users = len(all_users)
        admin_count = sum(1 for u in all_users if (u.role or "admin") == "admin")
        reader_count = total_users - admin_count
        verified_email_count = sum(1 for u in all_users if u.email and u.email_verified)
        disabled_count = sum(1 for u in all_users if getattr(u, "is_disabled", False))

        def _is_active_sub(u: User, ed: str) -> bool:
            if getattr(u, "is_disabled", False) or not (u.email and u.email_verified):
                return False
            return bool(getattr(u, f"briefing_{ed}", True))

        morning_subscribers = sum(1 for u in all_users if _is_active_sub(u, "morning"))
        evening_subscribers = sum(1 for u in all_users if _is_active_sub(u, "evening"))
        active_subscribers = sum(
            1 for u in all_users if _is_active_sub(u, "morning") or _is_active_sub(u, "evening")
        )

        # Filtering
        filtered = all_users
        if role in ("admin", "reader"):
            filtered = [u for u in filtered if (u.role or "admin") == role]
        if verified == "yes":
            filtered = [u for u in filtered if u.email and u.email_verified]
        elif verified == "no":
            filtered = [u for u in filtered if not (u.email and u.email_verified)]
        if subscribed == "morning":
            filtered = [u for u in filtered if _is_active_sub(u, "morning")]
        elif subscribed == "evening":
            filtered = [u for u in filtered if _is_active_sub(u, "evening")]
        elif subscribed == "any":
            filtered = [u for u in filtered if _is_active_sub(u, "morning") or _is_active_sub(u, "evening")]
        elif subscribed == "none":
            filtered = [u for u in filtered if not (_is_active_sub(u, "morning") or _is_active_sub(u, "evening"))]

        if q and q.strip():
            needle = q.strip().lower()
            filtered = [
                u
                for u in filtered
                if needle in (u.username or "").lower()
                or needle in (u.display_name or "").lower()
                or needle in (u.email or "").lower()
            ]

        total_filtered = len(filtered)
        page = max(1, page)
        page_size = max(1, min(100, page_size))
        start = (page - 1) * page_size
        page_users = filtered[start : start + page_size]

        serialized_users = []
        for u in page_users:
            created_disp = _utc_str_to_local_parts(u.created_at)["display"] if u.created_at else None
            last_login_disp = (
                _utc_str_to_local_parts(u.last_login_at)["display"]
                if getattr(u, "last_login_at", None)
                else None
            )
            serialized_users.append(
                {
                    "id": u.id,
                    "username": u.username,
                    "display_name": u.display_name or u.username,
                    "email": u.email or "",
                    "email_verified": bool(u.email_verified),
                    "role": u.role or "admin",
                    "is_disabled": bool(getattr(u, "is_disabled", False)),
                    "briefing_morning": bool(getattr(u, "briefing_morning", True)),
                    "briefing_evening": bool(getattr(u, "briefing_evening", True)),
                    "bookmark_count": bm_map.get(u.id, 0),
                    "created_at": created_disp,
                    "last_login_at": last_login_disp,
                    "is_self": u.id == user.id,
                }
            )

        # Recent email delivery logs & 30d delivery stats
        cutoff_30d = (datetime.utcnow() - timedelta(days=30)).strftime("%Y-%m-%d %H:%M:%S")
        recent_logs = (
            session.query(BriefingDeliveryLog)
            .order_by(desc(BriefingDeliveryLog.id))
            .limit(25)
            .all()
        )
        logs_30d = (
            session.query(BriefingDeliveryLog)
            .filter(BriefingDeliveryLog.created_at >= cutoff_30d)
            .all()
        )
        sent_30d = sum(int(l.sent_count or 0) for l in logs_30d)
        failed_30d = sum(int(l.failed_count or 0) for l in logs_30d)

        # Latest morning & evening briefings for quick admin dispatch
        latest_briefings = []
        for ed in ("morning", "evening"):
            b_row = (
                session.query(DailyBriefing)
                .filter(DailyBriefing.edition == ed)
                .order_by(desc(DailyBriefing.briefing_date), desc(DailyBriefing.id))
                .first()
            )
            if b_row:
                latest_briefings.append(
                    {
                        "id": b_row.id,
                        "briefing_date": b_row.briefing_date,
                        "edition": ed,
                        "edition_label": EDITION_META[ed]["full_label"],
                        "title": b_row.title,
                        "emailed_at": _utc_str_to_local_parts(b_row.emailed_at)["display"] if b_row.emailed_at else None,
                        "emailed_count": int(b_row.emailed_count or 0),
                    }
                )

        return {
            "summary": {
                "total_users": total_users,
                "admin_count": admin_count,
                "reader_count": reader_count,
                "verified_email_count": verified_email_count,
                "disabled_count": disabled_count,
                "morning_subscribers": morning_subscribers,
                "evening_subscribers": evening_subscribers,
                "active_subscribers": active_subscribers,
                "email_configured": is_email_delivery_configured(),
                "sent_30d": sent_30d,
                "failed_30d": failed_30d,
                "batches_30d": len(logs_30d),
            },
            "items": serialized_users,
            "total": total_filtered,
            "page": page,
            "page_size": page_size,
            "delivery_logs": [
                {
                    "id": l.id,
                    "briefing_id": l.briefing_id,
                    "briefing_date": l.briefing_date,
                    "edition": l.edition,
                    "edition_label": EDITION_META.get(l.edition, EDITION_META["evening"])["label"],
                    "trigger_type": l.trigger_type,
                    "total_recipients": int(l.total_recipients or 0),
                    "sent_count": int(l.sent_count or 0),
                    "failed_count": int(l.failed_count or 0),
                    "error_summary": l.error_summary or "",
                    "created_at": _utc_str_to_local_parts(l.created_at)["display"],
                }
                for l in recent_logs
            ],
            "latest_briefings": latest_briefings,
        }
    finally:
        session.close()


@api_router.patch("/admin/users/{user_id}")
def admin_update_user(
    user_id: int,
    payload: AdminUserUpdate,
    admin_user: User = Depends(require_user),
):
    session = get_session()
    try:
        target = session.query(User).filter(User.id == user_id).first()
        if not target:
            raise HTTPException(status_code=404, detail="用户不存在")

        active_admins = (
            session.query(User)
            .filter(
                (User.role == "admin") | (User.role.is_(None)),
                (User.is_disabled == False) | (User.is_disabled.is_(None)),  # noqa: E712
            )
            .count()
        )
        target_is_admin = (target.role or "admin") == "admin"

        if payload.is_disabled is not None:
            if target.id == admin_user.id and payload.is_disabled:
                raise HTTPException(status_code=400, detail="不能禁用当前正在使用的管理员账号")
            if target_is_admin and payload.is_disabled and active_admins <= 1:
                raise HTTPException(status_code=400, detail="系统至少需保留一名可用管理员")
            target.is_disabled = bool(payload.is_disabled)

        if payload.role is not None:
            new_role = payload.role.strip().lower()
            if new_role not in ("admin", "reader"):
                raise HTTPException(status_code=400, detail="角色仅支持 admin 或 reader")
            if target.id == admin_user.id and new_role != "admin":
                raise HTTPException(status_code=400, detail="不能将当前登录的管理员降级为普通成员")
            if target_is_admin and new_role != "admin" and active_admins <= 1:
                raise HTTPException(status_code=400, detail="系统至少需保留一名管理员")
            target.role = new_role

        if payload.briefing_morning is not None:
            target.briefing_morning = bool(payload.briefing_morning)
        if payload.briefing_evening is not None:
            target.briefing_evening = bool(payload.briefing_evening)
        if payload.display_name is not None and payload.display_name.strip():
            target.display_name = payload.display_name.strip()[:48]

        session.commit()
        return {"success": True, "id": target.id}
    finally:
        session.close()


@api_router.delete("/admin/users/{user_id}")
def admin_delete_user(user_id: int, admin_user: User = Depends(require_user)):
    session = get_session()
    try:
        target = session.query(User).filter(User.id == user_id).first()
        if not target:
            raise HTTPException(status_code=404, detail="用户不存在")
        if target.id == admin_user.id:
            raise HTTPException(status_code=400, detail="不能删除当前正在登录的管理员账号")
        if (target.role or "admin") == "admin":
            admin_cnt = session.query(User).filter((User.role == "admin") | (User.role.is_(None))).count()
            if admin_cnt <= 1:
                raise HTTPException(status_code=400, detail="系统至少需保留一名管理员")

        session.query(UserBookmark).filter(UserBookmark.user_id == target.id).delete(synchronize_session=False)
        session.delete(target)
        session.commit()
        return {"success": True}
    finally:
        session.close()

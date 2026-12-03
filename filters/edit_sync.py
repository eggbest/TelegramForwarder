import json
import logging
import time
from datetime import datetime
from typing import List, Optional

from sqlalchemy.orm import joinedload
from telethon.errors import MessageAuthorRequiredError, MessageIdInvalidError, MessageNotModifiedError

from enums.enums import PreviewMode
from filters.context import MessageContext
from models.models import AuditLog, ForwardedMessageMapping, ForwardRule, get_session
from utils.r2_storage import get_news_retention_days

logger = logging.getLogger(__name__)


def _mapping_retention_seconds() -> int:
    # Retain news records on server for 6 months (180 days by default)
    return get_news_retention_days() * 24 * 3600


def _message_has_real_media(msg) -> bool:
    """Return True only for actual photo/file/video/audio/voice media (not pure link webpage previews)."""
    media = getattr(msg, "media", None)
    if not media:
        return False
    return any(
        getattr(media, attr, None) is not None
        for attr in ("photo", "document", "video", "audio", "voice")
    )


def _chat_id_candidates(raw_chat_id) -> List[str]:
    """Generate normalized Telegram chat ID variants (e.g. 12345, 10012345, -10012345) so lookups never miss."""
    s = str(raw_chat_id).strip()
    digits = s.lstrip("-")
    base = digits[3:] if digits.startswith("100") and len(digits) > 6 else digits
    candidates = {s, digits, base}
    if base:
        candidates.add(f"100{base}")
        candidates.add(f"-100{base}")
        candidates.add(f"-{base}")
    return [c for c in candidates if c]


def _build_source_link(event, chat_id_str: str) -> str:
    try:
        chat = getattr(event, "chat", None)
        msg_id = getattr(getattr(event, "message", None), "id", None)
        if not msg_id:
            return ""
        username = getattr(chat, "username", None)
        if username:
            return f"https://t.me/{username}/{msg_id}"
        digits = str(chat_id_str).lstrip("-")
        if digits.startswith("100") and len(digits) > 6:
            digits = digits[3:]
        if digits:
            return f"https://t.me/c/{digits}/{msg_id}"
    except Exception:
        pass
    return ""


def record_forwarded_mapping(context: MessageContext, audit_log_id: Optional[int] = None) -> None:
    """Persist source -> target message ID mapping after a successful forward."""
    sent_msgs = getattr(context, "forwarded_messages", None) or []
    if not sent_msgs:
        return

    event = getattr(context, "event", None)
    src_msg = getattr(event, "message", None)
    if not src_msg or not getattr(src_msg, "id", None):
        return

    rule = context.rule
    target_chat = getattr(rule, "target_chat", None)
    source_chat = getattr(rule, "source_chat", None)
    if not target_chat:
        return

    first_sent = sent_msgs[0]
    target_msg_id = getattr(first_sent, "id", None)
    if not target_msg_id:
        return

    now_ts = int(time.time())
    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    final_text = getattr(context, "final_sent_text", None)
    if final_text is None:
        final_text = (
            (context.sender_info or "")
            + (context.message_text or "")
            + (context.time_info or "")
            + (context.original_link or "")
        )

    src_chat_id = str(getattr(source_chat, "telegram_chat_id", None) or context.chat_id)
    source_link = _build_source_link(event, src_chat_id)
    uploaded_urls = [u for u in (getattr(context, "uploaded_media_urls", None) or []) if isinstance(u, str) and u.strip()]
    has_media_flag = bool(
        uploaded_urls
        or getattr(context, "has_real_media", False)
        or context.is_media_group
        or context.media_files
        or _message_has_real_media(src_msg)
    )

    session = None
    try:
        session = get_session()
        mapping = ForwardedMessageMapping(
            rule_id=rule.id,
            source_chat_id=src_chat_id,
            source_message_id=int(src_msg.id),
            source_grouped_id=str(src_msg.grouped_id) if getattr(src_msg, "grouped_id", None) else None,
            target_chat_id=str(target_chat.telegram_chat_id),
            target_message_id=int(target_msg_id),
            use_bot=bool(rule.use_bot),
            is_media=has_media_flag,
            media_urls_json=json.dumps(uploaded_urls, ensure_ascii=False) if uploaded_urls else None,
            source_chat_name=getattr(source_chat, "name", None) or src_chat_id,
            target_chat_name=getattr(target_chat, "name", None) or str(target_chat.telegram_chat_id),
            source_link=source_link or None,
            original_text=(context.original_message_text or "")[:4000],
            forwarded_text=(final_text or "")[:4000],
            edit_count=0,
            last_edited_at=None,
            created_at=now_str,
            created_ts=now_ts,
            audit_log_id=audit_log_id,
        )
        session.add(mapping)
        # Lightweight pruning of expired mappings (>180d / 6 months)
        cutoff = now_ts - _mapping_retention_seconds()
        session.query(ForwardedMessageMapping).filter(ForwardedMessageMapping.created_ts < cutoff).delete()
        session.commit()
        logger.info(
            f"已记录消息映射: 规则#{rule.id} 源({src_chat_id}:{src_msg.id}) -> 目标({target_chat.telegram_chat_id}:{target_msg_id})"
        )
    except Exception as exc:
        logger.debug(f"保存转发消息映射失败（不影响主流程）: {exc}")
    finally:
        if session:
            session.close()


async def _resolve_target_chat_id(client, raw_target_chat_id: str) -> int:
    target_id = int(raw_target_chat_id)
    try:
        await client.get_entity(target_id)
        return target_id
    except Exception:
        if not str(target_id).startswith("-100"):
            try:
                super_id = int(f"-100{abs(target_id)}")
                await client.get_entity(super_id)
                return super_id
            except Exception:
                pass
    return target_id


async def _rebuild_edited_text(client, event, chat_id: str, rule: ForwardRule) -> Optional[str]:
    """Re-run non-sending text filters (Replace / AIModeration / AI / Info) on an edited message."""
    from filters.ai_filter import AIFilter
    from filters.ai_moderation_filter import AIModerationFilter
    from filters.info_filter import InfoFilter
    from filters.replace_filter import ReplaceFilter

    ctx = MessageContext(client, event, chat_id, rule)
    # Run replace -> AI moderation -> AI rewrite -> info templates
    for flt in (ReplaceFilter(), AIModerationFilter(), AIFilter(), InfoFilter()):
        ok = await flt.process(ctx)
        if not ok:
            logger.info(f"编辑同步：规则 #{rule.id} 在 {flt.name} 阶段被拦截，跳过修改已转发消息")
            return None

    return (
        (ctx.sender_info or "")
        + (ctx.message_text or "")
        + (ctx.time_info or "")
        + (ctx.original_link or "")
    )


async def handle_message_edited(event, user_client, bot_client) -> None:
    """
    监听源频道/群组的消息编辑事件：
    查找对应已转发消息，对开启了 sync_edit 且处于时间窗口（默认 24 小时）内的规则，同步修改目标消息与前端信息流。
    """
    msg = getattr(event, "message", None)
    if not msg or not getattr(msg, "id", None):
        return

    try:
        chat = await event.get_chat()
        raw_chat_id = abs(chat.id)
    except Exception:
        raw_chat_id = abs(getattr(event, "chat_id", 0) or 0)

    if not raw_chat_id:
        return

    candidates = _chat_id_candidates(raw_chat_id)
    grouped_id = str(msg.grouped_id) if getattr(msg, "grouped_id", None) else None
    now_ts = int(time.time())
    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")

    session = get_session()
    try:
        q = session.query(ForwardedMessageMapping).filter(
            ForwardedMessageMapping.source_chat_id.in_(candidates)
        )
        if grouped_id:
            mappings = q.filter(
                (ForwardedMessageMapping.source_message_id == int(msg.id))
                | (ForwardedMessageMapping.source_grouped_id == grouped_id)
            ).all()
        else:
            mappings = q.filter(ForwardedMessageMapping.source_message_id == int(msg.id)).all()

        if not mappings:
            return

        for mapping in mappings:
            rule = (
                session.query(ForwardRule)
                .options(
                    joinedload(ForwardRule.source_chat),
                    joinedload(ForwardRule.target_chat),
                    joinedload(ForwardRule.replace_rules),
                    joinedload(ForwardRule.keywords),
                )
                .filter(ForwardRule.id == mapping.rule_id)
                .first()
            )
            if not rule or not rule.enable_rule:
                continue

            if not getattr(rule, "sync_edit", False):
                logger.debug(f"规则 #{rule.id} 未开启原消息编辑同步，跳过消息 {msg.id}")
                continue

            window_hours = int(getattr(rule, "sync_edit_window_hours", 24) or 24)
            age_seconds = now_ts - int(mapping.created_ts or 0)
            if age_seconds > window_hours * 3600:
                logger.info(
                    f"规则 #{rule.id} 消息 {msg.id} 已超过 {window_hours}h 编辑同步窗口（已过去 {age_seconds // 3600}h），跳过"
                )
                continue

            target_client = bot_client if mapping.use_bot else user_client
            new_text = await _rebuild_edited_text(target_client, event, str(raw_chat_id), rule)
            if new_text is None:
                continue

            if (new_text or "").strip() == (mapping.forwarded_text or "").strip():
                logger.debug(f"规则 #{rule.id} 编辑后内容无变化，跳过更新")
                continue

            parse_mode = rule.message_mode.value if hasattr(rule.message_mode, "value") else str(rule.message_mode)
            link_preview = {
                PreviewMode.ON: True,
                PreviewMode.OFF: False,
                PreviewMode.FOLLOW: getattr(msg, "media", None) is not None,
            }.get(rule.is_preview, False)

            try:
                resolved_target_id = await _resolve_target_chat_id(target_client, mapping.target_chat_id)
                edit_kwargs = {"parse_mode": parse_mode}
                if not mapping.is_media:
                    edit_kwargs["link_preview"] = link_preview

                await target_client.edit_message(
                    resolved_target_id,
                    mapping.target_message_id,
                    new_text,
                    **edit_kwargs,
                )
                mapping.original_text = (msg.text or "")[:4000]
                mapping.forwarded_text = (new_text or "")[:4000]
                mapping.edit_count = int(mapping.edit_count or 0) + 1
                mapping.last_edited_at = now_str

                if mapping.audit_log_id:
                    audit_row = session.query(AuditLog).filter(AuditLog.id == mapping.audit_log_id).first()
                    if audit_row:
                        audit_row.original_text = mapping.original_text
                        audit_row.processed_text = mapping.forwarded_text

                session.commit()
                logger.info(
                    f"[编辑同步成功] 规则#{rule.id} 已更新目标消息 {resolved_target_id}:{mapping.target_message_id}（第 {mapping.edit_count} 次）"
                )
            except MessageNotModifiedError:
                logger.debug(f"目标消息 {mapping.target_message_id} 内容未变更")
            except (MessageAuthorRequiredError, MessageIdInvalidError) as e:
                logger.warning(f"规则 #{rule.id} 无法编辑目标消息 {mapping.target_message_id}: {e}")
            except Exception as e:
                logger.error(f"规则 #{rule.id} 同步编辑目标消息失败: {e}", exc_info=True)
    except Exception as exc:
        logger.error(f"处理消息编辑同步时出错: {exc}", exc_info=True)
    finally:
        session.close()

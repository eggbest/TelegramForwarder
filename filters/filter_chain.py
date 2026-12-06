import logging
from datetime import datetime

from filters.base_filter import BaseFilter
from filters.context import MessageContext
from models.models import AuditLog, get_session

logger = logging.getLogger(__name__)


def _record_audit_log(context: MessageContext, final_status: str, stage: str):
    session = None
    try:
        session = get_session()
        rule = context.rule
        src_name = getattr(getattr(rule, "source_chat", None), "name", None) or str(getattr(rule, "source_chat_id", ""))
        dst_name = getattr(getattr(rule, "target_chat", None), "name", None) or str(getattr(rule, "target_chat_id", ""))
        log = AuditLog(
            rule_id=getattr(rule, "id", None),
            source_chat_name=src_name,
            target_chat_name=dst_name,
            created_at=datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S"),
            status=final_status,
            filter_stage=stage,
            original_text=(context.original_message_text or "")[:4000],
            processed_text=(context.message_text or "")[:4000],
            ai_score=context.ai_score,
            ai_category=context.ai_category,
            ai_reason=context.ai_reason,
            error_message="; ".join(context.errors)[:1000] if context.errors else None,
        )
        session.add(log)
        session.commit()
        return log.id
    except Exception as exc:
        logger.debug(f"写入审计日志失败（不影响主流程）: {exc}")
        return None
    finally:
        if session:
            session.close()


def _infer_block_status(filter_name: str, context: MessageContext) -> str:
    if context.audit_status:
        return context.audit_status
    lowered = filter_name.lower()
    if context.errors or "sender" in lowered:
        return "error"
    if "keyword" in lowered:
        return "blocked_keyword"
    if "media" in lowered:
        return "blocked_media"
    if "dedup" in lowered:
        return "blocked_dedup"
    if "moderation" in lowered or "ai" in lowered:
        return "blocked_ai"
    return "blocked_keyword"


class FilterChain:
    """
    过滤器链，用于组织和执行多个过滤器，并自动记录转发/拦截审计日志
    """

    def __init__(self):
        self.filters = []

    def add_filter(self, filter_obj):
        if not isinstance(filter_obj, BaseFilter):
            raise TypeError("过滤器必须是BaseFilter的子类")
        self.filters.append(filter_obj)
        return self

    async def process(self, client, event, chat_id, rule):
        context = MessageContext(client, event, chat_id, rule)

        logger.info(f"开始过滤器链处理，共 {len(self.filters)} 个过滤器")

        for filter_obj in self.filters:
            try:
                should_continue = await filter_obj.process(context)
                if not should_continue:
                    logger.info(f"过滤器 {filter_obj.name} 中断了处理链")
                    status = _infer_block_status(filter_obj.name, context)
                    _record_audit_log(context, status, context.audit_stage or filter_obj.name)
                    return False
            except Exception as e:
                logger.error(f"过滤器 {filter_obj.name} 处理出错: {str(e)}")
                context.errors.append(f"过滤器 {filter_obj.name} 错误: {str(e)}")
                _record_audit_log(context, "error", filter_obj.name)
                return False

        logger.info("过滤器链处理完成")
        final_status = context.audit_status or "forwarded"
        audit_id = _record_audit_log(context, final_status, context.audit_stage or "SenderFilter")
        try:
            from filters.edit_sync import record_forwarded_mapping
            record_forwarded_mapping(context, audit_log_id=audit_id)
        except Exception as exc:
            logger.debug(f"记录消息映射失败: {exc}")
        return True

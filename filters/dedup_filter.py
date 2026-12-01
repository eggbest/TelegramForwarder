import hashlib
import logging
import re
import time
from typing import Dict, Tuple

from filters.base_filter import BaseFilter

logger = logging.getLogger(__name__)

# In-memory TTL cache: (rule_id, digest) -> expire_timestamp
_DEDUP_CACHE: Dict[Tuple[int, str], float] = {}
_MAX_CACHE_SIZE = 5000


def _normalize_text(text: str) -> str:
    cleaned = re.sub(r"https?://\S+", "", text or "")
    cleaned = re.sub(r"\s+", " ", cleaned).strip().lower()
    return cleaned


def _prune_cache(now: float) -> None:
    if len(_DEDUP_CACHE) < _MAX_CACHE_SIZE:
        return
    expired = [k for k, exp in _DEDUP_CACHE.items() if exp <= now]
    for k in expired:
        _DEDUP_CACHE.pop(k, None)
    if len(_DEDUP_CACHE) >= _MAX_CACHE_SIZE:
        # Remove oldest 25% entries
        ordered = sorted(_DEDUP_CACHE.items(), key=lambda item: item[1])
        for k, _ in ordered[: _MAX_CACHE_SIZE // 4]:
            _DEDUP_CACHE.pop(k, None)


class DedupFilter(BaseFilter):
    """基于文本指纹与时间窗口的消息去重过滤器"""

    async def _process(self, context):
        rule = context.rule
        if not getattr(rule, "enable_dedup", False):
            return True

        normalized = _normalize_text(context.message_text)
        if not normalized:
            return True

        window_minutes = max(1, int(getattr(rule, "dedup_window_minutes", 60) or 60))
        digest = hashlib.sha256(normalized.encode("utf-8")).hexdigest()
        key = (rule.id, digest)
        now = time.time()

        _prune_cache(now)

        expire_at = _DEDUP_CACHE.get(key)
        if expire_at and expire_at > now:
            logger.info(f"规则 #{rule.id} 触发智能去重（窗口 {window_minutes} 分钟），跳过重复消息")
            context.should_forward = False
            context.audit_status = "blocked_dedup"
            context.audit_stage = "DedupFilter"
            context.ai_reason = f"{window_minutes} 分钟内检测到相同/高度相似消息"
            return False

        _DEDUP_CACHE[key] = now + window_minutes * 60
        return True

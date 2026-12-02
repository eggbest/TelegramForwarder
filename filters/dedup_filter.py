import difflib
import hashlib
import logging
import re
import time
import unicodedata
from datetime import datetime, timedelta
from typing import Dict, List, Optional, Set, Tuple
from urllib.parse import parse_qsl, unquote, urlencode, urlsplit

from filters.base_filter import BaseFilter

try:
    import zhconv  # type: ignore
except Exception:
    zhconv = None

logger = logging.getLogger(__name__)

# In-memory TTL stores (hydrated from SQLite on cold start per rule)
# (rule_id, kind, key) -> expire_timestamp
_DEDUP_KEY_CACHE: Dict[Tuple[int, str, str], float] = {}
# rule_id -> list of (normalized_text, expire_timestamp) for fuzzy near-dup checks
_DEDUP_TEXT_RING: Dict[int, List[Tuple[str, float]]] = {}
_HYDRATED_RULES: Set[int] = set()

_MAX_CACHE_SIZE = 10000
_MAX_RING_PER_RULE = 250

_URL_RE = re.compile(r"https?://[^\s<>()\[\]\"']+")
_MD_LINK_RE = re.compile(r"\[([^\]]+)\]\((https?://[^\s)]+)\)")
_LANG_SEGMENT_RE = re.compile(
    r"/(?:trad|simp|zh-hans|zh-hant|zh-cn|zh-tw|zh-hk|big5|gb)(?=/|$)",
    re.IGNORECASE,
)

_IGNORED_URL_HOSTS = {"t.me", "telegram.me"}
_MIRROR_URL_HOSTS = {"telegra.ph"}
_TRACKING_QUERY_KEYS = {
    "at_medium",
    "at_campaign",
    "at_custom1",
    "at_custom2",
    "at_custom3",
    "at_custom4",
    "fbclid",
    "gclid",
    "mc_cid",
    "mc_eid",
    "ocid",
    "ref",
    "src",
    "from",
    "variant",
    "lang",
    "locale",
    "s",
    "si",
    "t",
}
_BOILERPLATE_LINK_LABELS = {
    "telegraph",
    "原文链接",
    "原文連結",
    "频道大全",
    "頻道大全",
    "阅读全文",
    "閱讀全文",
    "来源",
    "來源",
    "source",
}

# Extra cross-strait / HK-TW tech & news vocabulary normalization on top of zhconv
_REGIONAL_TERM_MAP = {
    "輝達": "英伟达",
    "辉达": "英伟达",
    "川普": "特朗普",
    "拜登": "拜登",
    "歐盟": "欧盟",
    "晶片": "芯片",
    "軟體": "软件",
    "硬體": "硬件",
    "網路": "网络",
    "網絡": "网络",
    "資訊": "信息",
    "訊息": "消息",
    "人工智能": "人工智能",
    "人工智慧": "人工智能",
    "伺服器": "服务器",
    "演算法": "算法",
    "記憶體": "内存",
    "處理器": "处理器",
    "雲端": "云端",
    "影片": "视频",
    "支援": "支持",
}


def to_simplified_chinese(text: str) -> str:
    """Convert Traditional Chinese (TW/HK) to Simplified Chinese and unify common regional terms."""
    if not text:
        return ""
    out = text
    for src, dst in _REGIONAL_TERM_MAP.items():
        if src in out:
            out = out.replace(src, dst)
    if zhconv is not None:
        try:
            out = zhconv.convert(out, "zh-cn")
        except Exception:
            pass
    for src, dst in _REGIONAL_TERM_MAP.items():
        if src in out:
            out = out.replace(src, dst)
    return out


def _strip_url_trailing_punct(url: str) -> str:
    return url.rstrip(".,!?;:，。！？；：）】》」』'\"")


def _canonicalize_single_url(raw_url: str) -> Optional[Tuple[str, bool]]:
    """Return (canonical_url, is_mirror) or None if URL is boilerplate/invalid."""
    clean = _strip_url_trailing_punct(raw_url.strip())
    if not clean:
        return None
    try:
        parts = urlsplit(clean)
    except Exception:
        return None

    host = (parts.hostname or "").lower()
    if not host:
        return None
    for prefix in ("www.", "m.", "mobile."):
        if host.startswith(prefix):
            host = host[len(prefix) :]
            break

    if host in _IGNORED_URL_HOSTS:
        return None

    is_mirror = host in _MIRROR_URL_HOSTS
    decoded_path = unquote(parts.path or "")
    # Normalize Traditional/Simplified URL segments:
    # - BBC: /zhongwen/articles/<id>/trad == /zhongwen/articles/<id>/simp
    # - BBC legacy: /zhongwen/trad/world-123 == /zhongwen/simp/world-123
    # - NYT: /usa/20261202/slug/zh-hant/ == /usa/20261202/slug/
    norm_path = _LANG_SEGMENT_RE.sub("", decoded_path)
    norm_path = re.sub(r"/{2,}", "/", norm_path).rstrip("/")

    if is_mirror:
        # Telegraph slugs embed translated title + date + counter (-12-02-3)
        norm_path = to_simplified_chinese(norm_path)
        norm_path = re.sub(r"-\d+$", "", norm_path)

    norm_path = norm_path.lower()

    kept_query = []
    for k, v in parse_qsl(parts.query, keep_blank_values=False):
        kl = k.lower()
        if kl.startswith("utm_") or kl in _TRACKING_QUERY_KEYS:
            continue
        kept_query.append((kl, v))
    kept_query.sort()
    query_str = urlencode(kept_query)

    canonical = f"{host}{norm_path}"
    if query_str:
        canonical = f"{canonical}?{query_str}"
    return canonical, is_mirror


def extract_canonical_urls(text: str) -> List[str]:
    """Extract canonical article URLs (preferring primary publisher URLs over telegra.ph mirrors)."""
    raw_urls: List[str] = []
    for m in _MD_LINK_RE.finditer(text or ""):
        raw_urls.append(m.group(2))
    for m in _URL_RE.finditer(text or ""):
        raw_urls.append(m.group(0))

    primary: List[str] = []
    mirrors: List[str] = []
    seen: Set[str] = set()

    for raw in raw_urls:
        res = _canonicalize_single_url(raw)
        if not res:
            continue
        canon, is_mirror = res
        if canon in seen:
            continue
        seen.add(canon)
        if is_mirror:
            mirrors.append(canon)
        else:
            primary.append(canon)

    return primary if primary else mirrors


def _normalize_text(text: str) -> str:
    """Normalize Telegram Markdown + Traditional/Simplified Chinese text for deduplication."""
    if not text:
        return ""

    # 1. Drop pure boilerplate link-bar lines like: [Telegraph](...) | [原文链接](...) | [频道大全](...)
    kept_lines: List[str] = []
    for line in text.replace("\r\n", "\n").split("\n"):
        stripped = line.strip()
        if not stripped:
            continue
        without_links = _MD_LINK_RE.sub("", stripped)
        without_links = re.sub(r"[|｜·•/\-\s]+", "", without_links)
        if without_links:
            kept_lines.append(stripped)
    body = "\n".join(kept_lines) if kept_lines else text

    # 2. Replace [label](url) -> label (unless boilerplate label), then remove raw URLs
    def _replace_md_link(match: re.Match) -> str:
        label = re.sub(r"\*\*|__|~~|`", "", match.group(1)).strip()
        if label.lower() in _BOILERPLATE_LINK_LABELS:
            return " "
        return label

    body = _MD_LINK_RE.sub(_replace_md_link, body)
    body = _URL_RE.sub(" ", body)

    # 3. Strip Markdown syntax
    body = re.sub(r"```[a-zA-Z0-9_-]*\n?([\s\S]*?)```", r"\1", body)
    body = re.sub(r"\*\*|__|~~|`|\|\|", "", body)

    # 4. Traditional -> Simplified Chinese + regional term unification
    body = to_simplified_chinese(body)

    # 5. NFKC normalize, remove punctuation/symbols/whitespace, lowercase
    body = unicodedata.normalize("NFKC", body).lower()
    body = "".join(ch for ch in body if ch.isalnum())
    return body


def _char_bigrams(s: str) -> Set[str]:
    if len(s) < 2:
        return {s} if s else set()
    return {s[i : i + 2] for i in range(len(s) - 1)}


def _compute_text_similarity(a: str, b: str) -> float:
    """Compute robust near-duplicate similarity on normalized Simplified text."""
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    min_len = min(len(a), len(b))
    max_len = max(len(a), len(b))
    if min_len < 10:
        return 0.0
    len_ratio = min_len / max_len
    if len_ratio < 0.65:
        return 0.0

    # Contained headline/excerpt match
    if min_len >= 16 and len_ratio >= 0.72 and (a in b or b in a):
        return 0.92

    seq_ratio = difflib.SequenceMatcher(None, a[:320], b[:320]).ratio()
    if seq_ratio >= 0.80:
        return seq_ratio

    bg_a = _char_bigrams(a[:320])
    bg_b = _char_bigrams(b[:320])
    union = len(bg_a | bg_b)
    jaccard = (len(bg_a & bg_b) / union) if union else 0.0
    if seq_ratio >= 0.70 and jaccard >= 0.60:
        return max(seq_ratio, jaccard)

    return 0.0


def _prune_cache(now: float) -> None:
    if len(_DEDUP_KEY_CACHE) >= _MAX_CACHE_SIZE:
        expired = [k for k, exp in _DEDUP_KEY_CACHE.items() if exp <= now]
        for k in expired:
            _DEDUP_KEY_CACHE.pop(k, None)
        if len(_DEDUP_KEY_CACHE) >= _MAX_CACHE_SIZE:
            ordered = sorted(_DEDUP_KEY_CACHE.items(), key=lambda item: item[1])
            for k, _ in ordered[: _MAX_CACHE_SIZE // 4]:
                _DEDUP_KEY_CACHE.pop(k, None)

    for rid, entries in list(_DEDUP_TEXT_RING.items()):
        live = [(t, exp) for t, exp in entries if exp > now]
        if len(live) > _MAX_RING_PER_RULE:
            live = live[-_MAX_RING_PER_RULE:]
        if live:
            _DEDUP_TEXT_RING[rid] = live
        else:
            _DEDUP_TEXT_RING.pop(rid, None)


def _record_entry(rule_id: int, canonical_urls: List[str], normalized_text: str, expire_at: float) -> None:
    for u in canonical_urls:
        u_digest = hashlib.sha256(u.encode("utf-8")).hexdigest()
        _DEDUP_KEY_CACHE[(rule_id, "url", u_digest)] = max(
            expire_at, _DEDUP_KEY_CACHE.get((rule_id, "url", u_digest), 0.0)
        )
    if normalized_text:
        t_digest = hashlib.sha256(normalized_text.encode("utf-8")).hexdigest()
        _DEDUP_KEY_CACHE[(rule_id, "txt", t_digest)] = max(
            expire_at, _DEDUP_KEY_CACHE.get((rule_id, "txt", t_digest), 0.0)
        )
        ring = _DEDUP_TEXT_RING.setdefault(rule_id, [])
        ring.append((normalized_text, expire_at))
        if len(ring) > _MAX_RING_PER_RULE:
            del ring[: len(ring) - _MAX_RING_PER_RULE]


def _hydrate_rule_from_db(rule_id: int, window_minutes: int, now: float) -> None:
    """Warm in-memory dedup cache from SQLite once per rule so restarts never re-forward duplicates."""
    if rule_id in _HYDRATED_RULES:
        return
    _HYDRATED_RULES.add(rule_id)

    try:
        from models.models import AuditLog, ForwardedMessageMapping, get_session

        cutoff_dt = datetime.utcnow() - timedelta(minutes=max(window_minutes, 60))
        cutoff_str = cutoff_dt.strftime("%Y-%m-%d %H:%M:%S")
        session = get_session()
        try:
            mappings = (
                session.query(ForwardedMessageMapping)
                .filter(
                    ForwardedMessageMapping.rule_id == rule_id,
                    ForwardedMessageMapping.created_at >= cutoff_str,
                )
                .order_by(ForwardedMessageMapping.id.desc())
                .limit(200)
                .all()
            )
            for m in mappings:
                sample = (m.original_text or m.forwarded_text or "").strip()
                if not sample:
                    continue
                try:
                    dt = datetime.strptime(m.created_at[:19], "%Y-%m-%d %H:%M:%S")
                    age_sec = max(0.0, (datetime.utcnow() - dt).total_seconds())
                    exp = now + max(60.0, window_minutes * 60.0 - age_sec)
                except Exception:
                    exp = now + window_minutes * 60.0
                _record_entry(rule_id, extract_canonical_urls(sample), _normalize_text(sample), exp)

            audits = (
                session.query(AuditLog)
                .filter(
                    AuditLog.rule_id == rule_id,
                    AuditLog.status.in_(("forwarded", "tagged_ai", "approved")),
                    AuditLog.created_at >= cutoff_str,
                )
                .order_by(AuditLog.id.desc())
                .limit(200)
                .all()
            )
            for a in audits:
                sample = (a.original_text or a.processed_text or "").strip()
                if not sample:
                    continue
                try:
                    dt = datetime.strptime(a.created_at[:19], "%Y-%m-%d %H:%M:%S")
                    age_sec = max(0.0, (datetime.utcnow() - dt).total_seconds())
                    exp = now + max(60.0, window_minutes * 60.0 - age_sec)
                except Exception:
                    exp = now + window_minutes * 60.0
                _record_entry(rule_id, extract_canonical_urls(sample), _normalize_text(sample), exp)
        finally:
            session.close()
    except Exception as e:
        logger.debug(f"冷启动预热去重缓存跳过 (rule={rule_id}): {e}")


def check_duplicate(
    rule_id: int,
    text: str,
    window_minutes: int,
    record: bool = True,
    hydrate_db: bool = True,
) -> Tuple[bool, str]:
    """
    Check if `text` duplicates a recent message for `rule_id`.
    Returns `(is_duplicate, reason)`.
    """
    canonical_urls = extract_canonical_urls(text)
    normalized = _normalize_text(text)
    if not canonical_urls and not normalized:
        return False, ""

    now = time.time()
    window_minutes = max(1, int(window_minutes or 60))
    if hydrate_db:
        _hydrate_rule_from_db(rule_id, window_minutes, now)
    _prune_cache(now)

    # Layer 1: Canonical Article URL match (catches BBC /simp vs /trad, NYT /zh-hant vs /, etc.)
    for u in canonical_urls:
        u_digest = hashlib.sha256(u.encode("utf-8")).hexdigest()
        exp = _DEDUP_KEY_CACHE.get((rule_id, "url", u_digest))
        if exp and exp > now:
            return True, f"{window_minutes} 分钟内检测到同源文章重复推送（简繁/链接归一化匹配：{u[:80]}）"

    # Layer 2: Exact Simplified-Chinese normalized text fingerprint
    if normalized:
        t_digest = hashlib.sha256(normalized.encode("utf-8")).hexdigest()
        exp = _DEDUP_KEY_CACHE.get((rule_id, "txt", t_digest))
        if exp and exp > now:
            return True, f"{window_minutes} 分钟内检测到重复正文（已自动统一简繁体与标点）"

        # Layer 3: Fuzzy near-duplicate similarity (catches regional wording diffs like 輝達/英伟达)
        for prev_text, exp in _DEDUP_TEXT_RING.get(rule_id, []):
            if exp <= now:
                continue
            sim = _compute_text_similarity(normalized, prev_text)
            if sim > 0:
                return (
                    True,
                    f"{window_minutes} 分钟内检测到高度相似消息（简繁/措辞相似度 {int(round(sim * 100))}%）",
                )

    if record:
        _record_entry(rule_id, canonical_urls, normalized, now + window_minutes * 60.0)
    return False, ""


def reset_dedup_cache() -> None:
    """Clear in-memory dedup caches (primarily for unit tests)."""
    _DEDUP_KEY_CACHE.clear()
    _DEDUP_TEXT_RING.clear()
    _HYDRATED_RULES.clear()


class DedupFilter(BaseFilter):
    """支持简繁体统一、同源文章链接归一化与模糊相似度判定的智能去重过滤器"""

    async def _process(self, context):
        rule = context.rule
        if not getattr(rule, "enable_dedup", False):
            return True

        window_minutes = max(1, int(getattr(rule, "dedup_window_minutes", 60) or 60))
        is_dup, reason = check_duplicate(
            rule_id=rule.id,
            text=context.message_text or "",
            window_minutes=window_minutes,
            record=True,
            hydrate_db=True,
        )
        if is_dup:
            logger.info(f"规则 #{rule.id} 触发智能去重（{reason}），跳过重复消息")
            context.should_forward = False
            context.audit_status = "blocked_dedup"
            context.audit_stage = "DedupFilter"
            context.ai_reason = reason
            return False

        return True

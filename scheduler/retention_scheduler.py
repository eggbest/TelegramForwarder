import asyncio
import json
import logging
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict

from sqlalchemy import text

from models.models import (
    AuditLog,
    BriefingDeliveryLog,
    DailyBriefing,
    EmailVerificationCode,
    ForwardedMessageMapping,
    get_session,
)
from utils.constants import TEMP_DIR
from utils.r2_storage import (
    delete_r2_url,
    get_image_retention_days,
    get_news_retention_days,
    is_r2_configured,
)

logger = logging.getLogger(__name__)

TELEGRAPH_CACHE_DIR = Path("./db/telegraph_cache")
RETENTION_INTERVAL_SECONDS = 12 * 3600  # Run twice daily


async def run_retention_cleanup_once() -> Dict[str, Any]:
    """
    Enforce server & Cloudflare R2 retention policies:
    - News records (`ForwardedMessageMapping`, `AuditLog`, `DailyBriefing`) kept for 6 months (180d).
    - Images on Cloudflare R2 expire automatically via R2 180-day Object Lifecycle Rule,
      and we also proactively delete R2 URLs referenced by pruned rows as double insurance.
    - Expired email verification codes (>7d), stale Telegraph JSON caches (>7d), and orphaned temp files (>24h) are pruned.
    """
    news_days = get_news_retention_days()
    image_days = get_image_retention_days()

    now_utc = datetime.utcnow()
    now_ts = int(time.time())
    news_cutoff_dt = now_utc - timedelta(days=news_days)
    news_cutoff_str = news_cutoff_dt.strftime("%Y-%m-%d %H:%M:%S")
    news_cutoff_date = news_cutoff_dt.strftime("%Y-%m-%d")
    news_cutoff_ts = now_ts - news_days * 86400

    image_cutoff_ts = now_ts - image_days * 86400
    code_cutoff_str = (now_utc - timedelta(days=7)).strftime("%Y-%m-%d %H:%M:%S")

    stats: Dict[str, Any] = {
        "news_retention_days": news_days,
        "image_retention_days": image_days,
        "deleted_mappings": 0,
        "deleted_audit_logs": 0,
        "deleted_briefings": 0,
        "deleted_email_codes": 0,
        "cleared_expired_media_rows": 0,
        "deleted_r2_objects": 0,
        "deleted_cache_files": 0,
        "deleted_temp_files": 0,
    }
    r2_urls_to_delete = []

    session = get_session()
    try:
        # 1. Collect R2 image URLs from mappings being deleted (> 6 months)
        expired_mappings = (
            session.query(ForwardedMessageMapping)
            .filter(ForwardedMessageMapping.created_ts < news_cutoff_ts)
            .all()
        )
        for m in expired_mappings:
            if getattr(m, "media_urls_json", None):
                try:
                    urls = json.loads(m.media_urls_json)
                    if isinstance(urls, list):
                        r2_urls_to_delete.extend(u for u in urls if isinstance(u, str))
                except Exception:
                    pass

        if expired_mappings:
            stats["deleted_mappings"] = (
                session.query(ForwardedMessageMapping)
                .filter(ForwardedMessageMapping.created_ts < news_cutoff_ts)
                .delete(synchronize_session=False)
            )

        # 2. If image retention is ever configured shorter than news retention, clear stale media URLs cleanly
        if image_days < news_days:
            stale_media_rows = (
                session.query(ForwardedMessageMapping)
                .filter(
                    ForwardedMessageMapping.created_ts < image_cutoff_ts,
                    ForwardedMessageMapping.media_urls_json.isnot(None),
                )
                .all()
            )
            for m in stale_media_rows:
                try:
                    urls = json.loads(m.media_urls_json or "[]")
                    if isinstance(urls, list):
                        r2_urls_to_delete.extend(u for u in urls if isinstance(u, str))
                except Exception:
                    pass
                m.media_urls_json = None
                stats["cleared_expired_media_rows"] += 1

        # 3. Prune AuditLog older than 6 months
        stats["deleted_audit_logs"] = (
            session.query(AuditLog)
            .filter(AuditLog.created_at < news_cutoff_str)
            .delete(synchronize_session=False)
        )

        # 4. Prune DailyBriefing & BriefingDeliveryLog older than 6 months
        stats["deleted_briefings"] = (
            session.query(DailyBriefing)
            .filter(DailyBriefing.briefing_date < news_cutoff_date)
            .delete(synchronize_session=False)
        )
        session.query(BriefingDeliveryLog).filter(
            BriefingDeliveryLog.created_at < news_cutoff_str
        ).delete(synchronize_session=False)

        # 5. Prune old email verification codes (> 7 days)
        stats["deleted_email_codes"] = (
            session.query(EmailVerificationCode)
            .filter(EmailVerificationCode.created_at < code_cutoff_str)
            .delete(synchronize_session=False)
        )

        session.commit()

        # Optimize SQLite query planner stats after cleanup
        if any(
            stats[k] > 0
            for k in ("deleted_mappings", "deleted_audit_logs", "deleted_briefings", "deleted_email_codes")
        ):
            try:
                session.execute(text("PRAGMA optimize"))
            except Exception:
                pass
    except Exception as exc:
        session.rollback()
        logger.warning(f"[数据保留清理] 数据库清理异常: {exc}")
    finally:
        session.close()

    # 6. Proactively delete expired R2 objects (Cloudflare R2 Lifecycle also guarantees 180-day auto-expiry)
    if r2_urls_to_delete and is_r2_configured():
        for url in dict.fromkeys(r2_urls_to_delete):
            try:
                if await delete_r2_url(url):
                    stats["deleted_r2_objects"] += 1
            except Exception:
                pass

    # 7. Prune expired Telegraph disk cache (> 7 days)
    if TELEGRAPH_CACHE_DIR.is_dir():
        cache_cutoff = now_ts - 7 * 86400
        for f in TELEGRAPH_CACHE_DIR.glob("*.json"):
            try:
                if f.stat().st_mtime < cache_cutoff:
                    f.unlink(missing_ok=True)
                    stats["deleted_cache_files"] += 1
            except OSError:
                pass

    # 8. Prune orphaned temp download files (> 24 hours)
    temp_dir = Path(TEMP_DIR)
    if temp_dir.is_dir():
        temp_cutoff = now_ts - 24 * 3600
        for f in temp_dir.iterdir():
            if f.is_file():
                try:
                    if f.stat().st_mtime < temp_cutoff:
                        f.unlink(missing_ok=True)
                        stats["deleted_temp_files"] += 1
                except OSError:
                    pass

    total_cleaned = sum(
        stats[k]
        for k in (
            "deleted_mappings",
            "deleted_audit_logs",
            "deleted_briefings",
            "deleted_email_codes",
            "cleared_expired_media_rows",
            "deleted_r2_objects",
            "deleted_cache_files",
            "deleted_temp_files",
        )
    )
    if total_cleaned > 0:
        logger.info(f"[数据保留清理] 完成过期清理: {stats}")
    else:
        logger.info(
            f"[数据保留清理] 检查完成（新闻保留 {news_days} 天 / R2 图片保留 {image_days} 天，当前无过期数据）"
        )
    return stats


async def retention_scheduler_loop() -> None:
    """Background loop enforcing 6-month (180-day) server news & media retention."""
    logger.info(
        f"数据保留自动清理器已启动（服务器新闻保留 {get_news_retention_days()} 天，Cloudflare R2 图片保留 {get_image_retention_days()} 天）"
    )
    await asyncio.sleep(25)
    while True:
        try:
            await run_retention_cleanup_once()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.debug(f"数据保留清理循环异常: {exc}")
        await asyncio.sleep(RETENTION_INTERVAL_SECONDS)

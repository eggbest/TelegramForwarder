"""
One-time / on-demand utility to backfill Telegram post photos into Cloudflare R2
for existing `forwarded_message_mappings` rows that were forwarded before R2 was enabled,
and normalize false-positive `is_media=True` flags on pure webpage link previews.

Run inside the container (while bot is running or stopped; uses Bot API client only so it never locks user.session):
    python scripts/backfill_r2_media.py
"""
import asyncio
import json
import logging
import os
import sys
import tempfile
from pathlib import Path

from dotenv import load_dotenv
from telethon import TelegramClient
from telethon.sessions import MemorySession

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

load_dotenv()

from models.models import ForwardedMessageMapping, get_session, init_db
from utils.r2_storage import is_r2_configured, upload_image_file

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger("backfill_r2_media")


def _has_real_media(msg) -> bool:
    media = getattr(msg, "media", None)
    if not media:
        return False
    return any(
        getattr(media, attr, None) is not None
        for attr in ("photo", "document", "video", "audio", "voice")
    )


def _is_downloadable_image(msg) -> bool:
    media = getattr(msg, "media", None)
    if not media:
        return False
    if getattr(media, "photo", None) is not None:
        return True
    doc = getattr(media, "document", None)
    if doc is not None:
        mime = str(getattr(doc, "mime_type", "") or "").lower()
        if mime.startswith("image/"):
            return True
    return False


async def _resolve_entity(client: TelegramClient, raw_chat_id: str):
    s = str(raw_chat_id).strip()
    candidates = []
    try:
        n = int(s)
        candidates.append(n)
        if not s.startswith("-100") and n > 0:
            candidates.append(int(f"-100{n}"))
        elif s.startswith("100") and len(s) > 10:
            candidates.append(int(f"-{s}"))
    except ValueError:
        candidates.append(s)
    for c in candidates:
        try:
            return await client.get_entity(c)
        except Exception:
            continue
    return None


async def main() -> None:
    if not is_r2_configured():
        logger.error("Cloudflare R2 未配置 (CF_ACCOUNT_ID / CF_R2_BUCKET / CF_R2_API_TOKEN / CF_R2_PUBLIC_URL)")
        return

    api_id = int(os.getenv("API_ID", "0"))
    api_hash = os.getenv("API_HASH", "")
    bot_token = os.getenv("BOT_TOKEN", "")
    if not (api_id and api_hash and bot_token):
        logger.error("缺少 API_ID / API_HASH / BOT_TOKEN")
        return

    init_db()
    session = get_session()
    try:
        rows = (
            session.query(ForwardedMessageMapping)
            .filter(
                (ForwardedMessageMapping.media_urls_json.is_(None))
                | (ForwardedMessageMapping.media_urls_json == "")
            )
            .order_by(ForwardedMessageMapping.id.desc())
            .limit(200)
            .all()
        )
    finally:
        session.close()

    if not rows:
        logger.info("没有需要补抓的历史记录")
        return

    logger.info(f"扫描 {len(rows)} 条历史消息，准备通过目标频道补传真实图片到 Cloudflare R2...")

    # Use ephemeral MemorySession + Bot token so we NEVER contend with running bot.session / user.session SQLite files
    client = TelegramClient(MemorySession(), api_id, api_hash)
    await client.start(bot_token=bot_token)

    updated = 0
    cleared_false_media = 0
    entity_cache = {}

    try:
        with tempfile.TemporaryDirectory(prefix="r2_backfill_") as tmp_dir:
            for row in rows:
                if not row.is_media:
                    continue
                target_cid = str(row.target_chat_id)
                if target_cid not in entity_cache:
                    entity_cache[target_cid] = await _resolve_entity(client, target_cid)
                entity = entity_cache[target_cid]
                if entity is None:
                    logger.warning(f"无法解析目标频道 {target_cid} (mapping #{row.id})")
                    continue

                try:
                    msg = await client.get_messages(entity, ids=int(row.target_message_id))
                except Exception as exc:
                    logger.warning(f"获取目标消息失败 mapping #{row.id}: {exc}")
                    continue

                if not msg:
                    continue

                if not _has_real_media(msg):
                    # Normalize false-positive is_media=1 caused by pure link previews
                    s2 = get_session()
                    try:
                        m = s2.query(ForwardedMessageMapping).filter_by(id=row.id).first()
                        if m:
                            m.is_media = False
                            s2.commit()
                            cleared_false_media += 1
                    finally:
                        s2.close()
                    continue

                msgs_to_download = [msg]
                # If album, fetch adjacent messages with same grouped_id
                if getattr(msg, "grouped_id", None):
                    try:
                        nearby = await client.get_messages(
                            entity,
                            ids=list(range(max(1, msg.id - 10), msg.id + 11)),
                        )
                        album = [
                            m
                            for m in nearby
                            if m is not None and getattr(m, "grouped_id", None) == msg.grouped_id
                        ]
                        if album:
                            album.sort(key=lambda m: m.id)
                            msgs_to_download = album
                    except Exception:
                        pass

                urls = []
                for m_item in msgs_to_download:
                    if not _is_downloadable_image(m_item):
                        continue
                    try:
                        fp = await m_item.download_media(file=tmp_dir)
                        if fp:
                            cdn_url = await upload_image_file(fp, prefix="tg")
                            try:
                                os.remove(fp)
                            except OSError:
                                pass
                            if cdn_url and cdn_url not in urls:
                                urls.append(cdn_url)
                    except Exception as exc:
                        logger.warning(f"下载/上传图片失败 mapping #{row.id} msg {m_item.id}: {exc}")

                if urls:
                    s2 = get_session()
                    try:
                        m = s2.query(ForwardedMessageMapping).filter_by(id=row.id).first()
                        if m:
                            m.media_urls_json = json.dumps(urls, ensure_ascii=False)
                            m.is_media = True
                            s2.commit()
                            updated += 1
                            logger.info(f"补传成功 mapping #{row.id} ({row.source_chat_name}): {len(urls)} 张图 -> {urls[0]}")
                    finally:
                        s2.close()

                await asyncio.sleep(0.35)
    finally:
        await client.disconnect()

    logger.info(f"历史图片补传完成：成功补传 {updated} 条图文消息，修正 {cleared_false_media} 条误标纯链接预览")


if __name__ == "__main__":
    asyncio.run(main())

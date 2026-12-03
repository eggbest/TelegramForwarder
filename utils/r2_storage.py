import hashlib
import logging
import os
from collections import OrderedDict
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Optional, Tuple
from urllib.parse import quote

import httpx

logger = logging.getLogger(__name__)

MAX_UPLOAD_IMAGE_BYTES = 15 * 1024 * 1024  # 15 MB

# In-memory deduplication cache: object_key -> public CDN URL
_UPLOADED_KEY_CACHE: "OrderedDict[str, str]" = OrderedDict()
_MAX_KEY_CACHE = 4000

_EXT_TO_MIME = {
    ".jpg": ("image/jpeg", "jpg"),
    ".jpeg": ("image/jpeg", "jpg"),
    ".png": ("image/png", "png"),
    ".webp": ("image/webp", "webp"),
    ".gif": ("image/gif", "gif"),
    ".avif": ("image/avif", "avif"),
    ".bmp": ("image/bmp", "bmp"),
}

_MIME_TO_EXT = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
    "image/bmp": "bmp",
}


def get_news_retention_days() -> int:
    try:
        return max(7, int(os.getenv("NEWS_RETENTION_DAYS", "180")))
    except ValueError:
        return 180


def get_image_retention_days() -> int:
    try:
        return max(7, int(os.getenv("IMAGE_RETENTION_DAYS", "180")))
    except ValueError:
        return 180


def _r2_config() -> Dict[str, str]:
    account_id = os.getenv("CF_ACCOUNT_ID", "").strip()
    bucket = os.getenv("CF_R2_BUCKET", "news").strip() or "news"
    api_token = os.getenv("CF_R2_API_TOKEN", "").strip()
    public_url = os.getenv("CF_R2_PUBLIC_URL", "").strip().rstrip("/")
    return {
        "account_id": account_id,
        "bucket": bucket,
        "api_token": api_token,
        "public_url": public_url,
    }


def is_r2_configured() -> bool:
    cfg = _r2_config()
    return bool(cfg["account_id"] and cfg["bucket"] and cfg["api_token"] and cfg["public_url"])


def get_r2_storage_info() -> Dict[str, Any]:
    cfg = _r2_config()
    return {
        "configured": is_r2_configured(),
        "bucket": cfg["bucket"] if cfg["account_id"] else "",
        "public_url": cfg["public_url"],
        "news_retention_days": get_news_retention_days(),
        "image_retention_days": get_image_retention_days(),
    }


def detect_image_format(
    data: bytes,
    content_type_hint: str = "",
    filename_hint: str = "",
) -> Optional[Tuple[str, str]]:
    """
    Detect real image `(mime_type, ext)` from magic bytes first, falling back to safe hints.
    Returns `None` for non-image payloads (HTML, video, PDF, etc.).
    """
    if not data or len(data) < 12:
        return None

    head = data[:32]
    if head.startswith(b"\xff\xd8\xff"):
        return ("image/jpeg", "jpg")
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return ("image/png", "png")
    if head.startswith((b"GIF87a", b"GIF89a")):
        return ("image/gif", "gif")
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return ("image/webp", "webp")
    if head[4:8] == b"ftyp" and any(tag in head[8:20] for tag in (b"avif", b"avis", b"mif1")):
        return ("image/avif", "avif")
    if head.startswith(b"BM"):
        return ("image/bmp", "bmp")

    # Reject obvious HTML/text/JSON error bodies even if content-type claims image
    stripped = data[:128].lstrip().lower()
    if stripped.startswith((b"<!doctype", b"<html", b"<svg", b"{", b"[", b"<?xml")):
        return None

    ct = (content_type_hint or "").split(";")[0].strip().lower()
    if ct in _MIME_TO_EXT:
        return (ct, _MIME_TO_EXT[ct])

    ext = Path(filename_hint or "").suffix.lower()
    if ext in _EXT_TO_MIME:
        return _EXT_TO_MIME[ext]

    return None


def _remember_key(key: str, url: str) -> None:
    _UPLOADED_KEY_CACHE[key] = url
    _UPLOADED_KEY_CACHE.move_to_end(key)
    while len(_UPLOADED_KEY_CACHE) > _MAX_KEY_CACHE:
        _UPLOADED_KEY_CACHE.popitem(last=False)


def _encode_r2_key(key: str) -> str:
    # Cloudflare R2 REST API requires slashes '/' to remain unencoded in object_key path
    return "/".join(quote(seg, safe="-_.~") for seg in key.strip("/").split("/") if seg)


async def upload_image_bytes(
    data: bytes,
    prefix: str = "tg",
    content_type_hint: str = "",
    filename_hint: str = "",
    stable_key_seed: Optional[str] = None,
) -> Optional[str]:
    """
    Upload an image byte buffer to Cloudflare R2 and return its public CDN URL.
    Returns `None` if R2 is not configured, the payload is not an image, or upload fails.
    """
    if not is_r2_configured():
        return None
    if not data or len(data) > MAX_UPLOAD_IMAGE_BYTES:
        return None

    detected = detect_image_format(data, content_type_hint=content_type_hint, filename_hint=filename_hint)
    if not detected:
        return None
    mime_type, ext = detected

    cfg = _r2_config()
    safe_prefix = prefix.strip("/") or "tg"
    if stable_key_seed:
        digest = hashlib.sha256(stable_key_seed.encode("utf-8")).hexdigest()[:24]
        object_key = f"{safe_prefix}/{digest}.{ext}"
    else:
        ym = datetime.utcnow().strftime("%Y/%m")
        digest = hashlib.sha256(data).hexdigest()[:24]
        object_key = f"{safe_prefix}/{ym}/{digest}.{ext}"

    if object_key in _UPLOADED_KEY_CACHE:
        _UPLOADED_KEY_CACHE.move_to_end(object_key)
        return _UPLOADED_KEY_CACHE[object_key]

    encoded_key = _encode_r2_key(object_key)
    endpoint = (
        f"https://api.cloudflare.com/client/v4/accounts/{cfg['account_id']}"
        f"/r2/buckets/{cfg['bucket']}/objects/{encoded_key}"
    )
    public_url = f"{cfg['public_url']}/{encoded_key}"

    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.put(
                endpoint,
                content=data,
                headers={
                    "Authorization": f"Bearer {cfg['api_token']}",
                    "Content-Type": mime_type,
                },
            )
            if resp.status_code in (200, 201):
                _remember_key(object_key, public_url)
                logger.info(f"[R2] 已上传图片: {object_key} ({len(data)} bytes) -> {public_url}")
                return public_url
            logger.warning(f"[R2] 上传失败 HTTP {resp.status_code} ({object_key}): {resp.text[:240]}")
    except Exception as exc:
        logger.warning(f"[R2] 上传图片异常 ({object_key}): {exc}")
    return None


async def upload_image_file(file_path: str, prefix: str = "tg") -> Optional[str]:
    """Read a local image file and upload it to Cloudflare R2."""
    if not file_path or not is_r2_configured():
        return None
    p = Path(file_path)
    if not p.is_file():
        return None
    try:
        size = p.stat().st_size
        if size <= 0 or size > MAX_UPLOAD_IMAGE_BYTES:
            return None
        data = p.read_bytes()
    except OSError as exc:
        logger.debug(f"[R2] 读取本地图片失败 ({file_path}): {exc}")
        return None
    return await upload_image_bytes(data, prefix=prefix, filename_hint=p.name)


async def delete_r2_url(public_url: str) -> bool:
    """Delete an object from Cloudflare R2 by its public CDN URL."""
    if not public_url or not is_r2_configured():
        return False
    cfg = _r2_config()
    prefix = cfg["public_url"] + "/"
    if not public_url.startswith(prefix):
        return False
    object_key = public_url[len(prefix) :].split("?", 1)[0].strip("/")
    if not object_key:
        return False

    encoded_key = _encode_r2_key(object_key)
    endpoint = (
        f"https://api.cloudflare.com/client/v4/accounts/{cfg['account_id']}"
        f"/r2/buckets/{cfg['bucket']}/objects/{encoded_key}"
    )
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.delete(
                endpoint,
                headers={"Authorization": f"Bearer {cfg['api_token']}"},
            )
            _UPLOADED_KEY_CACHE.pop(object_key, None)
            return resp.status_code in (200, 204, 404)
    except Exception as exc:
        logger.debug(f"[R2] 删除对象失败 ({object_key}): {exc}")
        return False

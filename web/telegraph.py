import asyncio
import hashlib
import hmac
import json
import logging
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, Union
from urllib.parse import quote, unquote, urlencode, urljoin, urlsplit

import httpx
from bs4 import BeautifulSoup, NavigableString, Tag

from utils.r2_storage import detect_image_format, is_r2_configured, upload_image_bytes

logger = logging.getLogger(__name__)

BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)

ALLOWED_TELEGRAPH_HOSTS = {
    "telegra.ph": "https://api.telegra.ph",
    "www.telegra.ph": "https://api.telegra.ph",
    "graph.org": "https://api.graph.org",
    "www.graph.org": "https://api.graph.org",
}

ALLOWED_TAGS = {
    "p",
    "h3",
    "h4",
    "blockquote",
    "aside",
    "figure",
    "figcaption",
    "img",
    "ul",
    "ol",
    "li",
    "a",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "s",
    "code",
    "pre",
    "hr",
    "br",
}

DROP_TAGS = {"script", "style", "noscript", "iframe", "object", "embed", "svg"}

CACHE_DIR = Path("./db/telegraph_cache")
CACHE_TTL_SECONDS = 60 * 60 * 24 * 7  # 7 days
MAX_CACHE_FILES = 400
MAX_MEDIA_BYTES = 10 * 1024 * 1024  # 10 MB

TelegraphNode = Union[str, Dict[str, Any]]


def parse_telegraph_url(raw_url: str) -> Optional[Tuple[str, str, str]]:
    """
    Validate and parse a Telegraph/Graph.org article URL.
    Returns `(canonical_host, api_base, unquoted_path)` or `None`.
    """
    if not raw_url:
        return None
    try:
        parts = urlsplit(raw_url.strip())
    except Exception:
        return None

    if parts.scheme not in ("http", "https"):
        return None

    host = (parts.hostname or "").lower()
    api_base = ALLOWED_TELEGRAPH_HOSTS.get(host)
    if not api_base:
        return None

    canonical_host = host[4:] if host.startswith("www.") else host
    path = unquote(parts.path or "").strip("/")
    if not path or path.startswith("file/"):
        return None

    return canonical_host, api_base, path


def sign_media_url(media_url: str, secret_key: str) -> str:
    return hmac.new(
        secret_key.encode("utf-8"),
        media_url.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:32]


def verify_media_signature(media_url: str, sig: str, secret_key: str) -> bool:
    if not media_url or not sig:
        return False
    expected = sign_media_url(media_url, secret_key)
    return hmac.compare_digest(expected, sig.strip())


def _normalize_media_src(raw_src: str, canonical_host: str) -> Optional[str]:
    src = (raw_src or "").strip()
    if not src:
        return None
    if src.startswith("//"):
        src = f"https:{src}"
    elif src.startswith("/"):
        src = urljoin(f"https://{canonical_host}/", src)
    if not src.startswith(("http://", "https://")):
        return None
    return src


def _build_proxied_media_url(
    raw_src: str,
    canonical_host: str,
    secret_key: str,
    r2_media_map: Optional[Dict[str, str]] = None,
) -> Optional[str]:
    src = _normalize_media_src(raw_src, canonical_host)
    if not src:
        return None
    if r2_media_map and src in r2_media_map:
        return r2_media_map[src]
    sig = sign_media_url(src, secret_key)
    return f"/api/v1/public/telegraph/media?{urlencode({'u': src, 'sig': sig})}"


def _sanitize_nodes(
    nodes: Any,
    canonical_host: str,
    secret_key: str,
    depth: int = 0,
    r2_media_map: Optional[Dict[str, str]] = None,
) -> List[TelegraphNode]:
    if depth > 12 or not isinstance(nodes, list):
        return []

    out: List[TelegraphNode] = []
    for node in nodes:
        if isinstance(node, str):
            out.append(node)
            continue
        if not isinstance(node, dict):
            continue

        tag = str(node.get("tag") or "").lower()
        if tag in DROP_TAGS:
            continue
        if tag not in ALLOWED_TAGS:
            # Unwrap disallowed wrapper tags (e.g. div/span) by hoisting safe children
            children = _sanitize_nodes(
                node.get("children"),
                canonical_host,
                secret_key,
                depth + 1,
                r2_media_map=r2_media_map,
            )
            out.extend(children)
            continue

        attrs_in = node.get("attrs") if isinstance(node.get("attrs"), dict) else {}
        safe_attrs: Dict[str, str] = {}

        if tag == "a":
            href = str(attrs_in.get("href") or "").strip()
            if href.startswith("/"):
                href = urljoin(f"https://{canonical_host}/", href)
            if href.startswith(("http://", "https://")):
                safe_attrs["href"] = href
        elif tag == "img":
            raw_img_src = str(attrs_in.get("src") or attrs_in.get("data-src") or "")
            proxied = _build_proxied_media_url(
                raw_img_src,
                canonical_host,
                secret_key,
                r2_media_map=r2_media_map,
            )
            if not proxied:
                continue
            safe_attrs["src"] = proxied
            alt = str(attrs_in.get("alt") or "").strip()
            if alt:
                safe_attrs["alt"] = alt[:300]

        cleaned: Dict[str, Any] = {"tag": tag}
        if safe_attrs:
            cleaned["attrs"] = safe_attrs

        children = _sanitize_nodes(
            node.get("children"),
            canonical_host,
            secret_key,
            depth + 1,
            r2_media_map=r2_media_map,
        )
        if children:
            cleaned["children"] = children

        out.append(cleaned)
    return out


def _bs_element_to_node(el: Union[Tag, NavigableString]) -> Optional[TelegraphNode]:
    if isinstance(el, NavigableString):
        text = str(el)
        return text if text else None
    if not isinstance(el, Tag):
        return None

    tag = el.name.lower()
    if tag in ("script", "style", "noscript", "header", "address"):
        return None

    node: Dict[str, Any] = {"tag": tag}
    attrs: Dict[str, str] = {}
    if tag == "a" and el.get("href"):
        attrs["href"] = str(el.get("href"))
    elif tag == "img" and (el.get("src") or el.get("data-src")):
        attrs["src"] = str(el.get("src") or el.get("data-src"))
        if el.get("alt"):
            attrs["alt"] = str(el.get("alt"))
    if attrs:
        node["attrs"] = attrs

    children: List[TelegraphNode] = []
    for child in el.children:
        converted = _bs_element_to_node(child)
        if converted is not None:
            children.append(converted)
    if children:
        node["children"] = children
    return node


def _extract_plain_text(nodes: List[TelegraphNode]) -> str:
    blocks: List[str] = []

    def _collect_inline(item: TelegraphNode) -> str:
        if isinstance(item, str):
            return item
        tag = item.get("tag")
        if tag == "br":
            return "\n"
        if tag == "img":
            return ""
        children = item.get("children") or []
        return "".join(_collect_inline(c) for c in children)

    for node in nodes:
        if isinstance(node, str):
            t = node.strip()
            if t:
                blocks.append(t)
            continue
        tag = node.get("tag")
        if tag in ("ul", "ol"):
            lines = []
            for idx, li in enumerate(node.get("children") or [], 1):
                txt = _collect_inline(li).strip()
                if txt:
                    prefix = f"{idx}. " if tag == "ol" else "- "
                    lines.append(f"{prefix}{txt}")
            if lines:
                blocks.append("\n".join(lines))
        elif tag == "figure":
            cap = _collect_inline(node).strip()
            if cap:
                blocks.append(f"（图注：{cap}）")
        else:
            txt = _collect_inline(node).strip()
            if txt:
                blocks.append(txt)

    return "\n\n".join(blocks).strip()


def _estimate_word_count(text: str) -> int:
    cjk_chars = len(re.findall(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]", text))
    latin_words = len(re.findall(r"[A-Za-z0-9]+", text))
    return cjk_chars + latin_words


def _cache_file_for(canonical_host: str, path: str) -> Path:
    digest = hashlib.sha256(f"{canonical_host}/{path}".encode("utf-8")).hexdigest()
    return CACHE_DIR / f"{digest}.json"


def _prune_disk_cache() -> None:
    try:
        if not CACHE_DIR.is_dir():
            return
        files = list(CACHE_DIR.glob("*.json"))
        if len(files) <= MAX_CACHE_FILES:
            return
        files.sort(key=lambda p: p.stat().st_mtime)
        for stale in files[: len(files) - MAX_CACHE_FILES]:
            stale.unlink(missing_ok=True)
    except Exception:
        pass


def _load_cached_raw(canonical_host: str, path: str) -> Optional[Dict[str, Any]]:
    cache_file = _cache_file_for(canonical_host, path)
    if not cache_file.is_file():
        return None
    try:
        age = time.time() - cache_file.stat().st_mtime
        if age > CACHE_TTL_SECONDS:
            cache_file.unlink(missing_ok=True)
            return None
        return json.loads(cache_file.read_text(encoding="utf-8"))
    except Exception:
        return None


def _save_cached_raw(canonical_host: str, path: str, payload: Dict[str, Any]) -> None:
    try:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        cache_file = _cache_file_for(canonical_host, path)
        cache_file.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        _prune_disk_cache()
    except Exception as e:
        logger.debug(f"写入 Telegraph 缓存失败: {e}")


async def _fetch_raw_from_origin(
    canonical_host: str,
    api_base: str,
    path: str,
) -> Dict[str, Any]:
    encoded_path = quote(path, safe="")
    api_url = f"{api_base}/getPage/{encoded_path}?return_content=true"
    page_url = f"https://{canonical_host}/{encoded_path}"

    async with httpx.AsyncClient(
        timeout=12.0,
        follow_redirects=True,
        headers={"User-Agent": "SignalReader/2.0 (+https://github.com/eggbest/TelegramForwarder)"},
    ) as client:
        # Strategy 1: Official Telegraph JSON API (clean AST, fast, zero HTML scraping noise)
        try:
            resp = await client.get(api_url)
            if resp.status_code == 200:
                data = resp.json()
                if data.get("ok") and isinstance(data.get("result"), dict):
                    res = data["result"]
                    return {
                        "url": res.get("url") or page_url,
                        "path": res.get("path") or path,
                        "title": str(res.get("title") or "").strip(),
                        "author_name": str(res.get("author_name") or "").strip(),
                        "author_url": str(res.get("author_url") or "").strip(),
                        "views": int(res.get("views") or 0),
                        "description": str(res.get("description") or "").strip(),
                        "content_raw": res.get("content") or [],
                        "fetched_at": int(time.time()),
                    }
        except Exception as api_err:
            logger.debug(f"Telegraph API 抓取降级至 HTML 解析 ({canonical_host}/{path}): {api_err}")

        # Strategy 2: HTML fallback (for graph.org or if API rejects)
        html_resp = await client.get(page_url)
        if html_resp.status_code != 200:
            raise ValueError(f"Telegraph 页面返回 HTTP {html_resp.status_code}")

        soup = BeautifulSoup(html_resp.text, "html.parser")
        article = soup.find("article")
        if not article:
            raise ValueError("未能解析 Telegraph 正文内容")

        h1 = article.find("h1")
        title = h1.get_text(strip=True) if h1 else (soup.title.get_text(strip=True) if soup.title else "")
        addr = article.find("address")
        author_name = ""
        author_url = ""
        if addr:
            author_link = addr.find("a", rel="author")
            if author_link:
                author_name = author_link.get_text(strip=True)
                author_url = str(author_link.get("href") or "")
            else:
                author_name = addr.get_text(strip=True)

        raw_nodes: List[TelegraphNode] = []
        for child in article.children:
            if isinstance(child, Tag) and child.name in ("h1", "address", "header"):
                continue
            converted = _bs_element_to_node(child)
            if converted is not None:
                raw_nodes.append(converted)

        return {
            "url": page_url,
            "path": path,
            "title": title,
            "author_name": author_name,
            "author_url": author_url,
            "views": 0,
            "description": "",
            "content_raw": raw_nodes,
            "fetched_at": int(time.time()),
        }


def _collect_raw_image_urls(nodes: Any, canonical_host: str, limit: int = 16) -> List[str]:
    urls: List[str] = []
    seen = set()

    def _walk(items: Any, depth: int = 0) -> None:
        if depth > 12 or not isinstance(items, list) or len(urls) >= limit:
            return
        for item in items:
            if not isinstance(item, dict):
                continue
            if str(item.get("tag") or "").lower() == "img":
                attrs = item.get("attrs") if isinstance(item.get("attrs"), dict) else {}
                normalized = _normalize_media_src(
                    str(attrs.get("src") or attrs.get("data-src") or ""),
                    canonical_host,
                )
                if normalized and normalized not in seen:
                    seen.add(normalized)
                    urls.append(normalized)
                    if len(urls) >= limit:
                        return
            _walk(item.get("children"), depth + 1)

    _walk(nodes)
    return urls


def _headers_for_image_url(media_url: str) -> Dict[str, str]:
    headers = {
        "User-Agent": BROWSER_UA,
        "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    }
    try:
        host = (urlsplit(media_url).hostname or "").lower()
    except Exception:
        host = ""
    if host.endswith("zhimg.com"):
        headers["Referer"] = "https://www.zhihu.com/"
    elif host.endswith(("sinaimg.cn", "weibocdn.com")):
        headers["Referer"] = "https://weibo.com/"
    elif host.endswith(("qpic.cn", "qlogo.cn")):
        headers["Referer"] = "https://mp.weixin.qq.com/"
    elif host.endswith(("telegra.ph", "graph.org")):
        headers["Referer"] = f"https://{host}/"
    return headers


async def _download_upstream_image(media_url: str, timeout: float = 12.0) -> Tuple[bytes, str]:
    async with httpx.AsyncClient(
        timeout=timeout,
        follow_redirects=True,
        headers=_headers_for_image_url(media_url),
    ) as client:
        async with client.stream("GET", media_url) as resp:
            if resp.status_code >= 400:
                raise ValueError(f"上游图片返回 HTTP {resp.status_code}")
            ct_hint = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
            chunks: List[bytes] = []
            total = 0
            async for chunk in resp.aiter_bytes(chunk_size=65536):
                total += len(chunk)
                if total > MAX_MEDIA_BYTES:
                    raise ValueError("图片体积超过 10MB 限制")
                chunks.append(chunk)
            data = b"".join(chunks)
            detected = detect_image_format(data, content_type_hint=ct_hint, filename_hint=urlsplit(media_url).path)
            if not detected:
                raise ValueError("上游资源并非有效图片格式")
            return data, detected[0]


async def _mirror_telegraph_images_to_r2(
    image_urls: List[str],
    existing_map: Optional[Dict[str, str]] = None,
) -> Dict[str, str]:
    r2_map: Dict[str, str] = dict(existing_map or {})
    if not is_r2_configured() or not image_urls:
        return r2_map

    pending = [u for u in image_urls if u not in r2_map]
    if not pending:
        return r2_map

    sem = asyncio.Semaphore(4)

    async def _one(url: str) -> None:
        async with sem:
            try:
                data, mime = await _download_upstream_image(url, timeout=8.0)
                cdn_url = await upload_image_bytes(
                    data,
                    prefix="telegraph",
                    content_type_hint=mime,
                    stable_key_seed=url,
                )
                if cdn_url:
                    r2_map[url] = cdn_url
            except Exception as exc:
                logger.debug(f"镜像 Telegraph 图片到 R2 跳过 ({url[:80]}): {exc}")

    await asyncio.gather(*(_one(u) for u in pending), return_exceptions=True)
    return r2_map


async def fetch_telegraph_article(
    raw_url: str,
    secret_key: str,
    refresh: bool = False,
) -> Dict[str, Any]:
    parsed = parse_telegraph_url(raw_url)
    if not parsed:
        raise ValueError("仅支持抓取 telegra.ph 或 graph.org 文章链接")

    canonical_host, api_base, path = parsed
    cached = False
    raw_payload = None if refresh else _load_cached_raw(canonical_host, path)

    if raw_payload is not None:
        cached = True
    else:
        raw_payload = await _fetch_raw_from_origin(canonical_host, api_base, path)
        _save_cached_raw(canonical_host, path, raw_payload)

    # Mirror Telegraph article images into Cloudflare R2 (auto-expires in 6 months via R2 Lifecycle)
    r2_media_map: Dict[str, str] = dict(raw_payload.get("r2_media_map") or {}) if not refresh else {}
    if is_r2_configured():
        img_urls = _collect_raw_image_urls(raw_payload.get("content_raw") or [], canonical_host)
        if img_urls and any(u not in r2_media_map for u in img_urls):
            updated_map = await _mirror_telegraph_images_to_r2(img_urls, existing_map=r2_media_map)
            if updated_map != r2_media_map:
                r2_media_map = updated_map
                raw_payload["r2_media_map"] = r2_media_map
                _save_cached_raw(canonical_host, path, raw_payload)

    # Always re-sign fallback image URLs with the active server secret (safe across restarts)
    sanitized_content = _sanitize_nodes(
        raw_payload.get("content_raw") or [],
        canonical_host,
        secret_key,
        r2_media_map=r2_media_map,
    )
    plain_body = _extract_plain_text(sanitized_content)
    title = str(raw_payload.get("title") or "").strip()
    full_plain = f"{title}\n\n{plain_body}".strip() if title else plain_body
    word_count = _estimate_word_count(plain_body)
    reading_minutes = max(1, round(word_count / 380)) if word_count else 1

    return {
        "url": raw_payload.get("url") or raw_url,
        "path": raw_payload.get("path") or path,
        "host": canonical_host,
        "title": title,
        "author_name": raw_payload.get("author_name") or "",
        "author_url": raw_payload.get("author_url") or "",
        "views": int(raw_payload.get("views") or 0),
        "word_count": word_count,
        "reading_minutes": reading_minutes,
        "content": sanitized_content,
        "plain_text": full_plain,
        "cached": cached,
    }


async def fetch_signed_media(media_url: str, sig: str, secret_key: str) -> Tuple[bytes, str]:
    """Fetch a Telegraph article image verified by server HMAC signature (SSRF-safe) and mirror to R2."""
    if not verify_media_signature(media_url, sig, secret_key):
        raise PermissionError("图片代理签名无效")
    if not media_url.startswith(("http://", "https://")):
        raise ValueError("无效的图片地址")

    data, content_type = await _download_upstream_image(media_url, timeout=15.0)
    if is_r2_configured():
        # Fire-and-forget cache into Cloudflare R2 without delaying response
        asyncio.create_task(
            upload_image_bytes(
                data,
                prefix="telegraph",
                content_type_hint=content_type,
                stable_key_seed=media_url,
            )
        )
    return data, content_type

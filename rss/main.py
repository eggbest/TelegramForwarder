import asyncio
import html
import logging
import os
import re
import sys
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

root_dir = Path(__file__).resolve().parent.parent
if str(root_dir) not in sys.path:
    sys.path.append(str(root_dir))

from rss.app.api.endpoints import feed
from rss.app.routes.auth import router as auth_router
from rss.app.routes.rss import router as rss_router
from scheduler.retention_scheduler import retention_scheduler_loop
from utils.log_config import setup_logging
from web.api import api_router, daily_briefing_scheduler_loop, get_public_og_metadata

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    briefing_task = asyncio.create_task(daily_briefing_scheduler_loop())
    retention_task = asyncio.create_task(retention_scheduler_loop())
    try:
        yield
    finally:
        for task in (briefing_task, retention_task):
            task.cancel()
        for task in (briefing_task, retention_task):
            try:
                await task
            except asyncio.CancelledError:
                pass


app = FastAPI(title="TelegramForwarder Web Panel", lifespan=lifespan)

# 本地开发支持 Vite 代理/跨域
if os.getenv("WEB_CORS_ORIGINS"):
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[o.strip() for o in os.getenv("WEB_CORS_ORIGINS", "").split(",") if o.strip()],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

templates = Jinja2Templates(directory="rss/app/templates")

WEB_DIST_DIR = root_dir / "web" / "dist"
WEB_INDEX_FILE = WEB_DIST_DIR / "index.html"

if (WEB_DIST_DIR / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=str(WEB_DIST_DIR / "assets")), name="web-assets")


def _public_origin(request: Request) -> str:
    forwarded_proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip()
    scheme = forwarded_proto or request.url.scheme or "https"
    forwarded_host = (request.headers.get("x-forwarded-host") or "").split(",")[0].strip()
    host = forwarded_host or request.headers.get("host") or request.url.netloc
    return f"{scheme}://{host}" if host else ""


def _render_spa_html(request: Request, is_briefing: bool = False, article_id: str | None = None):
    post_id = article_id or request.query_params.get("post")
    briefing_date = request.query_params.get("date")
    briefing_edition = request.query_params.get("edition")
    try:
        raw_html = WEB_INDEX_FILE.read_text(encoding="utf-8")
        meta = get_public_og_metadata(
            post_id=post_id,
            is_briefing=is_briefing,
            briefing_date=briefing_date,
            briefing_edition=briefing_edition,
        )
        origin = _public_origin(request)
        path_qs = request.url.path + (f"?{request.url.query}" if request.url.query else "")
        full_url = f"{origin}{path_qs}" if origin else str(request.url)
        default_cover = f"{origin}/og-cover.png" if origin else "/og-cover.png"
        meta_image = str(meta.get("image") or "").strip()
        cover_url = meta_image if meta_image.startswith(("http://", "https://")) else default_cover

        safe_title = html.escape(meta["title"], quote=True)
        safe_desc = html.escape(meta["description"], quote=True)
        safe_url = html.escape(full_url, quote=True)
        safe_cover = html.escape(cover_url, quote=True)

        rendered = re.sub(
            r"<title>.*?</title>",
            lambda _: f"<title>{safe_title}</title>",
            raw_html,
            count=1,
            flags=re.S,
        )
        rendered = re.sub(
            r'<meta\s+name="description"\s+content="[^"]*"\s*/?>',
            lambda _: f'<meta name="description" content="{safe_desc}" />',
            rendered,
            count=1,
        )
        rendered = re.sub(
            r'<meta\s+itemprop="name"\s+content="[^"]*"\s*/?>',
            lambda _: f'<meta itemprop="name" content="{safe_title}" />',
            rendered,
            count=1,
        )
        rendered = re.sub(
            r'<meta\s+itemprop="description"\s+content="[^"]*"\s*/?>',
            lambda _: f'<meta itemprop="description" content="{safe_desc}" />',
            rendered,
            count=1,
        )
        rendered = re.sub(
            r'<meta\s+itemprop="image"\s+content="[^"]*"\s*/?>',
            lambda _: f'<meta itemprop="image" content="{safe_cover}" />',
            rendered,
            count=1,
        )
        rendered = re.sub(
            r'<meta\s+property="og:title"\s+content="[^"]*"\s*/?>',
            lambda _: f'<meta property="og:title" content="{safe_title}" />',
            rendered,
            count=1,
        )
        rendered = re.sub(
            r'<meta\s+property="og:description"\s+content="[^"]*"\s*/?>',
            lambda _: (
                f'<meta property="og:description" content="{safe_desc}" />\n'
                f'    <meta property="og:url" content="{safe_url}" />'
            ),
            rendered,
            count=1,
        )
        rendered = re.sub(
            r'<meta\s+property="og:image"\s+content="[^"]*"\s*/?>',
            lambda _: f'<meta property="og:image" content="{safe_cover}" />',
            rendered,
            count=1,
        )
        rendered = re.sub(
            r'<meta\s+name="twitter:image"\s+content="[^"]*"\s*/?>',
            lambda _: f'<meta name="twitter:image" content="{safe_cover}" />',
            rendered,
            count=1,
        )
        return HTMLResponse(content=rendered)
    except Exception as e:
        logger.debug(f"动态渲染 OG 标签降级为静态文件: {e}")
        return FileResponse(str(WEB_INDEX_FILE))


@app.api_route("/", methods=["GET", "HEAD"], include_in_schema=False)
async def serve_spa_root(request: Request):
    if WEB_INDEX_FILE.is_file():
        return _render_spa_html(request, is_briefing=False)
    return RedirectResponse(url="/rss/dashboard")


# 注册 API 与原有 RSS 路由（放在 "/" 之后，避免旧 RSS 根路由抢占前台首页）
app.include_router(api_router)
app.include_router(auth_router)
app.include_router(rss_router)
app.include_router(feed.router)


@app.api_route("/{full_path:path}", methods=["GET", "HEAD"], include_in_schema=False)
async def serve_spa_fallback(full_path: str, request: Request):
    lower_full = full_path.lower().strip("/")
    if lower_full.startswith(("api/", "rss/", "feed/", "docs", "openapi.json", "redoc")):
        raise HTTPException(status_code=404, detail="Not found")
    # Reject common vulnerability scanner probes cleanly instead of returning SPA 200 OK
    if lower_full.endswith((".php", ".asp", ".aspx", ".jsp", ".cgi", ".env", ".sql", ".bak")):
        raise HTTPException(status_code=404, detail="Not found")
    candidate = WEB_DIST_DIR / full_path
    if candidate.is_file() and WEB_DIST_DIR in candidate.resolve().parents:
        return FileResponse(str(candidate))
    if WEB_INDEX_FILE.is_file():
        lower_path = full_path.lower().strip("/")
        article_id = None
        if lower_path.startswith("article/"):
            article_id = full_path.strip("/").split("/", 1)[1].strip() or None
        return _render_spa_html(
            request,
            is_briefing=lower_path.startswith("briefing"),
            article_id=article_id,
        )
    raise HTTPException(status_code=404, detail="Web UI not built")


def run_server(host: str = "0.0.0.0", port: int = 8000):
    """运行 Web 管理面板与 RSS 服务器"""
    uvicorn.run(app, host=host, port=port)


if __name__ == "__main__":
    setup_logging()
    run_server()

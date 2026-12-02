import logging
import os
import sys
from pathlib import Path

import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

root_dir = Path(__file__).resolve().parent.parent
if str(root_dir) not in sys.path:
    sys.path.append(str(root_dir))

from rss.app.api.endpoints import feed
from rss.app.routes.auth import router as auth_router
from rss.app.routes.rss import router as rss_router
from utils.log_config import setup_logging
from web.api import api_router

logger = logging.getLogger(__name__)

app = FastAPI(title="TelegramForwarder Web Panel")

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


@app.api_route("/", methods=["GET", "HEAD"], include_in_schema=False)
async def serve_spa_root():
    if WEB_INDEX_FILE.is_file():
        return FileResponse(str(WEB_INDEX_FILE))
    return RedirectResponse(url="/rss/dashboard")


# 注册 API 与原有 RSS 路由（放在 "/" 之后，避免旧 RSS 根路由抢占前台首页）
app.include_router(api_router)
app.include_router(auth_router)
app.include_router(rss_router)
app.include_router(feed.router)


@app.get("/{full_path:path}", include_in_schema=False)
async def serve_spa_fallback(full_path: str):
    if full_path.startswith(("api/", "rss/", "feed/", "docs", "openapi.json", "redoc")):
        raise HTTPException(status_code=404, detail="Not found")
    candidate = WEB_DIST_DIR / full_path
    if candidate.is_file() and WEB_DIST_DIR in candidate.resolve().parents:
        return FileResponse(str(candidate))
    if WEB_INDEX_FILE.is_file():
        return FileResponse(str(WEB_INDEX_FILE))
    raise HTTPException(status_code=404, detail="Web UI not built")


def run_server(host: str = "0.0.0.0", port: int = 8000):
    """运行 Web 管理面板与 RSS 服务器"""
    uvicorn.run(app, host=host, port=port)


if __name__ == "__main__":
    setup_logging()
    run_server()

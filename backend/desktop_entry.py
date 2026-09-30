"""Electron 桌面版后端入口，可直接运行，也可由 PyInstaller 打成单文件程序。"""

from __future__ import annotations

import argparse

import uvicorn


def main() -> None:
    parser = argparse.ArgumentParser(description="Literature Viewer desktop backend")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, required=True)
    args = parser.parse_args()

    # 延迟导入，确保 Electron 传入的数据目录等环境变量先于 app.config 生效。
    from app.main import app

    uvicorn.run(
        app,
        host=args.host,
        port=args.port,
        access_log=False,
        log_level="info",
    )


if __name__ == "__main__":
    main()

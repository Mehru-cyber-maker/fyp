import os

import uvicorn

from .main import create_app

if __name__ == "__main__":
    uvicorn.run(create_app(), host=os.environ.get("SW_HOST", "127.0.0.1"), port=int(os.environ.get("PORT") or os.environ.get("SW_PORT", "8000")), log_level="info")

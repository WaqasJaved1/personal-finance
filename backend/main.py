import httpx
from fastapi import FastAPI, HTTPException

import accounts
import auth


app = FastAPI(
    title="Personal Finance API",
    description="Personal finance backend with SpareBank 1 integration",
    version="0.1.0",
)
app.include_router(auth.router)
app.include_router(accounts.router)

HELLO_WORLD_URL = "https://api.sparebank1.no/common/helloworld"


@app.get("/")
async def root():
    return {
        "message": "Hello World!",
        "application": "Personal Finance API",
        "status": "running",
    }


@app.get("/health")
async def health():
    return {"status": "healthy"}


@app.get("/sparebank/helloworld")
async def sparebank_hello_world():
    if not auth.access_token:
        raise HTTPException(
            status_code=401,
            detail="Not authenticated. Complete bank OAuth first."
        )

    async with httpx.AsyncClient(timeout=20) as client:
        response = await client.get(
            HELLO_WORLD_URL,
            headers={
                "Authorization": f"Bearer {auth.access_token}",
                "Accept": "application/vnd.sparebank1.v1+json; charset=utf-8",
            },
        )

    if response.is_error:
        raise HTTPException(
            status_code=502,
            detail=f"SpareBank 1 API returned HTTP {response.status_code}"
        )

    return response.json()

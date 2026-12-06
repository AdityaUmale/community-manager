---
title: FastAPI guide
path: /docs/guides/fastapi
---

# Using Hopper with FastAPI

## Install

```bash
pip install "hopper-py[fastapi]"
```

## Define jobs

```python
# app/jobs.py
from hopper import Hopper

hopper = Hopper()

@hopper.job(name="generate-thumbnail", queue="media", timeout="3m")
async def generate_thumbnail(payload, ctx):
    image = await storage.get(payload["key"])
    await storage.put(f"thumbs/{payload['key']}", make_thumbnail(image))
```

## Enqueue from an endpoint

Use the async API inside async endpoints so you don't block the event loop:

```python
from fastapi import FastAPI
from app.jobs import generate_thumbnail

app = FastAPI()

@app.post("/uploads")
async def upload(file: UploadFile):
    key = await storage.save(file)
    job = await generate_thumbnail.enqueue_async({"key": key})
    return {"key": key, "job_id": job.id}
```

Calling the sync `enqueue()` inside an `async def` endpoint works, but blocks the event loop for the length of the HTTP call. The SDK logs a warning the first time.

## Run a worker

```bash
python -m hopper.worker app.jobs --concurrency 20
```

## Or: push endpoint inside FastAPI

```python
from hopper.fastapi import hopper_router

app.include_router(hopper_router(hopper, jobs=[generate_thumbnail]), prefix="/api/hopper")
```

Then register `https://api.example.com/api/hopper` as a push endpoint. The router verifies the signature for you.

## Lifespan: start a worker with the app

For small deployments you can run the worker in the same process:

```python
from contextlib import asynccontextmanager
from hopper.worker import AsyncWorker

@asynccontextmanager
async def lifespan(app):
    worker = AsyncWorker(hopper, concurrency=5)
    await worker.start()
    yield
    await worker.stop()

app = FastAPI(lifespan=lifespan)
```

Don't do this with several Uvicorn workers (`--workers 4`): each process starts its own Hopper worker, so you get 4 × 5 = 20 concurrent jobs. Usually a separate worker process is clearer.

## Pydantic payloads

Pass a Pydantic model as `schema` to validate payloads at enqueue time and receive a typed object:

```python
class ThumbPayload(BaseModel):
    key: str

@hopper.job(name="generate-thumbnail", schema=ThumbPayload)
async def generate_thumbnail(payload: ThumbPayload, ctx):
    ...
```

Pydantic v2 is required.

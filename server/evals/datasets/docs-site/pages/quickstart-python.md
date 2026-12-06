---
title: Quickstart (Python)
path: /docs/quickstart/python
---

# Quickstart: Python

Define a job, start a worker, and enqueue your first job in about five minutes.

**Requirements:** Python 3.9 or later.

## 1. Install

```bash
pip install hopper-py
```

The package installs as `hopper-py` but you import it as `hopper`.

## 2. Set your API key

Create a `dev` API key in the dashboard under **Settings → API keys**:

```bash
export HOPPER_API_KEY=hp_dev_4f9c...
```

## 3. Define a job

```python
# myapp/jobs.py
from hopper import Hopper

hopper = Hopper()  # reads HOPPER_API_KEY from the environment

@hopper.job(name="send-welcome-email", queue="emails", retries=5)
def send_welcome_email(payload, ctx):
    ctx.log.info("sending welcome email", user_id=payload["user_id"])
    emails.send_welcome(payload["user_id"])
    return {"sent": True}
```

Handlers can also be `async def`. The worker runs async handlers on an event loop and sync handlers in a thread pool.

## 4. Start a worker

```bash
python -m hopper.worker myapp.jobs --concurrency 10
```

The worker imports `myapp.jobs`, finds every function decorated with `@hopper.job`, and starts pulling jobs. The default concurrency is 10 jobs per process.

## 5. Enqueue a job

```python
from myapp.jobs import send_welcome_email

job = send_welcome_email.enqueue({"user_id": "u_123"})
print(job.id)  # job_01J9Z...
```

From async code, use `await send_welcome_email.enqueue_async(...)`.

Open https://app.hopper.dev, switch to the `dev` environment, and find the run under **Runs**.

## Next steps

- [FastAPI guide](/docs/guides/fastapi)
- [Django guide](/docs/guides/django)
- [Migrating from Celery](/docs/migrate/celery)

---
title: Django guide
path: /docs/guides/django
---

# Using Hopper with Django

The Django integration became generally available in v2.9.0. It supports Django 4.2 and 5.x.

## Install

```bash
pip install "hopper-py[django]"
```

```python
# settings.py
INSTALLED_APPS = [
    # ...
    "hopper.django",
]

HOPPER = {
    "API_KEY": env("HOPPER_API_KEY"),
    "REGION": "us-east",
}
```

## Define jobs

Put jobs in a `jobs.py` module in any installed app. They are discovered automatically.

```python
# billing/jobs.py
from hopper.django import hopper

@hopper.job(name="send-receipt", retries=5)
def send_receipt(payload, ctx):
    order = Order.objects.get(pk=payload["order_id"])
    send_receipt_email(order)
```

## Enqueue after the transaction commits

Django runs views in transactions when `ATOMIC_REQUESTS` is on. Enqueue on commit, so the worker never looks for a row that doesn't exist yet:

```python
from django.db import transaction

def checkout(request):
    order = Order.objects.create(...)
    transaction.on_commit(lambda: send_receipt.enqueue({"order_id": order.pk}))
```

Or use the shortcut `send_receipt.enqueue_on_commit({...})`.

## Run the worker

```bash
python manage.py hopper_worker --concurrency 10
```

This sets up Django (settings, apps, database connections) and runs all discovered jobs. Database connections are closed after each job, like at the end of a request, so long-running workers don't hold stale connections.

## Push endpoint

```python
# urls.py
from django.urls import path, include

urlpatterns = [
    path("hopper/", include("hopper.django.urls")),
]
```

The view is CSRF-exempt and verifies Hopper's signature. Register `https://example.com/hopper/` as a push endpoint.

## Schedules

```python
# billing/jobs.py
hopper.schedule(name="nightly-invoices", cron="0 2 * * *", job=send_invoices, timezone="Europe/London")
```

Schedules are synced when `hopper_worker` starts, or run `python manage.py hopper_sync_schedules`.

## Django admin

`hopper.django` adds a read-only **Hopper jobs** page in the Django admin with recent runs and a link to each run in the Hopper dashboard.

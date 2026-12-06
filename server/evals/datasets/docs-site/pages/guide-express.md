---
title: Express guide
path: /docs/guides/express
---

# Using Hopper with Express

You can use Hopper with Express in two ways: run a separate **pull worker** process (recommended for most apps), or mount a **push endpoint** in your Express app.

## Enqueue from routes

```ts
import express from "express";
import { sendWelcomeEmail } from "./jobs";

const app = express();
app.use(express.json());

app.post("/signup", async (req, res) => {
  const user = await createUser(req.body);
  await sendWelcomeEmail.enqueue({ userId: user.id });
  res.status(201).json(user);
});
```

## Option A: separate worker process

```ts
// worker.ts
import { createWorker } from "@hopper/sdk/worker";
import { hopper } from "./hopper";
import * as jobs from "./jobs";

createWorker(hopper, { jobs: Object.values(jobs), concurrency: 20 }).start();
```

```json
{
  "scripts": {
    "start": "node dist/server.js",
    "worker": "node dist/worker.js"
  }
}
```

Run `npm run worker` as its own process or container so web traffic and job load scale separately.

## Option B: push endpoint

```ts
import { hopperExpress } from "@hopper/sdk/express";

// mount BEFORE express.json(), the handler needs the raw body
app.use("/api/hopper", hopperExpress(hopper, { jobs: [sendWelcomeEmail] }));
app.use(express.json());
```

The order matters. If `express.json()` runs first, the raw body is gone and every push request fails with `HOPPER_E_SIGNATURE_INVALID`. If you must parse JSON globally, use `express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } })`; `hopperExpress` uses `req.rawBody` when it exists.

Register the URL with `hopper endpoints add https://api.example.com/api/hopper`.

## Express 4 and 5

`hopperExpress` works with Express 4.17+ and Express 5.

## Shutting down

If you start the worker in the same process as the server (fine for small apps), stop it on shutdown:

```ts
const worker = createWorker(hopper, { jobs });
await worker.start();
process.on("SIGTERM", async () => {
  await worker.stop();   // waits for running jobs, up to shutdownTimeout
  server.close();
});
```

---
title: Quickstart (TypeScript)
path: /docs/quickstart/typescript
---

# Quickstart: TypeScript

This guide takes about five minutes. You will define a job, run a worker locally, and enqueue your first job.

**Requirements:** Node.js 18 or later and TypeScript 5.0 or later.

## 1. Install the SDK and CLI

```bash
npm install @hopper/sdk
npm install -g @hopper/cli
hopper login
```

`hopper login` opens a browser window and links the CLI to your Hopper account.

## 2. Create a client

Create an API key in the dashboard under **Settings → API keys** (pick the `dev` environment), and put it in `.env`:

```bash
HOPPER_API_KEY=hp_dev_4f9c...
```

```ts
// src/hopper.ts
import { Hopper } from "@hopper/sdk";

export const hopper = new Hopper({
  apiKey: process.env.HOPPER_API_KEY,
});
```

## 3. Define a job

```ts
// src/jobs/send-welcome-email.ts
import { hopper } from "../hopper";

export const sendWelcomeEmail = hopper.job({
  name: "send-welcome-email",
  queue: "emails",
  retries: 5,
  run: async (payload: { userId: string }, ctx) => {
    ctx.log.info("sending welcome email", { userId: payload.userId });
    await emails.sendWelcome(payload.userId);
    return { sent: true };
  },
});
```

## 4. Start a worker

```ts
// src/worker.ts
import { createWorker } from "@hopper/sdk/worker";
import { hopper } from "./hopper";
import { sendWelcomeEmail } from "./jobs/send-welcome-email";

const worker = createWorker(hopper, {
  jobs: [sendWelcomeEmail],
  concurrency: 10,
});

await worker.start();
```

```bash
npx tsx src/worker.ts
```

## 5. Enqueue a job

```ts
const { jobId } = await sendWelcomeEmail.enqueue({ userId: "u_123" });
console.log(jobId); // job_01J9Z...
```

Open https://app.hopper.dev, choose the `dev` environment, and you will see the run under **Runs**.

## Next steps

- Try it offline with the [local dev server](/docs/local-development).
- Learn about [retries and backoff](/docs/jobs/retries).
- Using Next.js? Read the [Next.js guide](/docs/guides/nextjs).

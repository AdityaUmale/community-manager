---
title: Next.js guide
path: /docs/guides/nextjs
---

# Using Hopper with Next.js

This guide uses the App Router. Pages Router notes are at the end.

## 1. Install

```bash
npm install @hopper/sdk
```

## 2. Create the client and jobs

```ts
// lib/hopper.ts
import { Hopper } from "@hopper/sdk";
export const hopper = new Hopper({ apiKey: process.env.HOPPER_API_KEY });
```

```ts
// jobs/send-invoice.ts
import { hopper } from "@/lib/hopper";

export const sendInvoice = hopper.job({
  name: "send-invoice",
  retries: 5,
  timeout: "60s",
  run: async (payload: { invoiceId: string }, ctx) => {
    const pdf = await renderInvoicePdf(payload.invoiceId);
    await mailer.send({ attachments: [pdf] });
  },
});
```

## 3. Serve jobs from a route handler

```ts
// app/api/hopper/route.ts
import { serve } from "@hopper/sdk/next";
import { hopper } from "@/lib/hopper";
import { sendInvoice } from "@/jobs/send-invoice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const { POST } = serve(hopper, { jobs: [sendInvoice] });
```

The route must use the Node.js runtime. `export const runtime = "edge"` is not supported and fails with `HOPPER_E_UNSUPPORTED_RUNTIME`.

If you use middleware for auth, exclude `/api/hopper` from it. Hopper's requests are authenticated by their signature, not by your session cookie.

## 4. Enqueue from a Server Action or route

```ts
// app/invoices/actions.ts
"use server";
import { sendInvoice } from "@/jobs/send-invoice";

export async function finalizeInvoice(invoiceId: string) {
  await db.invoice.update({ where: { id: invoiceId }, data: { status: "final" } });
  await sendInvoice.enqueue({ invoiceId }, { idempotencyKey: `send-invoice:${invoiceId}` });
}
```

Never enqueue from a Client Component. Your API key would be sent to the browser.

## 5. Local development

```bash
hopper dev --push-url http://localhost:3000/api/hopper
HOPPER_BASE_URL=http://localhost:8288 npm run dev
```

## 6. Deploy

Deploy to Vercel as usual, then register `https://<your-domain>/api/hopper` as a push endpoint. See [Deploying on Vercel](/docs/deploy/vercel).

## Pages Router

```ts
// pages/api/hopper.ts
import { serve } from "@hopper/sdk/next";
export const config = { api: { bodyParser: false } };
export default serve(hopper, { jobs: [sendInvoice] }).pagesHandler;
```

`bodyParser: false` is required so the SDK can verify the signature on the raw body.

## Self-hosted Next.js

If you run Next.js with `next start` on your own server, you can use either the push route above or a separate pull worker process (`createWorker`). Pull workers are better for jobs longer than a few minutes.

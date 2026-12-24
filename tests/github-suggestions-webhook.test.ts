import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { NextRequest } from "next/server";
import { POST } from "../app/api/webhooks/github/route";

function request(body: string, signature?: string) {
  return new NextRequest("https://www.mstefan.dev/api/webhooks/github", {
    method: "POST", body, headers: { "x-github-event": "repository", ...(signature ? { "x-hub-signature-256": signature } : {}) },
  });
}

test("GitHub discovery rejects unauthenticated writes", async () => {
  assert.equal((await POST(request("{}"))).status, 401);
});

test("authenticated discovery ignores private repositories before opening Payload", async () => {
  const previous = process.env.GITHUB_WEBHOOK_SECRET;
  process.env.GITHUB_WEBHOOK_SECRET = "fixture-secret";
  try {
    const body = JSON.stringify({ action: "updated", repository: { private: true } });
    const signature = `sha256=${createHmac("sha256", "fixture-secret").update(body).digest("hex")}`;
    assert.equal((await POST(request(body, signature))).status, 200);
    assert.equal((await POST(request(body + " ", signature))).status, 401);
  } finally {
    if (previous === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
    else process.env.GITHUB_WEBHOOK_SECRET = previous;
  }
});

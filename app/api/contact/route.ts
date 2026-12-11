const recipient = "me@mstefan.dev";
const publicOrigins = new Set(["https://mstefan.dev", "https://www.mstefan.dev"]);
const maxBytes = 24_000;
const windowMs = 60_000;
const maxAttempts = 10;
let windowStart = 0;
let attempts = 0;

async function readSubmission(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Missing body");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(body + decoder.decode());
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error("Body too large");
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host") ?? "";
  const local = process.env.SITE_DEPLOYMENT === "private" && !request.headers.has("x-real-ip") &&
    /^127\.0\.0\.1:\d+$/.test(host) && origin === `http://${host}`;
  if ((!origin || !publicOrigins.has(origin)) && !local) return new Response(null, { status: 403 });
  if (request.headers.get("content-type")?.split(";", 1)[0] !== "application/json") {
    return new Response(null, { status: 415 });
  }

  const input = await readSubmission(request).catch(() => null);
  if (!input || typeof input.email !== "string" || typeof input.message !== "string") {
    return new Response(null, { status: 400 });
  }
  const email = input.email.trim();
  const message = input.message.trim();
  if (email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email) ||
      !message || message.length > 4_000) return new Response(null, { status: 400 });

  const { CONTACT_CF_ACCOUNT_ID: account, CONTACT_CF_TOKEN: token } = process.env;
  if (!account || !token) return new Response(null, { status: 503 });

  const now = Date.now();
  if (now - windowStart >= windowMs) {
    windowStart = now;
    attempts = 0;
  }
  if (attempts >= maxAttempts) {
    return new Response(null, { status: 429, headers: { "Retry-After": String(Math.ceil((windowMs - (now - windowStart)) / 1000)) } });
  }
  attempts++;

  try {
    const result = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/email/sending/send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: "contact@mstefan.dev",
        to: recipient,
        reply_to: email,
        subject: "New message from mstefan.dev",
        text: `From: ${email}\n\n${message}`,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (result.ok) {
      const { success, result: delivery } = await result.json();
      if (success === true && (delivery?.queued?.includes(recipient) || delivery?.delivered?.includes(recipient))) {
        return new Response(null, { status: 204 });
      }
    }
  } catch {
    return new Response(null, { status: 503 });
  }
  return new Response(null, { status: 503 });
}

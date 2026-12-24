import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";
import { imageDownloadUrl, previewDownloadPath } from "../lib/imageDownload";
import { createImageDownloadRoute } from "../lib/imageDownloadRoute";

const path = `/website-previews/${"a".repeat(64)}/en-desktop.png`;
const origin = "https://previews.mstefan.dev";
const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const request = (value = path, method = "GET") => new Request(`https://www.mstefan.dev/api/image-download?path=${encodeURIComponent(value)}`, { method });

test("only owned screenshot URLs use the download route", () => {
  assert.equal(imageDownloadUrl(origin + path), `/api/image-download?path=${encodeURIComponent(path)}`);
  assert.equal(previewDownloadPath(path + `?capture=${"b".repeat(64)}-work`), path + `?capture=${"b".repeat(64)}-work`);
  for (const url of ["/work-previews/results.png", "https://raw.githubusercontent.com/user/repo/main/result.png", "https://previews.mstefan.dev.evil.test" + path]) assert.equal(imageDownloadUrl(url), url);
  for (const value of ["https://evil.test/image.png", "//evil.test/image.png", path + "?url=https://evil.test", path + "?capture=x", path + "#fragment", path.replace("/en-", "/de-"), path.replace("/en-", "/../en-"), path.replace(".png", ".svg"), path + "?capture=" + "b".repeat(64) + "&x=1"]) assert.equal(previewDownloadPath(value), undefined);
});

test("download fetches only the fixed host and forwards no visitor credentials", async () => {
  const fetchImage = (async (url, init) => {
    assert.equal(url, origin + path);
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.cache, "no-store");
    assert.deepEqual(init?.headers, { Accept: "image/png" });
    assert.ok(init?.signal);
    return new Response(signature, { headers: { "Content-Type": "image/png", "Set-Cookie": "upstream=secret" } });
  }) as typeof fetch;
  const response = await createImageDownloadRoute(fetchImage)(request());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(response.headers.get("content-disposition"), 'attachment; filename="en-desktop.png"');
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), signature);
});

test("invalid requests never fetch an upstream image", async () => {
  const route = createImageDownloadRoute((async () => { throw new Error("must not fetch"); }) as typeof fetch);
  assert.equal((await route(request("https://evil.test/file.png"))).status, 400);
  assert.equal((await route(request(path, "HEAD"))).status, 405);
  assert.equal((await route(request(path, "POST"))).status, 405);
  assert.equal((await route(new Request(request().url + "&path=other"))).status, 400);
});

test("rejects unexpected content, redirects, failures and oversized streams", async () => {
  for (const upstream of [
    new Response(signature, { headers: { "Content-Type": "text/html" } }),
    new Response("fake png", { headers: { "Content-Type": "image/png" } }),
    new Response(null, { status: 302, headers: { Location: "https://evil.test" } }),
    new Response(signature, { headers: { "Content-Type": "image/png", "Content-Length": "9000000" } }),
    new Response(new Uint8Array(8 * 1024 * 1024 + 1), { headers: { "Content-Type": "image/png" } }),
  ]) {
    const response = await createImageDownloadRoute((async () => upstream) as typeof fetch)(request());
    assert.equal(response.status, 502);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.equal((await createImageDownloadRoute((async () => { throw new Error("timeout"); }) as typeof fetch)(request())).status, 502);
});

test("public proxy exposes only GET downloads and strips credentials", () => {
  for (const method of ["POST", "HEAD", "PUT"]) assert.equal(proxy(new NextRequest(request().url, { method, headers: { host: "www.mstefan.dev" } })).status, 404);
  const response = proxy(new NextRequest(request().url, { headers: { host: "www.mstefan.dev", authorization: "Bearer private", cookie: "session=private" } }));
  assert.equal(response.headers.get("x-middleware-next"), "1");
  assert.equal(response.headers.get("x-middleware-request-authorization"), null);
  assert.equal(response.headers.get("x-middleware-request-cookie"), null);
});

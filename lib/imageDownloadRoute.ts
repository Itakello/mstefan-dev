import { previewDownloadPath, previewImageOrigin } from "./imageDownload";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export function createImageDownloadRoute(fetchImage: typeof fetch = fetch) {
  return async (request: Request) => {
    const reject = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
    if (request.method !== "GET") return reject(405);
    const params = new URL(request.url).searchParams;
    if (params.size !== 1) return reject(400);
    const path = previewDownloadPath(params.get("path") ?? "");
    if (!path) return reject(400);
    try {
      const response = await fetchImage(previewImageOrigin + path, {
        redirect: "error", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(10_000),
        headers: { Accept: "image/png" },
      });
      if (!response.ok || response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "image/png" || !response.body) {
        await response.body?.cancel();
        return reject(502);
      }
      if (Number(response.headers.get("content-length")) > MAX_IMAGE_BYTES) {
        await response.body.cancel();
        return reject(502);
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_IMAGE_BYTES) {
          await reader.cancel();
          return reject(502);
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      if (PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) return reject(502);
      const filename = path.split("?")[0].split("/").pop()!;
      return new Response(bytes, { headers: {
        "Content-Type": "image/png", "Content-Length": String(size),
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff",
      } });
    } catch {
      return reject(502);
    }
  };
}

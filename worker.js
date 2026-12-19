function apiError(message, status) {
  return Response.json({error: message}, {status, headers: {"Cache-Control": "private, no-store"}});
}

function privateResponse(response, page) {
  const result = new Response(response.body, response);
  result.headers.set("Cache-Control", page && result.status === 200
    ? "private, max-age=300, must-revalidate" : "private, no-store");
  result.headers.set("Vary", "Cookie");
  result.headers.set("X-Content-Type-Options", "nosniff");
  return result;
}

// An optional, private R2 binding. Always check the live session and document
// revision with the lab before reading a cached copy. No public object URLs.
async function readThrough(bucket, ctx, origin, match, headers) {
  const [, id, part] = match;
  const authHeaders = new Headers(headers);
  authHeaders.delete("Range");
  const auth = await origin.fetch(new Request("http://127.0.0.1:8896/api/document/" + id, {headers: authHeaders}));
  if (!auth.ok) return auth;
  const info = await auth.json();
  if (!info.has_pdf || !/^[\da-f]{32}$/.test(info.revision)) return apiError("File unavailable", 404);
  const key = "reader-v2/" + info.revision + "/" + part;
  try {
    const hit = await bucket.get(key);
    if (hit) {
      const type = part.startsWith("preview/") ? "image/webp" : "application/pdf";
      return new Response(hit.body, {headers: {
        "Content-Type": type, "Content-Length": String(hit.size),
        "X-Reader-Info": JSON.stringify(info), "X-Reader-Revision": info.revision,
        "Accept-Ranges": "bytes",
      }});
    }
  } catch { /* Storage failure must not lock out the live library. */ }
  const live = await origin.fetch(new Request("http://127.0.0.1:8896/api/document/" + id + "/" + part, {headers}));
  const bytes = Number(live.headers.get("Content-Length"));
  if (live.status === 200 && live.headers.get("X-Reader-Revision") === info.revision &&
      bytes > 0 && bytes <= 24 * 1024 * 1024) {
    const copy = live.clone();
    ctx.waitUntil(bucket.put(key, copy.body).catch(() => {}));
  }
  return live;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      const login = url.pathname === "/api/reader/login" && request.method === "POST";
      const file = /^\/api\/document\/(\d{1,8})\/(pdf|stream|(?:preview|page)\/[1-9]\d{0,4})$/.exec(url.pathname);
      const page = file && file[2].includes("/");
      const metadata = /^\/api\/document\/\d{1,8}$/.test(url.pathname) || url.pathname === "/api/reader/pdfs";
      if (!(login || ((metadata || file) && request.method === "GET") ||
          (file && !page && request.method === "HEAD"))) return apiError("Not found", 404);
      const headers = new Headers();
      if (login) {
        if (request.headers.get("Origin") && request.headers.get("Origin") !== url.origin) {
          return apiError("Invalid origin", 403);
        }
        headers.set("Content-Type", "application/json");
      }
      const cookie = request.headers.get("Cookie");
      if (cookie) headers.set("Cookie", cookie);
      const range = request.headers.get("Range");
      if (range && file && !page) headers.set("Range", range);

      try {
        if (env.PRIVATE_PDF_CACHE && file && !range && request.method === "GET") {
          return privateResponse(await readThrough(env.PRIVATE_PDF_CACHE, ctx, env.LITERATURE_READER, file, headers), page);
        }
        const body = login ? await request.text() : null;
        if (body !== null && new TextEncoder().encode(body).length > 2048) return apiError("Invalid request", 400);
        const upstream = await env.LITERATURE_READER.fetch(new Request(
          "http://127.0.0.1:8896" + url.pathname,
          {method: request.method, headers, body, redirect:"manual"},
        ));
        return privateResponse(upstream, page);
      } catch {
        return apiError("Library service unavailable", 502);
      }
    }

    const response = await env.ASSETS.fetch(request);
    if (["/simple", "/simple.html"].includes(url.pathname) &&
        response.ok && response.headers.get("Content-Type")?.includes("text/html")) {
      return new HTMLRewriter().on("head", {
        element(head) {
          head.append('<meta name="atlas-reader" content="enabled">', {html:true});
        },
      }).transform(response);
    }
    if (url.pathname.startsWith("/assets/pdfjs-6.5.438/") && response.ok) {
      const result = new Response(response.body, response);
      result.headers.set("Cache-Control", "public, max-age=31536000, immutable");
      return result;
    }
    return response;
  },
};

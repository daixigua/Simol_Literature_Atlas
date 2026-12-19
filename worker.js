function apiError(message, status) {
  return Response.json({error: message}, {status, headers: {"Cache-Control": "private, no-store"}});
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      const login = url.pathname === "/api/reader/login" && request.method === "POST";
      const documentPath = /^\/api\/document\/\d{1,8}(?:\/(?:(?:source-)?pdf|source-figures|(?:source-)?figure\/\d{1,8}))?$/.test(url.pathname);
      const document = documentPath && (request.method === "GET" || (request.method === "HEAD" && /\/(?:source-)?pdf$/.test(url.pathname)));
      if (!login && !document) return apiError("Not found", 404);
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
      if (range && /\/(?:source-)?pdf$/.test(url.pathname)) headers.set("Range", range);

      try {
        const body = login ? await request.text() : null;
        if (body !== null && new TextEncoder().encode(body).length > 2048) return apiError("Invalid request", 400);
        const upstream = await env.LITERATURE_READER.fetch(new Request(
          "http://127.0.0.1:8896" + url.pathname,
          {method: request.method, headers, body},
        ));
        const response = new Response(upstream.body, upstream);
        response.headers.set("Cache-Control", "private, no-store");
        response.headers.set("X-Content-Type-Options", "nosniff");
        return response;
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
    return response;
  },
};

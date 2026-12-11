import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry")
      .then((m) => (m.default ?? m) as ServerEntry)
      .catch((err) => {
        serverEntryPromise = undefined;
        throw err;
      });
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!body.includes('"unhandled":true') || !body.includes('"message":"HTTPError"')) {
    return response;
  }

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

/**
 * وكيل `/api/*` إلى خادم NestJS.
 *
 * المتصفح يستدعي الباك إند على نفس النطاق (`/api`). على Vercel تلتقط rewrites
 * هذه المسارات قبل وصولها هنا؛ أما في Docker والتطوير المحلي فيمررها هذا
 * الوكيل إلى `BACKEND_INTERNAL_URL` (داخل Compose: http://backend:3001). بهذا
 * تعمل خدمة إنشاء الحسابات من الجوال والشبكة المحلية دون كشف منفذ الباك إند،
 * ودون تعارض المنافذ بين الواجهة والباك إند.
 */
const HOP_BY_HOP_HEADERS = [
  "connection",
  "keep-alive",
  "proxy-connection",
  "transfer-encoding",
  "upgrade",
  "te",
  "trailer",
  "host",
  "content-length",
  // لا نطلب ضغطاً من الباك إند الداخلي؛ fetch يفك الضغط تلقائياً ويعيده غير مضغوط.
  "accept-encoding",
];

function backendInternalUrl(): string {
  return (process.env.BACKEND_INTERNAL_URL?.trim() || "http://127.0.0.1:3001").replace(/\/$/, "");
}

async function proxyToBackend(request: Request, url: URL): Promise<Response> {
  const target = `${backendInternalUrl()}${url.pathname}${url.search}`;
  const headers = new Headers(request.headers);
  for (const name of HOP_BY_HOP_HEADERS) headers.delete(name);
  headers.set("x-forwarded-host", url.host);
  headers.set("x-forwarded-proto", url.protocol.replace(":", ""));

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
    const responseHeaders = new Headers(upstream.headers);
    // fetch يفك الضغط تلقائياً؛ إبقاء الترويسة يجعل المتصفح يفكه مرة ثانية.
    responseHeaders.delete("content-encoding");
    responseHeaders.delete("content-length");
    responseHeaders.delete("transfer-encoding");
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } catch (error) {
    console.error(`[api-proxy] Backend unreachable at ${backendInternalUrl()}:`, error);
    return Response.json(
      {
        ok: false,
        error: {
          code: "SERVICE_UNAVAILABLE",
          message:
            "خدمة الخادم (NestJS) غير متاحة حالياً. تأكد من تشغيل حاوية الباك إند ثم أعد المحاولة.",
        },
      },
      { status: 503 },
    );
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return proxyToBackend(request, url);
    }
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return await normalizeCatastrophicSsrResponse(response);
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};

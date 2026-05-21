import { createFileRoute } from "@tanstack/react-router";

/**
 * Server-side image proxy for hairstyle reference images.
 *
 * Why: Many third-party image hosts (Unsplash Source, etc.) block hotlinking
 * or fail CORS. We fetch on the server and stream bytes back to the browser
 * with permissive caching headers and a safe content-type.
 *
 * Usage: <img src={`/api/image-proxy?url=${encodeURIComponent(externalUrl)}`} />
 *
 * Security:
 *  - Only allows http(s) URLs
 *  - Allow-list of known image hosts to prevent SSRF / open-proxy abuse
 *  - Caps response size (5 MB) and request timeout (10s)
 *  - Validates content-type starts with image/
 */

const ALLOWED_HOSTS = new Set<string>([
  "source.unsplash.com",
  "images.unsplash.com",
  "plus.unsplash.com",
  "loremflickr.com",
  "picsum.photos",
  "fastly.picsum.photos",
  "i.picsum.photos",
]);

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const TIMEOUT_MS = 10_000;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
} as const;

export const Route = createFileRoute("/api/image-proxy")({
  server: {
    handlers: {
      OPTIONS: async () =>
        new Response(null, { status: 204, headers: CORS_HEADERS }),

      GET: async ({ request }) => {
        const url = new URL(request.url);
        const target = url.searchParams.get("url");

        if (!target) {
          console.warn("[image-proxy] missing url param");
          return new Response("Missing url", { status: 400, headers: CORS_HEADERS });
        }

        let parsed: URL;
        try {
          parsed = new URL(target);
        } catch {
          console.warn("[image-proxy] invalid url:", target);
          return new Response("Invalid url", { status: 400, headers: CORS_HEADERS });
        }

        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
          console.warn("[image-proxy] disallowed protocol:", parsed.protocol);
          return new Response("Disallowed protocol", { status: 400, headers: CORS_HEADERS });
        }

        if (!ALLOWED_HOSTS.has(parsed.hostname)) {
          console.warn("[image-proxy] host not allow-listed:", parsed.hostname);
          return new Response("Host not allowed", { status: 400, headers: CORS_HEADERS });
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

        try {
          const upstream = await fetch(parsed.toString(), {
            // Some hosts (e.g. Unsplash Source) require a real UA + Referer
            headers: {
              "User-Agent":
                "Mozilla/5.0 (compatible; PremiumBarberCRM/1.0; +https://lovable.dev)",
              Accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.5",
            },
            redirect: "follow",
            signal: controller.signal,
          });

          if (!upstream.ok) {
            console.error(
              `[image-proxy] upstream ${upstream.status} ${upstream.statusText} for ${parsed.toString()}`,
            );
            return new Response("Upstream error", {
              status: 502,
              headers: CORS_HEADERS,
            });
          }

          const contentType = upstream.headers.get("content-type") || "";
          if (!contentType.startsWith("image/")) {
            console.error(
              `[image-proxy] non-image content-type "${contentType}" for ${parsed.toString()}`,
            );
            return new Response("Not an image", {
              status: 502,
              headers: CORS_HEADERS,
            });
          }

          const contentLengthHeader = upstream.headers.get("content-length");
          if (contentLengthHeader && Number(contentLengthHeader) > MAX_BYTES) {
            console.error(
              `[image-proxy] image too large (${contentLengthHeader} bytes) for ${parsed.toString()}`,
            );
            return new Response("Image too large", {
              status: 502,
              headers: CORS_HEADERS,
            });
          }

          const buf = await upstream.arrayBuffer();
          if (buf.byteLength > MAX_BYTES) {
            console.error(
              `[image-proxy] image body exceeded cap (${buf.byteLength}) for ${parsed.toString()}`,
            );
            return new Response("Image too large", {
              status: 502,
              headers: CORS_HEADERS,
            });
          }

          return new Response(buf, {
            status: 200,
            headers: {
              "Content-Type": contentType,
              "Content-Length": String(buf.byteLength),
              // Cache aggressively at the edge & browser — these are reference photos
              "Cache-Control": "public, max-age=86400, s-maxage=604800, immutable",
              ...CORS_HEADERS,
            },
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          console.error(`[image-proxy] fetch failed for ${parsed.toString()}: ${message}`);
          return new Response("Proxy failed", {
            status: 502,
            headers: CORS_HEADERS,
          });
        } finally {
          clearTimeout(timeout);
        }
      },
    },
  },
});

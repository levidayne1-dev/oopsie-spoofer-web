import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const BOT_UA = "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)";

function unescapeHtmlAndJson(raw: string): string {
  return raw
    .replace(/\\u0026/g, "&")
    .replace(/\\u002F/g, "/")
    .replace(/\\\//g, "/")
    .replace(/&amp;/g, "&")
    .trim();
}

function extractOgVideo(html: string): { playUrl: string; title: string } | null {
  const vid =
    html.match(/<meta[^>]+property=["']og:video(?::secure_url)?["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:video(?::secure_url)?["']/i) ||
    html.match(/<source[^>]+src=["'](https:\/\/[^"']+\.mp4[^"']*)["']/i);
  if (!vid?.[1]) return null;
  const playUrl = unescapeHtmlAndJson(vid[1]);
  if (!playUrl.startsWith("http")) return null;

  const desc =
    html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  const title = desc?.[1] ? unescapeHtmlAndJson(desc[1]).slice(0, 140) : "";
  return { playUrl, title };
}

async function resolveInstagram(cleanUrl: string) {
  let workingUrl = cleanUrl;
  // Instagram mobile app Copy Link produces /share/reel/... or /share/... redirects
  if (/instagram\.com\/share\//i.test(workingUrl)) {
    try {
      const redir = await fetch(workingUrl, {
        method: "GET",
        headers: { "User-Agent": BROWSER_UA },
        redirect: "follow",
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (redir.url && redir.url.includes("instagram.com")) {
        workingUrl = redir.url;
      }
    } catch {
      // keep original
    }
  }

  const m = workingUrl.match(/instagram\.com\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i);
  if (!m) {
    return { resolved: false, reason: `could not parse Instagram shortcode from ${workingUrl}` };
  }
  const shortcode = m[1];
  const tried: string[] = [];

  // 1-3. Open community Instagram embed proxies (no CAPTCHA, return og:video mp4)
  for (const host of ["vxinstagram.com", "kkinstagram.com", "eeinstagram.com"]) {
    try {
      const r = await fetch(`https://${host}/reel/${shortcode}/`, {
        headers: { "User-Agent": BOT_UA, Accept: "text/html,*/*" },
        redirect: "follow",
        cache: "no-store",
        signal: AbortSignal.timeout(9000),
      });
      if (r.ok) {
        const html = await r.text();
        const found = extractOgVideo(html);
        if (found) {
          return {
            resolved: true,
            provider: host,
            id: shortcode,
            title: found.title,
            play_url: found.playUrl,
          };
        }
      }
      tried.push(`${host}:${r.status}`);
    } catch {
      tried.push(`${host}:err`);
    }
  }

  // 4. Instagram public embed page
  try {
    const embedRes = await fetch(
      `https://www.instagram.com/p/${shortcode}/embed/captioned/`,
      {
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(9000),
      }
    );
    if (embedRes.ok) {
      const html = await embedRes.text();
      const vidMatch =
        html.match(/"video_url":"(https:[^"]+)"/) ||
        html.match(/video_url\\":\\"(https:[^"\\]+)/);
      if (vidMatch?.[1]) {
        const playUrl = unescapeHtmlAndJson(vidMatch[1]);
        const capMatch = html.match(/"edge_media_to_caption":\{"edges":\[\{"node":\{"text":"([^"]+)"/);
        const title = capMatch?.[1] ? unescapeHtmlAndJson(capMatch[1]).slice(0, 140) : "";
        return { resolved: true, provider: "ig-embed", id: shortcode, title, play_url: playUrl };
      }
    }
    tried.push(`ig-embed:${embedRes.status}`);
  } catch {
    tried.push("ig-embed:err");
  }

  // 5. Instagram public GraphQL web POST query
  try {
    const body = new URLSearchParams({
      variables: JSON.stringify({ shortcode }),
      doc_id: "8845758582119845",
    }).toString();
    const gqlRes = await fetch("https://www.instagram.com/graphql/query", {
      method: "POST",
      headers: {
        "User-Agent": BROWSER_UA,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "*/*",
        "X-IG-App-ID": "936619743392459",
        Referer: `https://www.instagram.com/reel/${shortcode}/`,
      },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(9000),
    });
    if (gqlRes.ok) {
      const data = await gqlRes.json();
      const media = data?.data?.xdt_shortcode_media;
      const playUrl = media?.video_url;
      if (playUrl) {
        const title =
          media?.edge_media_to_caption?.edges?.[0]?.node?.text?.slice(0, 140) || "";
        return { resolved: true, provider: "ig-graphql", id: shortcode, title, play_url: playUrl };
      }
    }
    tried.push(`ig-gql:${gqlRes.status}`);
  } catch {
    tried.push("ig-gql:err");
  }

  return { resolved: false, reason: `all IG providers failed (${tried.join(", ")})` };
}

async function resolveTikTok(cleanUrl: string) {
  // 1. Primary: tikwm.com API
  try {
    const body = new URLSearchParams({ url: cleanUrl, hd: "1" }).toString();
    const res = await fetch("https://www.tikwm.com/api/", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        "User-Agent": BROWSER_UA,
        Referer: "https://www.tikwm.com/",
        Origin: "https://www.tikwm.com",
      },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    });

    if (res.ok) {
      const json = await res.json();
      if (json?.code === 0 && json?.data) {
        const d = json.data;
        const playUrl = d.play || d.hdplay || d.wmplay || "";
        if (playUrl) {
          return {
            resolved: true,
            provider: "tikwm",
            id: String(d.id || "tiktok"),
            title: String(d.title || ""),
            play_url: playUrl,
            hdplay_url: d.hdplay || "",
          };
        }
      }
    }
  } catch {
    // fall through to backup provider
  }

  // 2. Fallback: vxtiktok.com / tnktok.com open embed proxy
  for (const host of ["vxtiktok.com", "tnktok.com"]) {
    try {
      const proxied = cleanUrl.replace(/https?:\/\/(?:www\.|vm\.|vt\.)?tiktok\.com/i, `https://${host}`);
      const r = await fetch(proxied, {
        headers: { "User-Agent": BOT_UA, Accept: "text/html,*/*" },
        redirect: "follow",
        cache: "no-store",
        signal: AbortSignal.timeout(9000),
      });
      if (r.ok) {
        const html = await r.text();
        const found = extractOgVideo(html);
        if (found) {
          return {
            resolved: true,
            provider: host,
            id: "tiktok",
            title: found.title,
            play_url: found.playUrl,
          };
        }
      }
    } catch {
      continue;
    }
  }

  return { resolved: false, reason: "all TikTok resolvers failed" };
}

export async function POST(req: NextRequest) {
  try {
    const { url } = (await req.json()) as { url?: string };
    const cleanUrl = (url || "").trim();
    if (!cleanUrl) {
      return NextResponse.json({ error: "Missing url" }, { status: 400 });
    }

    const lower = cleanUrl.toLowerCase();
    if (lower.includes("tiktok.com")) {
      return NextResponse.json(await resolveTikTok(cleanUrl));
    }
    if (lower.includes("instagram.com")) {
      return NextResponse.json(await resolveInstagram(cleanUrl));
    }

    return NextResponse.json({ resolved: false });
  } catch (err) {
    return NextResponse.json({
      resolved: false,
      reason: err instanceof Error ? err.message : "resolve error",
    });
  }
}

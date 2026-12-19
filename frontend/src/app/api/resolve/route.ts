import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function unescapeJsonUrl(raw: string): string {
  return raw
    .replace(/\\u0026/g, "&")
    .replace(/\\u002F/g, "/")
    .replace(/\\\//g, "/")
    .replace(/&amp;/g, "&");
}

async function resolveInstagram(cleanUrl: string) {
  const m = cleanUrl.match(/instagram\.com\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i);
  if (!m) {
    return { resolved: false, reason: "could not parse Instagram shortcode" };
  }
  const shortcode = m[1];

  // 1. Try Instagram public embed page (often includes video_url in embedded JSON without login)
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
      }
    );
    if (embedRes.ok) {
      const html = await embedRes.text();
      const vidMatch =
        html.match(/"video_url":"(https:[^"]+)"/) ||
        html.match(/video_url\\":\\"(https:[^"\\]+)/);
      if (vidMatch?.[1]) {
        const playUrl = unescapeJsonUrl(vidMatch[1]);
        const capMatch = html.match(/"edge_media_to_caption":\{"edges":\[\{"node":\{"text":"([^"]+)"/);
        const title = capMatch?.[1] ? unescapeJsonUrl(capMatch[1]).slice(0, 140) : "";
        return { resolved: true, id: shortcode, title, play_url: playUrl };
      }
    }
  } catch {
    // fall through
  }

  // 2. Try Instagram anonymous GraphQL web_info query
  try {
    const vars = encodeURIComponent(JSON.stringify({ shortcode }));
    const gqlRes = await fetch(
      `https://www.instagram.com/graphql/query/?query_hash=b3055c01b4b222b8a47dc12b090e4e64&variables=${vars}`,
      {
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "application/json",
          "X-IG-App-ID": "936619743392459",
          Referer: `https://www.instagram.com/reel/${shortcode}/`,
        },
        cache: "no-store",
      }
    );
    if (gqlRes.ok) {
      const data = await gqlRes.json();
      const media = data?.data?.shortcode_media;
      const playUrl = media?.video_url;
      if (playUrl) {
        const title =
          media?.edge_media_to_caption?.edges?.[0]?.node?.text?.slice(0, 140) || "";
        return { resolved: true, id: shortcode, title, play_url: playUrl };
      }
    }
  } catch {
    // fall through
  }

  return { resolved: false, reason: "instagram blocked anonymous cloud fetch" };
}

async function resolveTikTok(cleanUrl: string) {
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
  });

  if (!res.ok) {
    return { resolved: false, reason: `tikwm HTTP ${res.status}` };
  }

  const json = await res.json();
  if (json?.code !== 0 || !json?.data) {
    return { resolved: false, reason: json?.msg || "no data" };
  }

  const d = json.data;
  const playUrl = d.play || d.hdplay || d.wmplay || "";
  if (!playUrl) {
    return { resolved: false, reason: "no playable video url" };
  }

  return {
    resolved: true,
    id: String(d.id || "tiktok"),
    title: String(d.title || ""),
    play_url: playUrl,
    hdplay_url: d.hdplay || "",
  };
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

import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const { url } = (await req.json()) as { url?: string };
    const cleanUrl = (url || "").trim();
    if (!cleanUrl) {
      return NextResponse.json({ error: "Missing url" }, { status: 400 });
    }

    if (!cleanUrl.toLowerCase().includes("tiktok.com")) {
      return NextResponse.json({ resolved: false });
    }

    const body = new URLSearchParams({ url: cleanUrl, hd: "1" }).toString();
    const res = await fetch("https://www.tikwm.com/api/", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Referer: "https://www.tikwm.com/",
        Origin: "https://www.tikwm.com",
      },
      body,
      cache: "no-store",
    });

    if (!res.ok) {
      return NextResponse.json({ resolved: false, reason: `tikwm HTTP ${res.status}` });
    }

    const json = await res.json();
    if (json?.code !== 0 || !json?.data) {
      return NextResponse.json({ resolved: false, reason: json?.msg || "no data" });
    }

    const d = json.data;
    const playUrl = d.play || d.hdplay || d.wmplay || "";
    const hdPlayUrl = d.hdplay || "";
    if (!playUrl) {
      return NextResponse.json({ resolved: false, reason: "no playable video url" });
    }

    return NextResponse.json({
      resolved: true,
      id: String(d.id || "tiktok"),
      title: String(d.title || ""),
      play_url: playUrl,
      hdplay_url: hdPlayUrl,
    });
  } catch (err) {
    return NextResponse.json({
      resolved: false,
      reason: err instanceof Error ? err.message : "resolve error",
    });
  }
}

import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const target = req.nextUrl.searchParams.get("url") || "";
  const rawName = req.nextUrl.searchParams.get("name") || "video.mp4";
  const inline = req.nextUrl.searchParams.get("inline") === "1";
  const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, "_") || "video.mp4";

  if (
    !target.startsWith("https://oopsie-spoofer-api.onrender.com/") &&
    !target.startsWith("http://localhost:7860/")
  ) {
    return NextResponse.json({ error: "Invalid download source" }, { status: 400 });
  }

  try {
    const upstream = await fetch(target, { cache: "no-store" });
    if (!upstream.ok || !upstream.body) {
      return NextResponse.json(
        { error: `Upstream returned ${upstream.status}` },
        { status: upstream.status || 502 }
      );
    }

    const headers = new Headers();
    headers.set("Content-Type", "video/mp4");
    headers.set(
      "Content-Disposition",
      `${inline ? "inline" : "attachment"}; filename="${safeName}"`
    );
    headers.set("Cache-Control", "no-store");
    const len = upstream.headers.get("content-length");
    if (len) headers.set("Content-Length", len);

    return new NextResponse(upstream.body, { status: 200, headers });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Download proxy failed" },
      { status: 502 }
    );
  }
}

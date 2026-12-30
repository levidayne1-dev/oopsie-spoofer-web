"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Film,
  Link2,
  Loader2,
  Package,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  Upload,
  XCircle,
} from "lucide-react";
import {
  JobStatus,
  checkHealth,
  pollJob,
  scanProfileTop,
  startProcessJob,
  variantFileUrl,
  zipDownloadUrl,
} from "@/lib/api";

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function parseLinks(raw: string): string[] {
  // Handle links glued together without spaces (e.g. https://...https://...) and links missing https://
  const separated = raw.replace(/(?!^)(https?:\/\/)/gi, "\n$1");
  const tokens = separated.split(/[\s,;]+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (let t of tokens) {
    t = t.trim().replace(/[)>.,]+$/, "");
    if (!t) continue;
    if (!/^https?:\/\//i.test(t) && /^(?:www\.|vm\.|vt\.)?(?:tiktok\.com|instagram\.com)\//i.test(t)) {
      t = `https://${t}`;
    }
    if (/^https?:\/\/.+\..+/i.test(t) && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

interface QueueItem {
  id: string;
  label: string;
  url?: string;
  file?: File;
  state: "waiting" | "running" | "done" | "skipped";
  stage: string;
  job?: JobStatus;
  error?: string;
}

export default function HomePage() {
  const [backendStatus, setBackendStatus] = useState<"waking" | "online" | "offline">("waking");
  const [geminiEnabled, setGeminiEnabled] = useState(false);

  // Input source
  const [sourceMode, setSourceMode] = useState<"link" | "page" | "upload">("link");
  const [linksText, setLinksText] = useState("");
  const [profileInput, setProfileInput] = useState("");
  const [scanLimit, setScanLimit] = useState(100);
  const [topN, setTopN] = useState(10);
  const [scanningProfile, setScanningProfile] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Optional customization drawer
  const [showCustomize, setShowCustomize] = useState(false);
  const [niche, setNiche] = useState<"auto" | "nba" | "nfl" | "gaming">("auto");
  const [autoCaption, setAutoCaption] = useState(true);
  const [smartSnip, setSmartSnip] = useState(true);
  const [customCaption, setCustomCaption] = useState("");
  const [audioMode, setAudioMode] = useState<"auto_music" | "mute" | "original">("auto_music");
  const [platform, setPlatform] = useState<"instagram" | "tiktok">("instagram");
  const [strength, setStrength] = useState<"medium" | "hard" | "extreme">("hard");
  const [count, setCount] = useState(1);
  const [textPosition, setTextPosition] = useState<"top" | "center" | "bottom">("top");
  const [textStyle, setTextStyle] = useState<"cover" | "spin" | "classic" | "box" | "whitebox" | "minimal">("cover");

  // Batch queue state
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [isRunningBatch, setIsRunningBatch] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [savingFile, setSavingFile] = useState<string | null>(null);
  const [savingBulk, setSavingBulk] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [cachedUrls, setCachedUrls] = useState<Record<string, boolean>>({});
  const [expandedJobs, setExpandedJobs] = useState<Record<string, boolean>>({});
  const cachedBlobsRef = useRef<Record<string, Blob>>({});
  const cancelBatchRef = useRef(false);

  const wakeBackend = async (maxAttempts = 15): Promise<boolean> => {
    setBackendStatus("waking");
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const h = await checkHealth();
        if (h.ok) {
          setBackendStatus("online");
          setGeminiEnabled(Boolean(h.gemini_enabled));
          return true;
        }
      } catch {
        // Render free tier returns 502 while spinning up from sleep; retry automatically
      }
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
    setBackendStatus("offline");
    return false;
  };

  useEffect(() => {
    void wakeBackend(15);
  }, []);

  const preCacheBestBlob = (job: JobStatus) => {
    const winner = job.best_file || job.files?.[0];
    if (!winner) return;
    const url = variantFileUrl(job.job_id, winner.name);
    if (cachedBlobsRef.current[url]) return;
    fetch(url)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (b) {
          cachedBlobsRef.current[url] = b;
          setCachedUrls((prev) => ({ ...prev, [url]: true }));
        }
      })
      .catch(() => {});
  };

  const triggerSameOriginDownload = (url: string, filename: string) => {
    const proxyUrl = `/api/download?url=${encodeURIComponent(url)}&name=${encodeURIComponent(filename)}`;
    const a = document.createElement("a");
    a.href = proxyUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleSaveVideo = async (url: string, filename: string) => {
    setSaveNotice(null);
    const cached = cachedBlobsRef.current[url];

    // FAST PATH (0ms — stays inside iOS user gesture!): share cached File directly to Apple Photos
    if (cached) {
      const file = new File([cached], filename, { type: "video/mp4" });
      if (
        typeof navigator !== "undefined" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [file] })
      ) {
        try {
          // Pass ONLY { files } (no title) so iOS Share Sheet always shows "Save Video"
          await navigator.share({ files: [file] });
          return;
        } catch (shareErr) {
          if (shareErr instanceof Error && shareErr.name === "AbortError") {
            return;
          }
        }
      }
      // Desktop / non-share fallback
      const blobUrl = URL.createObjectURL(cached);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
      return;
    }

    // If not cached yet, fetch & cache it first, then try share or same-origin download proxy
    setSavingFile(filename);
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      const blob = await res.blob();
      cachedBlobsRef.current[url] = blob;
      setCachedUrls((prev) => ({ ...prev, [url]: true }));

      const file = new File([blob], filename, { type: "video/mp4" });
      if (
        typeof navigator !== "undefined" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [file] })
      ) {
        try {
          await navigator.share({ files: [file] });
          return;
        } catch (shareErr) {
          if (shareErr instanceof Error && shareErr.name === "AbortError") return;
          // iOS revoked user gesture after async fetch — prompt user to tap once more (now 0ms instant!)
          setSaveNotice("Video loaded! Tap Save to Photos once more to open your iPhone Save sheet.");
          return;
        }
      }
      triggerSameOriginDownload(url, filename);
    } catch {
      triggerSameOriginDownload(url, filename);
    } finally {
      setSavingFile(null);
    }
  };

  const handleBulkSaveAll = async () => {
    setSaveNotice(null);
    const readyItems = queue
      .filter((q) => q.state === "done" && q.job)
      .map((q) => {
        const best = q.job!.best_file || q.job!.files?.[0];
        return best ? { url: variantFileUrl(q.job!.job_id, best.name), name: best.name } : null;
      })
      .filter((x): x is { url: string; name: string } => Boolean(x));

    if (readyItems.length === 0) return;

    // Check if ALL videos are already cached in memory (0ms instant iOS multi-file Share Sheet!)
    const allCached = readyItems.every((it) => Boolean(cachedBlobsRef.current[it.url]));
    if (allCached) {
      const files = readyItems.map(
        (it) => new File([cachedBlobsRef.current[it.url]], it.name, { type: "video/mp4" })
      );
      if (
        typeof navigator !== "undefined" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files })
      ) {
        try {
          await navigator.share({ files });
          return;
        } catch (shareErr) {
          if (shareErr instanceof Error && shareErr.name === "AbortError") return;
        }
      }
      // Desktop fallback: download each one with short spacing
      for (const it of readyItems) {
        const blobUrl = URL.createObjectURL(cachedBlobsRef.current[it.url]);
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = it.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        await new Promise((r) => setTimeout(r, 350));
      }
      return;
    }

    // Pre-cache any missing videos first, then prompt 1-tap instant bulk save
    setSavingBulk(true);
    try {
      for (const it of readyItems) {
        if (!cachedBlobsRef.current[it.url]) {
          const res = await fetch(it.url);
          if (res.ok) {
            const b = await res.blob();
            cachedBlobsRef.current[it.url] = b;
            setCachedUrls((prev) => ({ ...prev, [it.url]: true }));
          }
        }
      }
      const files = readyItems
        .filter((it) => Boolean(cachedBlobsRef.current[it.url]))
        .map((it) => new File([cachedBlobsRef.current[it.url]], it.name, { type: "video/mp4" }));
      if (
        files.length > 0 &&
        typeof navigator !== "undefined" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files })
      ) {
        try {
          await navigator.share({ files });
          return;
        } catch (shareErr) {
          if (shareErr instanceof Error && shareErr.name === "AbortError") return;
          setSaveNotice(
            `All ${files.length} videos preloaded! Tap "Save All ${files.length} to Photos" once more to save them all at once.`
          );
          return;
        }
      }
      for (const it of readyItems) {
        triggerSameOriginDownload(it.url, it.name);
        await new Promise((r) => setTimeout(r, 400));
      }
    } finally {
      setSavingBulk(false);
    }
  };

  const updateQueueItem = (id: string, patch: Partial<QueueItem>) => {
    setQueue((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const processSingleItem = async (item: QueueItem) => {
    updateQueueItem(item.id, { state: "running", stage: "Starting..." });
    try {
      const fd = new FormData();
      if (item.url) {
        const cleanLink = item.url;
        fd.append("url", cleanLink);
        if (
          cleanLink.toLowerCase().includes("tiktok.com") ||
          cleanLink.toLowerCase().includes("instagram.com")
        ) {
          updateQueueItem(item.id, { stage: "Resolving link..." });
          try {
            const r = await fetch("/api/resolve", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ url: cleanLink }),
            });
            if (r.ok) {
              const resolved = await r.json();
              if (resolved?.resolved && resolved?.play_url) {
                fd.append("direct_media_url", resolved.play_url);
                if (resolved.title) fd.append("direct_title", resolved.title);
              }
            }
          } catch {
            // Fall back to Render-side resolution
          }
        }
      } else if (item.file) {
        updateQueueItem(item.id, { stage: "Uploading video..." });
        fd.append("file", item.file);
      }

      fd.append("platform", platform);
      fd.append("strength", strength);
      fd.append("count", String(count));
      fd.append("mirror_pct", "0");
      fd.append("speed_shift", "true");
      fd.append("keep_resolution", "true");
      fd.append("auto_caption", String(autoCaption));
      fd.append("smart_snip", String(smartSnip));
      fd.append("niche", niche);
      fd.append("text_overlay", customCaption.trim());
      fd.append("text_position", textPosition);
      fd.append("text_style", textStyle);
      fd.append("audio_mode", audioMode);
      fd.append("strip_audio", String(audioMode === "mute"));

      let job_id = "";
      try {
        ({ job_id } = await startProcessJob(fd));
      } catch {
        // iOS Safari throws "Load failed" on transient cold-start/network hiccups; wake & retry once
        updateQueueItem(item.id, { stage: "Reconnecting to engine..." });
        await wakeBackend(8);
        ({ job_id } = await startProcessJob(fd));
      }
      setBackendStatus("online");

      // Poll until done or error (max ~4 mins per video so one stuck job never blocks the batch)
      const deadline = Date.now() + 240_000;
      while (Date.now() < deadline) {
        if (cancelBatchRef.current) {
          updateQueueItem(item.id, { state: "skipped", error: "Stopped by user", stage: "Stopped" });
          return;
        }
        await new Promise((r) => setTimeout(r, 2000));
        try {
          const st = await pollJob(job_id);
          updateQueueItem(item.id, { stage: st.stage, job: st });
          if (st.status === "done") {
            preCacheBestBlob(st);
            updateQueueItem(item.id, { state: "done", stage: st.stage, job: st });
            return;
          }
          if (st.status === "error") {
            updateQueueItem(item.id, {
              state: "skipped",
              stage: "Skipped",
              error: st.error || "Could not process this link",
              job: st,
            });
            return;
          }
        } catch {
          // Transient poll hiccup — keep waiting
        }
      }
      updateQueueItem(item.id, {
        state: "skipped",
        stage: "Timed out",
        error: "Timed out on this video — moved to next.",
      });
    } catch (err) {
      updateQueueItem(item.id, {
        state: "skipped",
        stage: "Skipped",
        error: err instanceof Error ? err.message : "Failed — moved to next",
      });
    }
  };

  const runBatch = async (items: QueueItem[]) => {
    cancelBatchRef.current = false;
    setIsRunningBatch(true);
    setSubmitError(null);

    try {
      if (backendStatus !== "online") {
        const awake = await wakeBackend(15);
        if (!awake) {
          setSubmitError("Cloud engine took too long to wake up. Tap Go one more time.");
          setIsRunningBatch(false);
          return;
        }
      }

      for (const item of items) {
        if (cancelBatchRef.current) break;
        await processSingleItem(item);
      }
    } finally {
      setIsRunningBatch(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    let items: QueueItem[] = [];
    if (sourceMode === "page") {
      if (!profileInput.trim()) {
        setSubmitError("Enter a TikTok @username or page URL (e.g. @nba).");
        return;
      }
      setScanningProfile(true);
      try {
        if (backendStatus !== "online") {
          const awake = await wakeBackend(15);
          if (!awake) throw new Error("Cloud engine took too long to wake up. Tap Go again.");
        }
        const scan = await scanProfileTop(profileInput.trim(), scanLimit, topN);
        items = scan.videos.map((v, idx) => ({
          id: `page_${Date.now()}_${idx}`,
          label: `${v.views ? `${(v.views / 1000).toFixed(1)}k views • ` : ""}${v.title || v.url}`,
          url: v.url,
          state: "waiting",
          stage: "Waiting in queue...",
        }));
        setSaveNotice(
          `Scanned ${scan.scanned} videos from ${profileInput.trim()} — queued Top ${scan.top_n} most viewed!`
        );
      } catch (err) {
        setSubmitError(err instanceof Error ? err.message : "Could not scan that TikTok page.");
        return;
      } finally {
        setScanningProfile(false);
      }
    } else if (sourceMode === "link") {
      const urls = parseLinks(linksText);
      if (urls.length === 0) {
        setSubmitError("Paste at least one TikTok or Instagram link (one per line).");
        return;
      }
      items = urls.map((u, idx) => ({
        id: `link_${Date.now()}_${idx}`,
        label: u.replace(/^https?:\/\/(www\.)?/i, ""),
        url: u,
        state: "waiting",
        stage: "Waiting in queue...",
      }));
    } else {
      if (selectedFiles.length === 0) {
        setSubmitError("Pick one or more videos from your camera roll or files.");
        return;
      }
      items = selectedFiles.map((f, idx) => ({
        id: `file_${Date.now()}_${idx}`,
        label: f.name,
        file: f,
        state: "waiting",
        stage: "Waiting in queue...",
      }));
    }

    setQueue(items);
    await runBatch(items);
  };

  const parsedLinkCount = parseLinks(linksText).length;
  const doneCount = queue.filter((q) => q.state === "done").length;
  const skippedCount = queue.filter((q) => q.state === "skipped").length;
  const runningItem = queue.find((q) => q.state === "running");

  return (
    <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
      {/* Header */}
      <header className="mb-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-500/20 text-indigo-400 ring-1 ring-indigo-500/30">
            <Film className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white">OOPSIE Autopilot</h1>
            <p className="text-xs text-zinc-400">Drop 1 or 20 links. We process every one we can.</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void wakeBackend(15)}
          className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/80 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700"
        >
          <span
            className={`h-2 w-2 rounded-full ${
              backendStatus === "online"
                ? "bg-emerald-400"
                : backendStatus === "waking"
                ? "bg-amber-400 animate-pulse"
                : "bg-rose-500"
            }`}
          />
          {backendStatus === "online"
            ? geminiEnabled
              ? "Ready • Vision AI"
              : "Ready"
            : backendStatus === "waking"
            ? "Waking (~20s)..."
            : "Tap to Wake"}
          <RefreshCw className="h-3 w-3 text-zinc-500" />
        </button>
      </header>

      {/* Main Bulk Input Card */}
      <form
        onSubmit={handleSubmit}
        className="rounded-3xl border border-zinc-800/90 bg-zinc-900/70 p-5 shadow-2xl backdrop-blur sm:p-6"
      >
        {/* Source Switcher */}
        <div className="mb-4 grid grid-cols-3 gap-1.5 rounded-2xl bg-zinc-950 p-1.5 ring-1 ring-zinc-800">
          <button
            type="button"
            onClick={() => setSourceMode("link")}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold transition ${
              sourceMode === "link"
                ? "bg-indigo-600 text-white shadow"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
            Bulk Links
          </button>
          <button
            type="button"
            onClick={() => setSourceMode("page")}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold transition ${
              sourceMode === "page"
                ? "bg-indigo-600 text-white shadow"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Trophy className="h-3.5 w-3.5" />
            TikTok Page
          </button>
          <button
            type="button"
            onClick={() => setSourceMode("upload")}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold transition ${
              sourceMode === "upload"
                ? "bg-indigo-600 text-white shadow"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Upload className="h-3.5 w-3.5" />
            Upload
          </button>
        </div>

        {sourceMode === "page" ? (
          <div className="space-y-3">
            <input
              type="text"
              value={profileInput}
              onChange={(e) => setProfileInput(e.target.value)}
              placeholder="@username or https://www.tiktok.com/@username"
              className="w-full rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-3.5 text-sm text-white placeholder-zinc-500 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
            <div className="grid grid-cols-2 gap-3 rounded-2xl border border-zinc-800/80 bg-zinc-950/60 p-3.5">
              <div>
                <div className="mb-1 flex justify-between text-[11px]">
                  <span className="text-zinc-400">Scan last videos</span>
                  <span className="font-semibold text-white">{scanLimit}</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={100}
                  step={10}
                  value={scanLimit}
                  onChange={(e) => setScanLimit(Number(e.target.value))}
                  className="w-full accent-indigo-500"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[11px]">
                  <span className="text-zinc-400">Pick Top Most Viewed</span>
                  <span className="font-semibold text-emerald-400">Top {topN}</span>
                </div>
                <input
                  type="range"
                  min={3}
                  max={20}
                  value={topN}
                  onChange={(e) => setTopN(Number(e.target.value))}
                  className="w-full accent-emerald-500"
                />
              </div>
            </div>
            <p className="text-[11px] text-zinc-500">
              Scans the page&apos;s last {scanLimit} videos, ranks by view count, and automatically spoofs the Top {topN} viral hits.
            </p>
          </div>
        ) : sourceMode === "link" ? (
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] text-zinc-400">
                {parsedLinkCount > 0
                  ? `${parsedLinkCount} ${parsedLinkCount === 1 ? "link" : "links"} queued`
                  : "Paste 1 or more TikTok / IG links"}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const clip = (await navigator.clipboard.readText()).trim();
                      if (clip) {
                        setLinksText((prev) => (prev.trim() ? `${prev.trim()}\n${clip}` : clip));
                      }
                    } catch {
                      setSubmitError("Long-press inside the box and tap Paste.");
                    }
                  }}
                  className="rounded-lg bg-indigo-500/20 px-2.5 py-1 text-[11px] font-semibold text-indigo-300 ring-1 ring-indigo-500/30 hover:bg-indigo-500/30"
                >
                  + Paste from Clipboard
                </button>
                {linksText && (
                  <button
                    type="button"
                    onClick={() => setLinksText("")}
                    className="text-[11px] text-zinc-500 hover:text-zinc-300"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
            <textarea
              rows={4}
              value={linksText}
              onChange={(e) => setLinksText(e.target.value)}
              placeholder={"Paste as many TikTok or IG links as you want (one per line)...\nhttps://www.tiktok.com/t/...\nhttps://www.tiktok.com/t/..."}
              className="w-full resize-y rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-3.5 text-sm text-white placeholder-zinc-500 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>
        ) : (
          <div
            onClick={() => fileInputRef.current?.click()}
            className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-700 bg-zinc-950/70 px-6 py-8 text-center transition hover:border-indigo-500/60"
          >
            <Upload className="mb-2 h-6 w-6 text-indigo-400" />
            <p className="text-sm font-medium text-zinc-100">
              {selectedFiles.length > 0
                ? `${selectedFiles.length} ${selectedFiles.length === 1 ? "video" : "videos"} selected`
                : "Tap to pick 1 or more videos"}
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              {selectedFiles.length > 0
                ? selectedFiles
                    .slice(0, 3)
                    .map((f) => f.name)
                    .join(", ") + (selectedFiles.length > 3 ? ` +${selectedFiles.length - 3} more` : "")
                : "Select multiple MP4 / MOV files at once"}
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*"
              multiple
              className="hidden"
              onChange={(e) => setSelectedFiles(Array.from(e.target.files || []))}
            />
          </div>
        )}

        {/* 1-Tap Competitor Niche Mode Bar */}
        <div className="mt-4">
          <div className="grid grid-cols-4 gap-1.5">
            {(
              [
                ["auto", "✨ Auto"],
                ["nba", "🏀 NBA"],
                ["nfl", "🏈 NFL"],
                ["gaming", "🎮 Gaming"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setNiche(val)}
                className={`rounded-xl py-2 text-xs font-semibold ring-1 transition ${
                  niche === val
                    ? "bg-indigo-600/90 text-white ring-indigo-400/60 shadow"
                    : "bg-zinc-950/80 text-zinc-400 ring-zinc-800 hover:text-zinc-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Quick status badges + customize toggle */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/10 px-2.5 py-1 text-[11px] font-medium text-indigo-300 ring-1 ring-indigo-500/20">
              ♪ {audioMode === "auto_music" ? "Auto vibe sound" : audioMode === "mute" ? "Muted" : "Original audio"}
            </span>
            {smartSnip && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/20">
                ✂ Smart Snip (12s cuts)
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowCustomize((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Customize
            {showCustomize ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>

        {/* Optional Customize Drawer */}
        {showCustomize && (
          <div className="mt-4 space-y-4 rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-200">
                <input
                  type="checkbox"
                  checked={autoCaption}
                  onChange={(e) => setAutoCaption(e.target.checked)}
                  className="h-4 w-4 rounded accent-indigo-500"
                />
                Auto-caption to fit video
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-200">
                <input
                  type="checkbox"
                  checked={smartSnip}
                  onChange={(e) => setSmartSnip(e.target.checked)}
                  className="h-4 w-4 rounded accent-emerald-500"
                />
                Smart Snip long clips (&gt;15s → 12s)
              </label>
            </div>

            <input
              type="text"
              value={customCaption}
              onChange={(e) => setCustomCaption(e.target.value)}
              placeholder="Optional custom caption override (leave blank for auto)"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500 outline-none focus:border-indigo-500"
            />

            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">Audio</label>
              <select
                value={audioMode}
                onChange={(e) => setAudioMode(e.target.value as "auto_music" | "mute" | "original")}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs text-white"
              >
                <option value="auto_music">Auto-mute &amp; add matching vibe music (Default)</option>
                <option value="mute">Mute only (add trending IG/TikTok sound in app)</option>
                <option value="original">Keep original audio</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Platform</label>
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value as "instagram" | "tiktok")}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs text-white"
                >
                  <option value="instagram">Instagram</option>
                  <option value="tiktok">TikTok</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Edit Strength</label>
                <select
                  value={strength}
                  onChange={(e) => setStrength(e.target.value as "medium" | "hard" | "extreme")}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs text-white"
                >
                  <option value="medium">Medium</option>
                  <option value="hard">Hard (Best)</option>
                  <option value="extreme">Extreme</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">
                  Per Video ({count === 1 ? "Best Only" : `${count}x`})
                </label>
                <input
                  type="range"
                  min={1}
                  max={6}
                  value={count}
                  onChange={(e) => setCount(Number(e.target.value))}
                  className="mt-2 w-full accent-indigo-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Caption Position</label>
                <select
                  value={textPosition}
                  onChange={(e) => setTextPosition(e.target.value as "top" | "center" | "bottom")}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs text-white"
                >
                  <option value="top">Top</option>
                  <option value="center">Center</option>
                  <option value="bottom">Bottom</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Caption Style</label>
                <select
                  value={textStyle}
                  onChange={(e) =>
                    setTextStyle(e.target.value as "cover" | "spin" | "classic" | "box" | "whitebox" | "minimal")
                  }
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs text-white"
                >
                  <option value="cover">Solid Cover Banner (Black/White — Covers Old Text)</option>
                  <option value="spin">Auto Color Spin</option>
                  <option value="classic">Classic Outline</option>
                  <option value="box">Dark Pill</option>
                  <option value="whitebox">IG White Box</option>
                  <option value="minimal">Clean Minimal</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {submitError && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{submitError}</span>
          </div>
        )}

        <div className="mt-5 flex gap-2">
          <button
            type="submit"
            disabled={isRunningBatch || scanningProfile}
            className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-6 py-4 text-sm font-semibold text-white shadow-lg shadow-indigo-600/25 transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {scanningProfile ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Scanning last {scanLimit} videos for Top {topN}...
              </>
            ) : isRunningBatch ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Processing {doneCount + skippedCount + 1}/{queue.length}...
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                {sourceMode === "page"
                  ? `Scan & Auto-Spoof Top ${topN} Videos`
                  : sourceMode === "link" && parsedLinkCount > 1
                  ? `Auto-Spoof All ${parsedLinkCount} Links`
                  : sourceMode === "upload" && selectedFiles.length > 1
                  ? `Auto-Spoof All ${selectedFiles.length} Videos`
                  : "Auto-Spoof & Pick Best"}
              </>
            )}
          </button>

          {isRunningBatch && (
            <button
              type="button"
              onClick={() => {
                cancelBatchRef.current = true;
              }}
              className="rounded-2xl border border-rose-500/40 bg-rose-500/15 px-4 text-xs font-semibold text-rose-300 hover:bg-rose-500/25"
            >
              Stop
            </button>
          )}
        </div>
      </form>

      {/* Batch Summary Bar */}
      {queue.length > 0 && (
        <section className="mt-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/80 px-4 py-3 text-xs">
            <div className="flex items-center gap-3">
              <span className="font-semibold text-white">
                Batch: {doneCount + skippedCount}/{queue.length}
              </span>
              <span className="inline-flex items-center gap-1 text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" /> {doneCount} Ready
              </span>
              {skippedCount > 0 && (
                <span className="inline-flex items-center gap-1 text-amber-400">
                  <XCircle className="h-3.5 w-3.5" /> {skippedCount} Skipped
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {runningItem && (
                <span className="truncate text-indigo-300">{runningItem.stage}</span>
              )}
              {doneCount > 0 && (
                <button
                  type="button"
                  disabled={savingBulk}
                  onClick={() => void handleBulkSaveAll()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow transition hover:bg-emerald-500 disabled:opacity-60"
                >
                  {savingBulk ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Preparing {doneCount}...
                    </>
                  ) : (
                    <>
                      <Download className="h-3.5 w-3.5" />
                      Save All {doneCount} to Photos
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {saveNotice && (
            <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-2.5 text-xs text-indigo-200">
              {saveNotice}
            </div>
          )}

          {/* Completed Video Cards (appear immediately as each one finishes!) */}
          {queue
            .filter((q) => q.state === "done" && q.job)
            .map((item, idx) => {
              const job = item.job!;
              const bestFile = job.best_file || job.files?.[0];
              if (!bestFile) return null;
              const expanded = Boolean(expandedJobs[item.id]);
              return (
                <div
                  key={item.id}
                  className="overflow-hidden rounded-3xl border border-emerald-500/30 bg-zinc-900/90 shadow-xl"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-emerald-500/10 px-5 py-3">
                    <div className="flex items-center gap-2">
                      <Trophy className="h-4 w-4 text-emerald-400" />
                      <span className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                        #{idx + 1} Ready • {bestFile.change_score ?? 90}% Transformed
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {bestFile.caption && (
                        <span className="rounded-full bg-zinc-950/80 px-2.5 py-0.5 text-[11px] text-zinc-200">
                          &ldquo;{bestFile.caption}&rdquo;
                        </span>
                      )}
                      {job.sound_label && (
                        <span className="rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-[11px] font-medium text-indigo-300">
                          ♪ {job.sound_label}
                        </span>
                      )}
                      {job.was_snipped && (
                        <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                          ✂ 12s edit
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="p-4 sm:p-5">
                    <video
                      src={variantFileUrl(job.job_id, bestFile.name)}
                      controls
                      playsInline
                      preload="metadata"
                      className="mx-auto aspect-[9/16] max-h-[420px] w-full rounded-2xl bg-black object-contain"
                    />

                    <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                      <button
                        type="button"
                        disabled={savingFile === bestFile.name}
                        onClick={() =>
                          handleSaveVideo(variantFileUrl(job.job_id, bestFile.name), bestFile.name)
                        }
                        className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-60"
                      >
                        {savingFile === bestFile.name ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Preparing video...
                          </>
                        ) : (
                          <>
                            <Download className="h-4 w-4" />
                            {cachedUrls[variantFileUrl(job.job_id, bestFile.name)]
                              ? `Save to Photos (${formatBytes(bestFile.size_bytes)})`
                              : `Load & Save (${formatBytes(bestFile.size_bytes)})`}
                          </>
                        )}
                      </button>

                      <a
                        href={`/api/download?url=${encodeURIComponent(
                          variantFileUrl(job.job_id, bestFile.name)
                        )}&name=${encodeURIComponent(bestFile.name)}`}
                        download={bestFile.name}
                        className="flex items-center justify-center gap-1.5 rounded-2xl border border-zinc-700 bg-zinc-800/80 px-4 py-3 text-xs font-semibold text-zinc-200 hover:bg-zinc-700"
                      >
                        Direct File
                      </a>

                      {job.files.length > 1 && job.zip_name && (
                        <a
                          href={zipDownloadUrl(job.job_id)}
                          className="flex items-center justify-center gap-2 rounded-2xl border border-zinc-700 bg-zinc-800/80 px-4 py-3 text-xs font-semibold text-zinc-200 hover:bg-zinc-700"
                        >
                          <Package className="h-4 w-4" />
                          All {job.files.length} (.zip)
                        </a>
                      )}
                    </div>

                    {job.files.length > 1 && (
                      <div className="mt-3 border-t border-zinc-800 pt-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedJobs((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                          }
                          className="flex w-full items-center justify-between text-xs text-zinc-400 hover:text-zinc-200"
                        >
                          <span>View all {job.files.length} variants</span>
                          {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                        </button>
                        {expanded && (
                          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
                            {job.files.map((f, fIdx) => {
                              const u = variantFileUrl(job.job_id, f.name);
                              return (
                                <div key={f.name} className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
                                  <video src={u} controls playsInline preload="metadata" className="aspect-[9/16] max-h-48 w-full bg-black object-contain" />
                                  <div className="flex items-center justify-between p-2">
                                    <span className="text-[11px] font-semibold text-white">#{fIdx + 1} • {f.change_score ?? 80}%</span>
                                    <button
                                      type="button"
                                      disabled={savingFile === f.name}
                                      onClick={() => handleSaveVideo(u, f.name)}
                                      className="rounded-lg bg-zinc-800 px-2 py-1 text-[11px] text-zinc-200 hover:bg-indigo-600"
                                    >
                                      Save
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

          {/* Pending / Running / Skipped Queue List */}
          {queue.some((q) => q.state !== "done") && (
            <div className="space-y-2 rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4">
              {queue
                .filter((q) => q.state !== "done")
                .map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-zinc-800/70 bg-zinc-950/70 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-zinc-200">{item.label}</p>
                      <p
                        className={`mt-0.5 text-[11px] ${
                          item.state === "skipped"
                            ? "text-amber-400"
                            : item.state === "running"
                            ? "text-indigo-300"
                            : "text-zinc-500"
                        }`}
                      >
                        {item.state === "skipped" ? `Skipped: ${item.error}` : item.stage}
                      </p>
                    </div>
                    {item.state === "running" && (
                      <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-indigo-400" />
                    )}
                    {item.state === "skipped" && (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    )}
                  </div>
                ))}
            </div>
          )}
        </section>
      )}
    </main>
  );
}

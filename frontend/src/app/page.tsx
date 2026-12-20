"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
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
} from "lucide-react";
import {
  JobStatus,
  checkHealth,
  pollJob,
  startProcessJob,
  variantFileUrl,
  zipDownloadUrl,
} from "@/lib/api";

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function HomePage() {
  const [backendStatus, setBackendStatus] = useState<"waking" | "online" | "offline">("waking");
  const [geminiEnabled, setGeminiEnabled] = useState(false);

  // Input source
  const [sourceMode, setSourceMode] = useState<"link" | "upload">("link");
  const [videoUrl, setVideoUrl] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Optional customization drawer (hidden by default for zero-work Autopilot)
  const [showCustomize, setShowCustomize] = useState(false);
  const [autoCaption, setAutoCaption] = useState(true);
  const [smartSnip, setSmartSnip] = useState(true);
  const [customCaption, setCustomCaption] = useState("");
  const [audioMode, setAudioMode] = useState<"auto_music" | "mute" | "original">("auto_music");
  const [platform, setPlatform] = useState<"instagram" | "tiktok">("instagram");
  const [strength, setStrength] = useState<"medium" | "hard" | "extreme">("hard");
  const [count, setCount] = useState(1);
  const [textPosition, setTextPosition] = useState<"top" | "center" | "bottom">("center");
  const [textStyle, setTextStyle] = useState<"classic" | "box" | "whitebox" | "minimal">("classic");

  // Job state
  const [submitting, setSubmitting] = useState(false);
  const [job, setJob] = useState<JobStatus | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [showAllVariants, setShowAllVariants] = useState(false);
  const [savingFile, setSavingFile] = useState<string | null>(null);
  const cachedBlobsRef = useRef<Record<string, Blob>>({});

  // Pre-fetch the #1 best video blob as soon as job finishes so iOS Safari Share Sheet
  // fires instantaneously (0ms) inside the user's tap gesture without timing out.
  useEffect(() => {
    if (!job || job.status !== "done") return;
    const winner = job.best_file || job.files?.[0];
    if (!winner) return;
    const url = variantFileUrl(job.job_id, winner.name);
    if (cachedBlobsRef.current[url]) return;
    fetch(url)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (b) cachedBlobsRef.current[url] = b;
      })
      .catch(() => {});
  }, [job]);

  const handleSaveVideo = async (url: string, filename: string) => {
    setSavingFile(filename);
    try {
      let blob = cachedBlobsRef.current[url];
      if (!blob) {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Download failed (${res.status})`);
        blob = await res.blob();
        cachedBlobsRef.current[url] = blob;
      }
      const file = new File([blob], filename, { type: "video/mp4" });

      // On iPhone/iOS Safari & mobile, native Share Sheet lets you tap "Save Video" straight to Photos
      if (
        typeof navigator !== "undefined" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [file] })
      ) {
        try {
          await navigator.share({ files: [file], title: filename });
          return;
        } catch (shareErr) {
          if (shareErr instanceof Error && shareErr.name === "AbortError") {
            return;
          }
        }
      }

      // Desktop & fallback: same-origin Blob URL forces real file download
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    } finally {
      setSavingFile(null);
    }
  };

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

  useEffect(() => {
    if (!job || job.status === "done" || job.status === "error") return;
    const timer = setInterval(async () => {
      try {
        const next = await pollJob(job.job_id);
        setJob(next);
      } catch {
        // Retry on transient hiccup
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [job]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setShowAllVariants(false);

    if (sourceMode === "link" && !videoUrl.trim()) {
      setSubmitError("Paste a TikTok or Instagram link first.");
      return;
    }
    if (sourceMode === "upload" && !selectedFile) {
      setSubmitError("Choose a video from your camera roll or files first.");
      return;
    }

    const fd = new FormData();
    if (sourceMode === "link") {
      const cleanLink = videoUrl.trim();
      fd.append("url", cleanLink);
      // Pre-resolve TikTok & Instagram links via Vercel's network (avoids Render cloud-IP blocks)
      if (
        cleanLink.toLowerCase().includes("tiktok.com") ||
        cleanLink.toLowerCase().includes("instagram.com")
      ) {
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
    } else if (selectedFile) {
      fd.append("file", selectedFile);
    }
    fd.append("platform", platform);
    fd.append("strength", strength);
    fd.append("count", String(count));
    fd.append("mirror_pct", "50");
    fd.append("speed_shift", "true");
    fd.append("keep_resolution", "true");
    fd.append("auto_caption", String(autoCaption));
    fd.append("smart_snip", String(smartSnip));
    fd.append("text_overlay", customCaption.trim());
    fd.append("text_position", textPosition);
    fd.append("text_style", textStyle);
    fd.append("audio_mode", audioMode);
    fd.append("strip_audio", String(audioMode === "mute"));

    setSubmitting(true);
    try {
      // If Render is still asleep, wait for it to finish booting before submitting
      if (backendStatus !== "online") {
        const awake = await wakeBackend(15);
        if (!awake) {
          throw new Error("Cloud engine took too long to wake up. Tap Go one more time.");
        }
      }
      const { job_id } = await startProcessJob(fd);
      setBackendStatus("online");
      setJob({
        job_id,
        status: "queued",
        stage: "Starting autopilot...",
        total: count,
        completed: 0,
        files: [],
        best_file: null,
        zip_name: null,
        error: null,
      });
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Engine is waking up — wait 15 seconds and tap Go again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const isBusy = submitting || (job !== null && job.status !== "done" && job.status !== "error");
  const progressPct =
    job && job.total > 0
      ? job.status === "done"
        ? 100
        : job.status === "downloading"
        ? 12
        : job.status === "analyzing"
        ? 22
        : Math.max(25, Math.round(25 + (job.completed / job.total) * 75))
      : 0;

  const bestFile = job?.best_file || (job?.files?.[0] ?? null);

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
            <p className="text-xs text-zinc-400">Drop a link or video. We edit 6 &amp; pick the best.</p>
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

      {/* Main One-Tap Card */}
      <form
        onSubmit={handleSubmit}
        className="rounded-3xl border border-zinc-800/90 bg-zinc-900/70 p-5 shadow-2xl backdrop-blur sm:p-6"
      >
        {/* Source Switcher */}
        <div className="mb-4 grid grid-cols-2 gap-1.5 rounded-2xl bg-zinc-950 p-1.5 ring-1 ring-zinc-800">
          <button
            type="button"
            onClick={() => setSourceMode("link")}
            className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold transition ${
              sourceMode === "link"
                ? "bg-indigo-600 text-white shadow"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Link2 className="h-4 w-4" />
            Paste TikTok / IG Link
          </button>
          <button
            type="button"
            onClick={() => setSourceMode("upload")}
            className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold transition ${
              sourceMode === "upload"
                ? "bg-indigo-600 text-white shadow"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Upload className="h-4 w-4" />
            Upload Video
          </button>
        </div>

        {sourceMode === "link" ? (
          <input
            type="url"
            value={videoUrl}
            onChange={(e) => setVideoUrl(e.target.value)}
            placeholder="Paste TikTok or Instagram Reel link here..."
            className="w-full rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-4 text-sm text-white placeholder-zinc-500 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
          />
        ) : (
          <div
            onClick={() => fileInputRef.current?.click()}
            className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-700 bg-zinc-950/70 px-6 py-8 text-center transition hover:border-indigo-500/60"
          >
            <Upload className="mb-2 h-6 w-6 text-indigo-400" />
            <p className="text-sm font-medium text-zinc-100">
              {selectedFile ? selectedFile.name : "Tap to pick a video"}
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              {selectedFile ? formatBytes(selectedFile.size) : "MP4 or MOV from your phone / Mac"}
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
            />
          </div>
        )}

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
                  Exports ({count === 1 ? "Best Only — Fast" : `${count} videos`})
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
                    setTextStyle(e.target.value as "classic" | "box" | "whitebox" | "minimal")
                  }
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs text-white"
                >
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

        <button
          type="submit"
          disabled={isBusy}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-6 py-4 text-sm font-semibold text-white shadow-lg shadow-indigo-600/25 transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isBusy ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {job?.stage || "Working..."}
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" />
              {count === 1 ? "Auto-Spoof & Pick Best" : `Auto-Spoof (${count} Variants)`}
            </>
          )}
        </button>

        <p className="mt-2.5 text-center text-[11px] text-zinc-500">
          Downloads watermark-free, mutes &amp; swaps in matching vibe music, writes a fitting caption, and renders the most changed video.
        </p>
      </form>

      {/* Live Progress */}
      {job && job.status !== "done" && (
        <section className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-zinc-200">{job.stage}</span>
            <span className="text-zinc-400">
              {job.completed}/{job.total}
            </span>
          </div>
          {job.status !== "error" && (
            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-indigo-500 transition-all duration-500"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}
          {job.auto_caption && (
            <p className="mt-3 text-xs text-indigo-300">
              Auto-caption chosen: <span className="font-semibold">&ldquo;{job.auto_caption}&rdquo;</span>
            </p>
          )}
          {job.error && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{job.error}</span>
            </div>
          )}
        </section>
      )}

      {/* #1 Best Pick Result */}
      {job && job.status === "done" && bestFile && (
        <section className="mt-6 overflow-hidden rounded-3xl border border-emerald-500/30 bg-zinc-900/90 shadow-2xl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-emerald-500/10 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Trophy className="h-4 w-4 text-emerald-400" />
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                #1 Best Pick • {bestFile.change_score ?? 90}% Transformed
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {bestFile.caption && (
                <span className="rounded-full bg-zinc-950/80 px-3 py-1 text-xs text-zinc-200">
                  &ldquo;{bestFile.caption}&rdquo;
                </span>
              )}
              {job.sound_label && (
                <span className="rounded-full bg-indigo-500/20 px-2.5 py-1 text-[11px] font-medium text-indigo-300">
                  ♪ {job.sound_label}
                </span>
              )}
              {job.was_snipped && (
                <span className="rounded-full bg-emerald-500/20 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                  ✂ 4-cut highlight
                </span>
              )}
            </div>
          </div>

          <div className="p-5">
            <video
              src={variantFileUrl(job.job_id, bestFile.name)}
              controls
              playsInline
              preload="metadata"
              className="mx-auto aspect-[9/16] max-h-[460px] w-full rounded-2xl bg-black object-contain"
            />

            <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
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
                    Save Best Video ({formatBytes(bestFile.size_bytes)})
                  </>
                )}
              </button>

              {job.zip_name && (
                <a
                  href={zipDownloadUrl(job.job_id)}
                  className="flex items-center justify-center gap-2 rounded-2xl border border-zinc-700 bg-zinc-800/80 px-4 py-3.5 text-xs font-semibold text-zinc-200 transition hover:bg-zinc-700"
                >
                  <Package className="h-4 w-4" />
                  All {job.files.length} (.zip)
                </a>
              )}
            </div>

            {job.files.length > 1 && (
              <div className="mt-4 border-t border-zinc-800 pt-3">
                <button
                  type="button"
                  onClick={() => setShowAllVariants((v) => !v)}
                  className="flex w-full items-center justify-between text-xs font-medium text-zinc-400 hover:text-zinc-200"
                >
                  <span>View all {job.files.length} ranked variants</span>
                  {showAllVariants ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </button>

                {showAllVariants && (
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {job.files.map((f, idx) => {
                      const url = variantFileUrl(job.job_id, f.name);
                      return (
                        <div
                          key={f.name}
                          className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950"
                        >
                          <video
                            src={url}
                            controls
                            playsInline
                            preload="metadata"
                            className="aspect-[9/16] max-h-52 w-full bg-black object-contain"
                          />
                          <div className="flex items-center justify-between p-2">
                            <div className="min-w-0">
                              <p className="text-[11px] font-semibold text-white">
                                #{idx + 1} • {f.change_score ?? 80}%
                              </p>
                              <p className="truncate text-[10px] text-zinc-500">
                                {formatBytes(f.size_bytes)}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={savingFile === f.name}
                              onClick={() => handleSaveVideo(url, f.name)}
                              className="rounded-lg bg-zinc-800 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-indigo-600 disabled:opacity-50"
                            >
                              {savingFile === f.name ? "..." : "Save"}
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
        </section>
      )}
    </main>
  );
}

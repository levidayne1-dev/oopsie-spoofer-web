"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Download,
  Film,
  Link2,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Upload,
  CheckCircle2,
  AlertCircle,
  Package,
} from "lucide-react";
import {
  CaptionPresetGroup,
  JobStatus,
  checkHealth,
  fetchPresets,
  generateCaption,
  getApiBase,
  pollJob,
  setApiBase,
  startProcessJob,
  variantFileUrl,
  zipDownloadUrl,
} from "@/lib/api";

const LOCAL_FALLBACK_PRESETS: Record<string, CaptionPresetGroup> = {
  beach: {
    label: "Beach / Paradise",
    captions: [
      "definition of paradise",
      "pov: you never went back home",
      "salt air fixes everything",
      "if peace was a place",
      "this is your sign to book the flight",
    ],
  },
  luxury: {
    label: "Luxury",
    captions: [
      "quiet luxury hits different",
      "built in silence",
      "the view you worked for",
      "soft life era unlocked",
    ],
  },
  travel: {
    label: "Travel",
    captions: [
      "pack light, disappear for a week",
      "add this to your bucket list",
      "out of office indefinitely",
    ],
  },
  night: {
    label: "Night Drive",
    captions: [
      "3am therapy session",
      "city lights & no destination",
      "nobody awake, just vibes",
    ],
  },
  aesthetic: {
    label: "Aesthetic",
    captions: [
      "breathe this in for a second",
      "core memory unlocked",
      "pure serenity",
    ],
  },
  mindset: {
    label: "Mindset",
    captions: [
      "disappear for 6 months and lock in",
      "stay private until it's permanent",
      "one year can change everything",
    ],
  },
};

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function HomePage() {
  // Backend status
  const [backendStatus, setBackendStatus] = useState<"checking" | "online" | "offline">("checking");
  const [geminiEnabled, setGeminiEnabled] = useState(false);
  const [presets, setPresets] = useState<Record<string, CaptionPresetGroup>>(LOCAL_FALLBACK_PRESETS);
  const [showEngineSettings, setShowEngineSettings] = useState(false);
  const [engineUrlInput, setEngineUrlInput] = useState("");

  // Source input
  const [sourceMode, setSourceMode] = useState<"link" | "upload">("link");
  const [videoUrl, setVideoUrl] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Text overlay studio
  const [textOverlay, setTextOverlay] = useState("definition of paradise");
  const [captionVibe, setCaptionVibe] = useState("beach");
  const [textPosition, setTextPosition] = useState<"top" | "center" | "bottom">("center");
  const [textStyle, setTextStyle] = useState<"classic" | "box" | "whitebox" | "minimal">("classic");
  const [autoVaryCaptions, setAutoVaryCaptions] = useState(false);
  const [generatingCaption, setGeneratingCaption] = useState(false);

  // Spoofer settings
  const [platform, setPlatform] = useState<"instagram" | "tiktok" | "threads" | "reddit" | "x">("instagram");
  const [strength, setStrength] = useState<"minimal" | "medium" | "hard" | "extreme">("medium");
  const [count, setCount] = useState(3);
  const [mirrorPct, setMirrorPct] = useState(50);
  const [speedShift, setSpeedShift] = useState(true);
  const [keepResolution, setKeepResolution] = useState(true);
  const [stripAudio, setStripAudio] = useState(false);
  const [trimSecs, setTrimSecs] = useState(0);
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Job state
  const [submitting, setSubmitting] = useState(false);
  const [job, setJob] = useState<JobStatus | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const pingBackend = async () => {
    setBackendStatus("checking");
    try {
      const h = await checkHealth();
      setBackendStatus(h.ok ? "online" : "offline");
      setGeminiEnabled(Boolean(h.gemini_enabled));
      const p = await fetchPresets().catch(() => null);
      if (p && Object.keys(p).length > 0) setPresets(p);
    } catch {
      setBackendStatus("offline");
    }
  };

  useEffect(() => {
    setEngineUrlInput(getApiBase());
    pingBackend();
  }, []);

  // Poll active job
  useEffect(() => {
    if (!job || job.status === "done" || job.status === "error") return;
    const timer = setInterval(async () => {
      try {
        const next = await pollJob(job.job_id);
        setJob(next);
      } catch {
        // Keep trying on transient network hiccups
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [job]);

  const handleGenerateCaption = async (vibeOverride?: string) => {
    const topic = vibeOverride || captionVibe || "beach";
    setGeneratingCaption(true);
    try {
      const res = await generateCaption(topic, textOverlay);
      setTextOverlay(res.caption);
    } catch {
      // Local fallback if backend is asleep/offline
      const group = presets[topic] || presets.beach;
      const pool = group.captions.filter((c) => c !== textOverlay);
      const pick = (pool.length ? pool : group.captions)[
        Math.floor(Math.random() * (pool.length || group.captions.length))
      ];
      setTextOverlay(pick);
    } finally {
      setGeneratingCaption(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (sourceMode === "link" && !videoUrl.trim()) {
      setSubmitError("Paste a TikTok or Instagram Reel link first.");
      return;
    }
    if (sourceMode === "upload" && !selectedFile) {
      setSubmitError("Choose a video file to upload first.");
      return;
    }

    const fd = new FormData();
    if (sourceMode === "link") {
      fd.append("url", videoUrl.trim());
    } else if (selectedFile) {
      fd.append("file", selectedFile);
    }
    fd.append("platform", platform);
    fd.append("strength", strength);
    fd.append("count", String(count));
    fd.append("speed_shift", String(speedShift));
    fd.append("mirror_pct", String(mirrorPct));
    fd.append("trim_secs", String(trimSecs));
    fd.append("keep_resolution", String(keepResolution));
    fd.append("strip_audio", String(stripAudio));
    fd.append("text_overlay", textOverlay);
    fd.append("text_position", textPosition);
    fd.append("text_style", textStyle);
    fd.append("auto_vary_captions", String(autoVaryCaptions));
    fd.append("caption_vibe", captionVibe);

    setSubmitting(true);
    try {
      const { job_id } = await startProcessJob(fd);
      setJob({
        job_id,
        status: "queued",
        stage: "Starting job...",
        total: count,
        completed: 0,
        files: [],
        zip_name: null,
        error: null,
      });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to start job");
    } finally {
      setSubmitting(false);
    }
  };

  const progressPct =
    job && job.total > 0
      ? job.status === "done"
        ? 100
        : Math.max(8, Math.round((job.completed / job.total) * 100))
      : 0;

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Header */}
      <header className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-400 ring-1 ring-indigo-500/30">
              <Film className="h-5 w-5" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              OOPSIE Studio
            </h1>
          </div>
          <p className="mt-1 text-sm text-zinc-400">
            Paste a TikTok or Instagram Reel link, add an aesthetic caption, and generate spoofed variants.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start">
          <button
            type="button"
            onClick={pingBackend}
            className="inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900/80 px-3.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700"
            title="Click to re-check backend connection"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                backendStatus === "online"
                  ? "bg-emerald-400"
                  : backendStatus === "checking"
                  ? "bg-amber-400 animate-pulse"
                  : "bg-rose-500"
              }`}
            />
            {backendStatus === "online"
              ? geminiEnabled
                ? "Engine Online • Gemini AI"
                : "Engine Online"
              : backendStatus === "checking"
              ? "Connecting..."
              : "Engine Offline"}
            <RefreshCw className="h-3 w-3 text-zinc-500" />
          </button>
          <button
            type="button"
            onClick={() => setShowEngineSettings((v) => !v)}
            className="rounded-full border border-zinc-800 bg-zinc-900/80 px-3 py-1.5 text-xs font-medium text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-200"
          >
            Engine URL
          </button>
        </div>
      </header>

      {showEngineSettings && (
        <div className="mb-6 flex flex-col gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4 sm:flex-row sm:items-center">
          <input
            type="url"
            value={engineUrlInput}
            onChange={(e) => setEngineUrlInput(e.target.value)}
            placeholder="https://xxxx.trycloudflare.com"
            className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-indigo-500"
          />
          <button
            type="button"
            onClick={() => {
              setApiBase(engineUrlInput);
              setShowEngineSettings(false);
              pingBackend();
            }}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            Save &amp; Connect
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left column: Controls */}
        <form onSubmit={handleSubmit} className="space-y-6 lg:col-span-8">
          {/* 1. Video Source */}
          <section className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-5 backdrop-blur">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-300">
                1. Video Source
              </h2>
              <div className="inline-flex rounded-lg bg-zinc-950 p-1 ring-1 ring-zinc-800">
                <button
                  type="button"
                  onClick={() => setSourceMode("link")}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition ${
                    sourceMode === "link"
                      ? "bg-indigo-600 text-white"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Link2 className="h-3.5 w-3.5" />
                  TikTok / IG Link
                </button>
                <button
                  type="button"
                  onClick={() => setSourceMode("upload")}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition ${
                    sourceMode === "upload"
                      ? "bg-indigo-600 text-white"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload File
                </button>
              </div>
            </div>

            {sourceMode === "link" ? (
              <div>
                <input
                  type="url"
                  value={videoUrl}
                  onChange={(e) => setVideoUrl(e.target.value)}
                  placeholder="https://www.tiktok.com/@user/video/... or https://www.instagram.com/reel/..."
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-sm text-white placeholder-zinc-500 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                />
                <p className="mt-2 text-xs text-zinc-500">
                  Pulls watermark-free video directly (SnapTik / InstaTik style). If a private or rate-limited IG link fails, switch to Upload File.
                </p>
              </div>
            ) : (
              <div
                onClick={() => fileInputRef.current?.click()}
                className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-zinc-700 bg-zinc-950/60 px-6 py-8 text-center transition hover:border-indigo-500/60 hover:bg-zinc-950"
              >
                <Upload className="mb-2 h-6 w-6 text-indigo-400" />
                <p className="text-sm font-medium text-zinc-200">
                  {selectedFile ? selectedFile.name : "Click to choose an MP4 / MOV video"}
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  {selectedFile ? formatBytes(selectedFile.size) : "Direct upload to the spoofer engine"}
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
          </section>

          {/* 2. Text Overlay / Caption Studio */}
          <section className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-5 backdrop-blur">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-300">
                2. On-Screen Caption
              </h2>
              <button
                type="button"
                onClick={() => handleGenerateCaption()}
                disabled={generatingCaption}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-300 ring-1 ring-indigo-500/30 transition hover:bg-indigo-500/25 disabled:opacity-50"
              >
                {generatingCaption ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                New Caption
              </button>
            </div>

            <textarea
              rows={2}
              value={textOverlay}
              onChange={(e) => setTextOverlay(e.target.value)}
              placeholder='Leave blank for no text, or type e.g. "definition of paradise"'
              className="w-full resize-none rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-2.5 text-sm text-white placeholder-zinc-500 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />

            {/* Vibe quick-chips */}
            <div className="mt-3 flex flex-wrap gap-1.5">
              {Object.entries(presets).map(([key, group]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setCaptionVibe(key);
                    handleGenerateCaption(key);
                  }}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    captionVibe === key
                      ? "bg-indigo-600 text-white"
                      : "bg-zinc-950 text-zinc-400 ring-1 ring-zinc-800 hover:text-zinc-200"
                  }`}
                >
                  {group.label}
                </button>
              ))}
              {textOverlay && (
                <button
                  type="button"
                  onClick={() => setTextOverlay("")}
                  className="rounded-full px-3 py-1 text-xs font-medium text-zinc-500 hover:text-zinc-300"
                >
                  Clear text
                </button>
              )}
            </div>

            {/* Position + Style */}
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs text-zinc-400">Position</label>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-zinc-950 p-1 ring-1 ring-zinc-800">
                  {(["top", "center", "bottom"] as const).map((pos) => (
                    <button
                      key={pos}
                      type="button"
                      onClick={() => setTextPosition(pos)}
                      className={`rounded-md py-1.5 text-xs font-medium capitalize transition ${
                        textPosition === pos
                          ? "bg-zinc-800 text-white"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {pos}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs text-zinc-400">Text Style</label>
                <div className="grid grid-cols-4 gap-1 rounded-lg bg-zinc-950 p-1 ring-1 ring-zinc-800">
                  {(
                    [
                      ["classic", "Outline"],
                      ["box", "Dark Pill"],
                      ["whitebox", "IG White"],
                      ["minimal", "Clean"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTextStyle(val)}
                      className={`rounded-md py-1.5 text-[11px] font-medium transition ${
                        textStyle === val
                          ? "bg-zinc-800 text-white"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={autoVaryCaptions}
                onChange={(e) => setAutoVaryCaptions(e.target.checked)}
                className="h-4 w-4 rounded border-zinc-700 bg-zinc-950 text-indigo-500 focus:ring-indigo-500"
              />
              Auto-generate a different caption for each variant (same vibe)
            </label>
          </section>

          {/* 3. Spoofer Settings */}
          <section className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-5 backdrop-blur">
            <h2 className="mb-4 text-sm font-semibold uppercase tracking-wider text-zinc-300">
              3. Spoofer Recipe
            </h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs text-zinc-400">Target Platform</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ["instagram", "Instagram"],
                      ["tiktok", "TikTok"],
                      ["threads", "Threads"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setPlatform(val)}
                      className={`rounded-lg py-2 text-xs font-medium ring-1 transition ${
                        platform === val
                          ? "bg-indigo-600 text-white ring-indigo-500"
                          : "bg-zinc-950 text-zinc-400 ring-zinc-800 hover:text-zinc-200"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs text-zinc-400">Strength</label>
                <div className="grid grid-cols-4 gap-1 rounded-lg bg-zinc-950 p-1 ring-1 ring-zinc-800">
                  {(["minimal", "medium", "hard", "extreme"] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setStrength(s)}
                      className={`rounded-md py-1.5 text-xs font-medium capitalize transition ${
                        strength === s
                          ? "bg-indigo-600 text-white"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex justify-between text-xs">
                  <span className="text-zinc-400">Variants to generate</span>
                  <span className="font-semibold text-white">{count}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={count}
                  onChange={(e) => setCount(Number(e.target.value))}
                  className="w-full accent-indigo-500"
                />
              </div>

              <div>
                <div className="mb-1.5 flex justify-between text-xs">
                  <span className="text-zinc-400">Mirror (hflip) chance</span>
                  <span className="font-semibold text-white">{mirrorPct}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={10}
                  value={mirrorPct}
                  onChange={(e) => setMirrorPct(Number(e.target.value))}
                  className="w-full accent-indigo-500"
                />
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-200">
                <input
                  type="checkbox"
                  checked={stripAudio}
                  onChange={(e) => setStripAudio(e.target.checked)}
                  className="h-4 w-4 rounded accent-indigo-500"
                />
                Strip original audio (ready for trending IG/TikTok sound)
              </label>

              <button
                type="button"
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                {showAdvanced ? "Hide" : "Show"} advanced options
              </button>
            </div>

            {showAdvanced && (
              <div className="mt-3 grid grid-cols-1 gap-3 rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5 sm:grid-cols-3">
                <label className="flex items-center gap-2 text-xs text-zinc-300">
                  <input
                    type="checkbox"
                    checked={speedShift}
                    onChange={(e) => setSpeedShift(e.target.checked)}
                    className="h-4 w-4 rounded accent-indigo-500"
                  />
                  Speed shift
                </label>
                <label className="flex items-center gap-2 text-xs text-zinc-300">
                  <input
                    type="checkbox"
                    checked={!keepResolution}
                    onChange={(e) => setKeepResolution(!e.target.checked)}
                    className="h-4 w-4 rounded accent-indigo-500"
                  />
                  Force 1080×1920
                </label>
                <div className="flex items-center gap-2 text-xs text-zinc-300">
                  <span>Extra trim (s):</span>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    step={0.1}
                    value={trimSecs}
                    onChange={(e) => setTrimSecs(Number(e.target.value))}
                    className="w-16 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-white"
                  />
                </div>
              </div>
            )}
          </section>

          {submitError && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {submitError}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || (job !== null && job.status !== "done" && job.status !== "error")}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-6 py-4 text-sm font-semibold text-white shadow-lg shadow-indigo-600/20 transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting || (job && job.status !== "done" && job.status !== "error") ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {job?.stage || "Starting..."}
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                Generate {count} Spoofed {count === 1 ? "Variant" : "Variants"}
              </>
            )}
          </button>
        </form>

        {/* Right column: Live 9:16 Caption Preview */}
        <aside className="lg:col-span-4">
          <div className="sticky top-6 rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-5 backdrop-blur">
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Live 9:16 Overlay Preview
            </h2>
            <div className="relative mx-auto aspect-[9/16] w-full max-w-[240px] overflow-hidden rounded-[26px] border-4 border-zinc-800 bg-gradient-to-b from-sky-900 via-teal-900 to-amber-950 shadow-2xl">
              {/* Decorative beach-sunset glow */}
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_28%,rgba(251,191,36,0.28),transparent_55%),radial-gradient(circle_at_50%_80%,rgba(14,165,233,0.25),transparent_50%)]" />

              {/* Overlay text */}
              {textOverlay.trim() && (
                <div
                  className={`absolute inset-x-4 flex justify-center text-center ${
                    textPosition === "top"
                      ? "top-[18%]"
                      : textPosition === "bottom"
                      ? "bottom-[22%]"
                      : "top-1/2 -translate-y-1/2"
                  }`}
                >
                  <span
                    className={`max-w-full break-words px-3 py-1.5 text-sm leading-snug ${
                      textStyle === "box"
                        ? "rounded-lg bg-black/60 font-bold text-white"
                        : textStyle === "whitebox"
                        ? "rounded-lg bg-white/95 font-bold text-black shadow"
                        : textStyle === "minimal"
                        ? "font-medium text-white/95 drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)]"
                        : "font-extrabold text-white [text-shadow:_0_2px_6px_rgb(0_0_0_/_90%),_1px_1px_0_#000,_-1px_-1px_0_#000,_1px_-1px_0_#000,_-1px_1px_0_#000]"
                    }`}
                  >
                    {textOverlay}
                  </span>
                </div>
              )}

              <div className="absolute bottom-3 inset-x-3 flex items-center justify-between text-[10px] text-white/60">
                <span>@{platform}</span>
                <span>{strength}</span>
              </div>
            </div>
            <p className="mt-3 text-center text-[11px] text-zinc-500">
              Text is burned cleanly into each spoofed export via ffmpeg.
            </p>
          </div>
        </aside>
      </div>

      {/* Results / Progress Panel */}
      {job && (
        <section className="mt-8 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              {job.status === "done" ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              ) : job.status === "error" ? (
                <AlertCircle className="h-5 w-5 text-rose-400" />
              ) : (
                <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
              )}
              <div>
                <h3 className="text-sm font-semibold text-white">{job.stage}</h3>
                <p className="text-xs text-zinc-400">
                  Job #{job.job_id} • {job.completed}/{job.total} ready
                </p>
              </div>
            </div>

            {job.status === "done" && job.zip_name && (
              <a
                href={zipDownloadUrl(job.job_id)}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500"
              >
                <Package className="h-4 w-4" />
                Download All (.zip)
              </a>
            )}
          </div>

          {job.status !== "error" && (
            <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-indigo-500 transition-all duration-500"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}

          {job.error && (
            <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
              {job.error}
            </div>
          )}

          {job.files.length > 0 && (
            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {job.files.map((f) => {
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
                      className="aspect-[9/16] max-h-80 w-full bg-black object-contain"
                    />
                    <div className="flex items-center justify-between gap-2 p-3">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-zinc-200">{f.name}</p>
                        <p className="truncate text-[11px] text-zinc-500">
                          {formatBytes(f.size_bytes)}
                          {f.caption ? ` • "${f.caption}"` : ""}
                        </p>
                      </div>
                      <a
                        href={url}
                        download={f.name}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-600"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Save
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </main>
  );
}

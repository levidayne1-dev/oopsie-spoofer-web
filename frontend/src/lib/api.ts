const DEFAULT_API_BASE = (
  process.env.NEXT_PUBLIC_API_URL || "https://spoofer.15-204-114-121.sslip.io"
).replace(/\/+$/, "");

const STORAGE_KEY = "oopsie_backend_url";

export function getApiBase(): string {
  if (typeof window !== "undefined") {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved && saved.trim()) {
      // Auto-upgrade stale temporary tunnel or old slow Render URLs to the 4-vCPU VPS
      if (saved.includes("trycloudflare.com") || saved.includes("onrender.com")) {
        window.localStorage.removeItem(STORAGE_KEY);
        return DEFAULT_API_BASE;
      }
      return saved.trim().replace(/\/+$/, "");
    }
  }
  return DEFAULT_API_BASE;
}

export function setApiBase(url: string): string {
  const clean = url.trim().replace(/\/+$/, "");
  if (typeof window !== "undefined") {
    if (clean) {
      window.localStorage.setItem(STORAGE_KEY, clean);
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  }
  return clean || DEFAULT_API_BASE;
}

export interface VariantFile {
  name: string;
  size_bytes: number;
  caption?: string;
  change_score?: number;
  mirrored?: boolean;
}

export interface JobStatus {
  job_id: string;
  status: "queued" | "downloading" | "analyzing" | "processing" | "done" | "error";
  stage: string;
  total: number;
  completed: number;
  files: VariantFile[];
  best_file?: VariantFile | null;
  auto_caption?: string;
  caption_source?: string;
  detected_vibe?: string;
  sound_label?: string;
  was_snipped?: boolean;
  zip_name: string | null;
  error: string | null;
  duration?: number;
}

export interface HealthResponse {
  ok: boolean;
  ffmpeg: boolean;
  gemini_enabled: boolean;
  version?: string;
}

export async function checkHealth(): Promise<HealthResponse> {
  const res = await fetch(`${getApiBase()}/health`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Backend returned ${res.status}`);
  return res.json();
}

export async function startProcessJob(formData: FormData): Promise<{ job_id: string }> {
  const res = await fetch(`${getApiBase()}/api/process`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
    throw new Error(err.detail || "Failed to start job");
  }
  return res.json();
}

export interface ProfileVideo {
  url: string;
  title: string;
  views: number;
}

export interface ProfileScanResponse {
  profile_url: string;
  scanned: number;
  top_n: number;
  videos: ProfileVideo[];
}

export async function scanProfileTop(
  profile: string,
  scanLimit = 100,
  topN = 10
): Promise<ProfileScanResponse> {
  const res = await fetch(`${getApiBase()}/api/profile/top`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profile, scan_limit: scanLimit, top_n: topN }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
    throw new Error(err.detail || "Could not scan TikTok page");
  }
  return res.json();
}

export async function pollJob(jobId: string): Promise<JobStatus> {
  const res = await fetch(`${getApiBase()}/api/jobs/${jobId}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Job not found or expired");
  return res.json();
}

export function variantFileUrl(jobId: string, filename: string): string {
  return `${getApiBase()}/api/jobs/${jobId}/files/${encodeURIComponent(filename)}`;
}

export function zipDownloadUrl(jobId: string): string {
  return `${getApiBase()}/api/jobs/${jobId}/zip`;
}

export async function createBatchZip(
  items: { job_id: string; filename: string }[]
): Promise<{ download_url: string; count: number; zip_name: string }> {
  const res = await fetch(`${getApiBase()}/api/batch/zip`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
    throw new Error(err.detail || "Could not create batch zip");
  }
  const data = await res.json();
  return {
    download_url: `${getApiBase()}${data.download_path}`,
    count: data.count,
    zip_name: data.zip_name,
  };
}

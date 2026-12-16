const DEFAULT_API_BASE = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:7860"
).replace(/\/+$/, "");

const STORAGE_KEY = "oopsie_backend_url";

export function getApiBase(): string {
  if (typeof window !== "undefined") {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved && saved.trim()) {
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
}

export interface JobStatus {
  job_id: string;
  status: "queued" | "downloading" | "processing" | "done" | "error";
  stage: string;
  total: number;
  completed: number;
  files: VariantFile[];
  zip_name: string | null;
  error: string | null;
  duration?: number;
}

export interface HealthResponse {
  ok: boolean;
  ffmpeg: boolean;
  gemini_enabled: boolean;
}

export interface CaptionPresetGroup {
  label: string;
  captions: string[];
}

export async function checkHealth(): Promise<HealthResponse> {
  const res = await fetch(`${getApiBase()}/health`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Backend returned ${res.status}`);
  return res.json();
}

export async function fetchPresets(): Promise<Record<string, CaptionPresetGroup>> {
  const res = await fetch(`${getApiBase()}/api/presets`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load presets");
  const data = await res.json();
  return data.presets || {};
}

export async function generateCaption(
  topic: string,
  exclude = ""
): Promise<{ caption: string; source: string }> {
  const res = await fetch(`${getApiBase()}/api/captions/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ topic, exclude }),
  });
  if (!res.ok) throw new Error("Failed to generate caption");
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

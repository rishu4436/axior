export interface ApiMeta {
  source: string;
  fetchedAt: number;
  cacheStatus?: string;
  plan?: string;
  freshnessPolicy?: string;
  notes?: string[];
}
export interface ApiOk<T> { ok: true; data: T; meta: ApiMeta }
export interface ApiErr { ok: false; error: { code: string; message: string; source?: string } }

export class ApiError extends Error {
  constructor(message: string, readonly code: string, readonly status: number) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<ApiOk<T>> {
  const r = await fetch(path, init);
  const j = (await r.json().catch(() => ({ ok: false, error: { code: "BAD_JSON", message: `HTTP ${r.status}` } }))) as ApiOk<T> | ApiErr;
  if (!j.ok) throw new ApiError(j.error.message, j.error.code, r.status);
  return j;
}

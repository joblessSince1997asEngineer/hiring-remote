import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { ApiError, serviceUnavailable } from './errors'
import { SIGNED_URL_TTL_SECONDS } from './constants'

/**
 * Supabase Storage access for the mobile API. Uses the same buckets, paths and
 * URL formats as the website so files uploaded from the app and from the
 * website are interchangeable:
 *   candidate_cvs     private  CVs, `${Date.now()}_${fileName}`; the DB stores a signed URL
 *   screening-videos  private  `${applicationId}/${questionId}.${ext}`; the DB stores the path
 *   public-images     public   CMS images, `${Date.now()}-${name}.${ext}`
 */

export const CV_BUCKET = 'candidate_cvs'
export const SCREENING_BUCKET = 'screening-videos'
export const IMAGE_BUCKET = 'public-images'

let cached: SupabaseClient | null = null

function supabase(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw serviceUnavailable('File storage is not configured on the server.')
  if (!cached) cached = createClient(url, key, { auth: { persistSession: false } })
  return cached
}

function storageError(action: string, error: unknown): ApiError {
  console.error(`[mobile-api] storage ${action} failed:`, error)
  return new ApiError(502, 'SERVICE_UNAVAILABLE', `File storage error while trying to ${action}. Please try again.`)
}

/** Keeps letters, digits, dot, dash and underscore so names never need URL encoding. */
export function safeFileName(name: string, fallback = 'file'): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80)
  return cleaned || fallback
}

// ── CVs ─────────────────────────────────────────────────────────────────────

export async function uploadCv(file: File): Promise<{ path: string; signedUrl: string }> {
  const base = safeFileName(file.name || 'cv.pdf', 'cv.pdf')
  const path = `${Date.now()}_${base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`}`
  const body = Buffer.from(await file.arrayBuffer())

  const { data, error } = await supabase()
    .storage.from(CV_BUCKET)
    .upload(path, body, { contentType: 'application/pdf', upsert: false })
  if (error || !data) throw storageError('upload the CV', error)

  return { path: data.path, signedUrl: await signCvPath(data.path) }
}

export async function signCvPath(path: string): Promise<string> {
  const { data, error } = await supabase()
    .storage.from(CV_BUCKET)
    .createSignedUrl(path, SIGNED_URL_TTL_SECONDS)
  if (error || !data?.signedUrl) throw storageError('open the CV', error)
  return data.signedUrl
}

/**
 * The database stores CVs the way the website does: as a (possibly expired)
 * signed URL ending in the file name. Returns the storage path, or null when
 * the value is not a link to the CV bucket.
 */
export function cvPathFromStoredUrl(stored: string | null | undefined): string | null {
  if (!stored) return null
  try {
    const u = new URL(stored)
    const marker = `/${CV_BUCKET}/`
    const idx = u.pathname.indexOf(marker)
    if (idx === -1) return null
    const path = decodeURIComponent(u.pathname.slice(idx + marker.length))
    return path || null
  } catch {
    // A bare path such as "1712345_cv.pdf"
    return /^[^/\s]+\.[A-Za-z0-9]{2,5}$/.test(stored) ? stored : null
  }
}

/** File name shown to users, e.g. "Jane-Doe-CV.pdf" for "1712345678_Jane-Doe-CV.pdf". */
export function cvDisplayName(stored: string | null | undefined): string | null {
  const path = cvPathFromStoredUrl(stored)
  if (!path) return null
  return path.replace(/^\d{10,}_/, '')
}

/**
 * A fresh link (valid for 1 hour) to a stored CV. Links that do not point at
 * the CV bucket are returned unchanged.
 */
export async function freshCvUrl(stored: string | null | undefined): Promise<{ url: string; expiresIn: number | null } | null> {
  if (!stored) return null
  const path = cvPathFromStoredUrl(stored)
  if (!path) return { url: stored, expiresIn: null }
  return { url: await signCvPath(path), expiresIn: SIGNED_URL_TTL_SECONDS }
}

// ── Screening videos ────────────────────────────────────────────────────────

export async function createScreeningUploadUrl(path: string): Promise<{ uploadUrl: string; token: string; path: string }> {
  const { data, error } = await supabase()
    .storage.from(SCREENING_BUCKET)
    .createSignedUploadUrl(path, { upsert: true })
  if (error || !data) throw storageError('prepare the video upload', error)
  return { uploadUrl: data.signedUrl, token: data.token, path: data.path ?? path }
}

/** Names of the files stored under `${applicationId}/`. */
export async function listScreeningFiles(applicationId: string): Promise<Set<string>> {
  const { data, error } = await supabase()
    .storage.from(SCREENING_BUCKET)
    .list(applicationId, { limit: 100 })
  if (error) throw storageError('check the uploaded videos', error)
  return new Set((data ?? []).map(f => `${applicationId}/${f.name}`))
}

export async function signScreeningVideo(path: string): Promise<string | null> {
  const { data, error } = await supabase()
    .storage.from(SCREENING_BUCKET)
    .createSignedUrl(path, SIGNED_URL_TTL_SECONDS)
  if (error || !data?.signedUrl) {
    console.error('[mobile-api] could not sign screening video', path, error)
    return null
  }
  return data.signedUrl
}

/** ScreeningResponse.videoUrl holds the storage path; older rows may hold a full URL. */
export function screeningPathFromStored(stored: string | null | undefined): string | null {
  if (!stored) return null
  if (/^https?:\/\//i.test(stored)) {
    try {
      const u = new URL(stored)
      const marker = `/${SCREENING_BUCKET}/`
      const idx = u.pathname.indexOf(marker)
      return idx === -1 ? null : decodeURIComponent(u.pathname.slice(idx + marker.length)) || null
    } catch {
      return null
    }
  }
  return stored.replace(/^\/+/, '') || null
}

/** Deletes files (used by account deletion). Missing files are not an error. */
export async function removeStorageFiles(bucket: string, paths: string[]): Promise<void> {
  const unique = [...new Set(paths.filter(Boolean))]
  for (let i = 0; i < unique.length; i += 100) {
    const { error } = await supabase().storage.from(bucket).remove(unique.slice(i, i + 100))
    if (error) throw storageError('delete stored files', error)
  }
}

// ── Public images (CMS) ─────────────────────────────────────────────────────

export async function uploadPublicImage(file: File): Promise<string> {
  const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png'
  const baseName = file.name
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-z0-9-]/gi, '-')
    .toLowerCase()
    .slice(0, 40)
  const filename = `${Date.now()}-${baseName || 'image'}.${ext}`
  const body = Buffer.from(await file.arrayBuffer())

  const client = supabase()
  const { error } = await client.storage
    .from(IMAGE_BUCKET)
    .upload(filename, body, { contentType: file.type, upsert: false })
  if (error) throw storageError('upload the image', error)

  return client.storage.from(IMAGE_BUCKET).getPublicUrl(filename).data.publicUrl
}

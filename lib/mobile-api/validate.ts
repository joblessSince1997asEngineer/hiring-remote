import { validationError } from './errors'

type Common = { required?: boolean; label?: string }

/**
 * Collects field errors for a JSON body and throws one 422 VALIDATION_ERROR
 * listing all of them: { details: { fields: { email: "Email is required." } } }.
 *
 * Return values:
 *   undefined -> the field was not sent (leave it unchanged on updates)
 *   null      -> the field was sent as null or "" (clear it), only for optional fields
 *   value     -> a valid, normalised value
 */
export class Fields {
  private errors: Record<string, string> = {}

  constructor(private body: Record<string, unknown>) {}

  private label(key: string, opts: Common) {
    return opts.label ?? key
  }

  has(key: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.body, key) && this.body[key] !== undefined
  }

  fail(key: string, message: string) {
    if (!this.errors[key]) this.errors[key] = message
  }

  get hasErrors() {
    return Object.keys(this.errors).length > 0
  }

  /** Throws when any field failed. */
  assert() {
    if (this.hasErrors) throw validationError(this.errors)
  }

  private missing(key: string, opts: Common): undefined | null {
    const raw = this.body[key]
    if (opts.required) {
      this.fail(key, `${this.label(key, opts)} is required.`)
      return undefined
    }
    return raw === undefined ? undefined : null
  }

  string(key: string, opts: Common & { max?: number; min?: number; multiline?: boolean } = {}): string | null | undefined {
    const raw = this.body[key]
    if (raw === undefined || raw === null) return this.missing(key, opts)
    if (typeof raw !== 'string' && typeof raw !== 'number') {
      this.fail(key, `${this.label(key, opts)} must be text.`)
      return undefined
    }
    const value = String(raw).trim()
    if (value === '') return this.missing(key, opts)
    if (opts.min !== undefined && value.length < opts.min) {
      this.fail(key, `${this.label(key, opts)} must be at least ${opts.min} characters.`)
      return undefined
    }
    if (opts.max !== undefined && value.length > opts.max) {
      this.fail(key, `${this.label(key, opts)} must be at most ${opts.max} characters.`)
      return undefined
    }
    if (!opts.multiline && /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) {
      this.fail(key, `${this.label(key, opts)} contains invalid characters.`)
      return undefined
    }
    return value
  }

  email(key: string, opts: Common = {}): string | null | undefined {
    const value = this.string(key, { ...opts, max: 254 })
    if (value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      this.fail(key, `${this.label(key, opts)} must be a valid email address.`)
      return undefined
    }
    return value
  }

  /** http(s) URL; "linkedin.com/in/x" becomes "https://linkedin.com/in/x". allowPath also accepts "/images/a.png". */
  url(key: string, opts: Common & { max?: number; allowPath?: boolean } = {}): string | null | undefined {
    const value = this.string(key, { ...opts, max: opts.max ?? 500 })
    if (!value) return value
    if (opts.allowPath && /^\/[^/\s][^\s]*$/.test(value)) return value
    // Accept "linkedin.com/in/x" style input by assuming https.
    const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`
    try {
      const u = new URL(candidate)
      if (!['http:', 'https:'].includes(u.protocol) || !u.hostname.includes('.')) throw new Error('bad')
      return candidate
    } catch {
      this.fail(key, `${this.label(key, opts)} must be a valid web address.`)
      return undefined
    }
  }

  int(key: string, opts: Common & { min?: number; max?: number } = {}): number | null | undefined {
    const raw = this.body[key]
    if (raw === undefined || raw === null || raw === '') return this.missing(key, opts)
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : NaN
    if (!Number.isFinite(n) || !Number.isInteger(n)) {
      this.fail(key, `${this.label(key, opts)} must be a whole number.`)
      return undefined
    }
    if (opts.min !== undefined && n < opts.min) {
      this.fail(key, `${this.label(key, opts)} must be at least ${opts.min}.`)
      return undefined
    }
    if (opts.max !== undefined && n > opts.max) {
      this.fail(key, `${this.label(key, opts)} must be at most ${opts.max}.`)
      return undefined
    }
    return n
  }

  boolean(key: string, opts: Common = {}): boolean | null | undefined {
    const raw = this.body[key]
    if (raw === undefined || raw === null) return this.missing(key, opts)
    if (typeof raw === 'boolean') return raw
    if (raw === 'true' || raw === 'Yes') return true
    if (raw === 'false' || raw === 'No') return false
    this.fail(key, `${this.label(key, opts)} must be true or false.`)
    return undefined
  }

  oneOf<T extends string>(key: string, allowed: readonly T[], opts: Common = {}): T | null | undefined {
    const value = this.string(key, opts)
    if (value === null || value === undefined) return value
    if (!(allowed as readonly string[]).includes(value)) {
      this.fail(key, `${this.label(key, opts)} must be one of: ${allowed.join(', ')}.`)
      return undefined
    }
    return value as T
  }

  /** Accepts an array of strings or a comma-separated string. */
  stringList(key: string, opts: Common & { maxItems?: number; maxItemLength?: number } = {}): string[] | null | undefined {
    const raw = this.body[key]
    if (raw === undefined || raw === null || raw === '') return this.missing(key, opts)
    const items = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : null
    if (!items || items.some(i => typeof i !== 'string')) {
      this.fail(key, `${this.label(key, opts)} must be a list of text values.`)
      return undefined
    }
    const cleaned = [...new Set((items as string[]).map(s => s.trim()).filter(Boolean))]
    const maxItems = opts.maxItems ?? 50
    const maxLen = opts.maxItemLength ?? 100
    if (cleaned.length > maxItems) {
      this.fail(key, `${this.label(key, opts)} can have at most ${maxItems} items.`)
      return undefined
    }
    if (cleaned.some(s => s.length > maxLen)) {
      this.fail(key, `Each ${this.label(key, opts)} item must be at most ${maxLen} characters.`)
      return undefined
    }
    if (opts.required && cleaned.length === 0) {
      this.fail(key, `${this.label(key, opts)} is required.`)
      return undefined
    }
    return cleaned
  }

  /** ISO 8601 date or date-time. */
  date(key: string, opts: Common & { future?: boolean } = {}): Date | null | undefined {
    const value = this.string(key, opts)
    if (value === null || value === undefined) return value
    const d = new Date(value)
    if (Number.isNaN(d.getTime())) {
      this.fail(key, `${this.label(key, opts)} must be an ISO 8601 date, e.g. 2026-12-31T15:00:00Z.`)
      return undefined
    }
    if (opts.future && d.getTime() < Date.now() - 60_000) {
      this.fail(key, `${this.label(key, opts)} must be in the future.`)
      return undefined
    }
    return d
  }

  /** A required id string (cuid). */
  id(key: string, opts: Common = {}): string | undefined {
    const value = this.string(key, { ...opts, required: opts.required ?? true, max: 64 })
    if (value && !/^[A-Za-z0-9_-]+$/.test(value)) {
      this.fail(key, `${this.label(key, opts)} is not a valid id.`)
      return undefined
    }
    return value ?? undefined
  }
}

/** Shorthand for validating a path segment id; invalid ids behave like "not found". */
export function isValidId(id: string | undefined): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 64 && /^[A-Za-z0-9_-]+$/.test(id)
}

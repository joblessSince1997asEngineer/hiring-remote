'use client'

import { useState } from 'react'
import { Download, Loader2, Trash2 } from 'lucide-react'

export default function AccountPrivacyControls() {
  const [exporting, setExporting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')

  const exportData = async () => {
    setExporting(true)
    setError('')
    try {
      const response = await fetch('/api/account/data')
      if (!response.ok) {
        const data = await response.json()
        throw new Error(data.error || 'Failed to export your data')
      }

      const blobUrl = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = blobUrl
      link.download = 'user-data-export.json'
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export your data')
    } finally {
      setExporting(false)
    }
  }

  const deleteAccount = async () => {
    if (!window.confirm(
      'Delete your account and personal data? Necessary invoice and business records will be retained in anonymized form. This cannot be undone.'
    )) return

    const currentPassword = window.prompt('Enter your current password to confirm account deletion')
    if (!currentPassword) return

    setDeleting(true)
    setError('')
    try {
      const response = await fetch('/api/account/data', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Failed to delete your account')
      window.location.assign('/')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete your account')
      setDeleting(false)
    }
  }

  return (
    <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 md:p-8">
      <h2 className="text-lg font-bold text-slate-900">Privacy and account</h2>
      <p className="mt-2 text-sm text-slate-500">
        Download a copy of your account data or permanently remove your personal information.
      </p>

      {error && (
        <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="mt-5 flex flex-col gap-3 sm:flex-row">
        <button
          type="button"
          onClick={exportData}
          disabled={exporting || deleting}
          className="inline-flex items-center justify-center gap-2 rounded-full border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          {exporting ? 'Preparing export…' : 'Export my data'}
        </button>
        <button
          type="button"
          onClick={deleteAccount}
          disabled={exporting || deleting}
          className="inline-flex items-center justify-center gap-2 rounded-full bg-red-50 px-5 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:opacity-60"
        >
          {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
          {deleting ? 'Deleting account…' : 'Delete my account'}
        </button>
      </div>
    </section>
  )
}

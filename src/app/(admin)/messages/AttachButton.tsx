'use client'

import { useRef, useState, useTransition } from 'react'

const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,application/pdf,.doc,.docx'

export default function AttachButton({ sendFile, className, children }: {
  sendFile: (fd: FormData) => Promise<{ error: string } | undefined>
  className?: string
  children: React.ReactNode
}) {
  const input = useRef<HTMLInputElement>(null)
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(null)
    const fd = new FormData()
    fd.append('file', file)
    startTransition(async () => {
      try {
        const res = await sendFile(fd)
        if (res?.error) setError(res.error)
      } catch {
        setError('Could not send the file. It may be too large.')
      }
    })
  }

  return (
    <div style={{ position: 'relative', flex: 'none' }}>
      <input ref={input} type="file" accept={ACCEPT} hidden onChange={onPick} />
      <button
        type="button"
        className={className}
        disabled={pending}
        onClick={() => input.current?.click()}
        title={pending ? 'Sending…' : 'Send a photo or document'}
        aria-label="Send a photo or document"
        style={pending ? { opacity: 0.5, cursor: 'default' } : undefined}
      >
        {children}
      </button>
      {error && (
        <div role="alert" style={{ position: 'absolute', bottom: 52, left: 0, width: 260, fontSize: 12.5, fontWeight: 600, color: '#b91c1c', background: '#fdecec', borderRadius: 10, padding: '8px 11px' }}>
          {error}
        </div>
      )}
    </div>
  )
}

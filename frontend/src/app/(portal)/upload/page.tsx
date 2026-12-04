'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as tus from 'tus-js-client';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  FileUp,
  MailPlus,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { Button, Card, WaveDivider } from '@/components/brand';
import { PageHeader } from '@/components/layout/PageHeader';
import { ApiError, apiRequest, ensureCsrfToken, getApiBaseUrl } from '@/lib/api';
import { formatBytes, formatDateTime, formatDurationSeconds } from '@/lib/format';

interface QuotaInfo {
  usedBytes: number;
  committedBytes: number;
  quotaBytes: number;
  freeBytes: number;
  usedPercent: number;
  status: 'OK' | 'WARNING_80' | 'CRITICAL_95' | 'FULL';
  maxFileSizeBytes: number;
}

type ExpiryPreset = '1h' | '24h' | '7d' | '30d' | 'custom';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ALLOWED_ARCHIVE_REGEX = /\.(zip|rar)$/i;
const DEFAULT_MAX_FILE_SIZE = Number(
  process.env.NEXT_PUBLIC_MAX_FILE_SIZE_BYTES || 1610612736,
);
const DEFAULT_CHUNK_SIZE = Number(
  process.env.NEXT_PUBLIC_TUS_CHUNK_SIZE_BYTES || 8388608,
);

function computePresetDate(preset: Exclude<ExpiryPreset, 'custom'>): Date {
  const now = Date.now();
  const map: Record<Exclude<ExpiryPreset, 'custom'>, number> = {
    '1h': 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000,
  };
  return new Date(now + map[preset]);
}

function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export default function UploadPage() {
  const [quota, setQuota] = useState<QuotaInfo | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [recipientInput, setRecipientInput] = useState('');
  const [recipients, setRecipients] = useState<string[]>([]);
  const [recipientError, setRecipientError] = useState<string | null>(null);

  const [expiryPreset, setExpiryPreset] = useState<ExpiryPreset>('7d');
  const [customExpiry, setCustomExpiry] = useState<string>(() =>
    toLocalDateTimeInputValue(computePresetDate('7d')),
  );
  const [note, setNote] = useState('');
  const [notifyRecipients, setNotifyRecipients] = useState(true);

  // Upload progress state
  const [phase, setPhase] = useState<'IDLE' | 'UPLOADING' | 'PAUSED' | 'FINALIZING' | 'DONE'>(
    'IDLE',
  );
  const [bytesUploaded, setBytesUploaded] = useState(0);
  const [bytesTotal, setBytesTotal] = useState(0);
  const [speedBps, setSpeedBps] = useState(0);
  const [etaSeconds, setEtaSeconds] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [completedInfo, setCompletedInfo] = useState<{
    fileName: string;
    sizeBytes: number;
    recipientCount: number;
    expiresAt: string;
    notifyRecipients?: boolean;
    dispatchedLinks?: Array<{ email: string; linkUrl: string; manualOtp: string | null }>;
    mailWarnings?: string[];
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const tusUploadRef = useRef<tus.Upload | null>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const speedTrackerRef = useRef<{ time: number; bytes: number }>({ time: 0, bytes: 0 });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const maxFileBytes = quota?.maxFileSizeBytes || DEFAULT_MAX_FILE_SIZE;
  const isQuotaFull = quota?.status === 'FULL';

  const loadQuota = useCallback(async () => {
    try {
      const data = await apiRequest<QuotaInfo>('/api/uploads/quota');
      setQuota(data);
    } catch {
      // Non-fatal; server still enforces quota on /init
    }
  }, []);

  useEffect(() => {
    void loadQuota();
  }, [loadQuota]);

  const handleFilePick = (file: File | null) => {
    setError(null);
    if (!file) return;
    const trimmedName = file.name.trim();
    if (
      trimmedName.length <= 4 ||
      trimmedName.startsWith('.') ||
      !ALLOWED_ARCHIVE_REGEX.test(trimmedName)
    ) {
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setError(
        `Only .zip and .rar archive files are allowed. "${file.name}" is not permitted (PNG, PDF, Word, and other file types are blocked).`,
      );
      return;
    }
    if (file.size <= 0) {
      setError('Cannot upload an empty (0 byte) file.');
      return;
    }
    if (file.size > maxFileBytes) {
      setError(
        `File "${file.name}" (${formatBytes(file.size)}) exceeds the maximum limit of ${formatBytes(
          maxFileBytes,
        )}.`,
      );
      return;
    }
    if (quota && file.size > quota.freeBytes) {
      setError(
        `Insufficient server storage. File needs ${formatBytes(
          file.size,
        )}, but only ${formatBytes(quota.freeBytes)} is currently free.`,
      );
      return;
    }
    setSelectedFile(file);
  };

  const addRecipientsFromRaw = (raw: string) => {
    setRecipientError(null);
    const parts = raw
      .split(/[,;\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    if (parts.length === 0) return;

    const invalid: string[] = [];
    const next = [...recipients];

    for (const email of parts) {
      if (!EMAIL_REGEX.test(email)) {
        invalid.push(email);
      } else if (!next.includes(email)) {
        next.push(email);
      }
    }

    if (next.length > 50) {
      setRecipientError('Maximum 50 recipients allowed per transfer.');
      return;
    }

    setRecipients(next);
    if (invalid.length > 0) {
      setRecipientError(`Invalid email format: ${invalid.join(', ')}`);
      setRecipientInput(invalid.join(', '));
    } else {
      setRecipientInput('');
    }
  };

  const removeRecipient = (email: string) => {
    setRecipients((prev) => prev.filter((r) => r !== email));
  };

  const resolveExpiryIso = (): string | null => {
    if (expiryPreset !== 'custom') {
      return computePresetDate(expiryPreset).toISOString();
    }
    const parsed = new Date(customExpiry);
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now() + 5 * 60 * 1000) {
      return null;
    }
    return parsed.toISOString();
  };

  const handleStartUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (recipientInput.trim()) {
      addRecipientsFromRaw(recipientInput);
    }

    if (!selectedFile) {
      setError('Please select a .zip or .rar archive file to upload.');
      return;
    }
    if (
      selectedFile.name.trim().length <= 4 ||
      selectedFile.name.trim().startsWith('.') ||
      !ALLOWED_ARCHIVE_REGEX.test(selectedFile.name.trim())
    ) {
      setError('Only .zip and .rar archive files are allowed.');
      return;
    }

    const finalRecipients = recipientInput.trim()
      ? Array.from(
          new Set([
            ...recipients,
            ...recipientInput
              .split(/[,;\s]+/)
              .map((s) => s.trim().toLowerCase())
              .filter((s) => EMAIL_REGEX.test(s)),
          ]),
        )
      : recipients;

    if (finalRecipients.length === 0) {
      setError('Please add at least one valid recipient email address.');
      return;
    }

    const expiresAtIso = resolveExpiryIso();
    if (!expiresAtIso) {
      setError('Expiry date/time must be at least 5 minutes in the future.');
      return;
    }

    try {
      setPhase('UPLOADING');
      setBytesUploaded(0);
      setBytesTotal(selectedFile.size);
      setSpeedBps(0);
      setEtaSeconds(null);

      const lowerName = selectedFile.name.toLowerCase();
      const resolvedMime = lowerName.endsWith('.zip')
        ? 'application/zip'
        : lowerName.endsWith('.rar')
          ? 'application/vnd.rar'
          : selectedFile.type || 'application/octet-stream';

      // Step 1: Initialize upload session & reserve quota (supports both Supabase Signed URL on Vercel and tus on self-hosted Express)
      const init = await apiRequest<{
        mode?: 'supabase_signed';
        storageKey?: string;
        signedUploadUrl?: string;
        mimeType?: string;
        sessionId?: string;
        sanitizedName: string;
        tusEndpoint?: string;
        chunkSizeBytes?: number;
      }>('/api/uploads/init', {
        method: 'POST',
        body: JSON.stringify({
          fileName: selectedFile.name,
          sizeBytes: selectedFile.size,
          mimeType: resolvedMime,
          recipientEmails: finalRecipients,
          expiresAt: expiresAtIso,
          note: note.trim() || undefined,
          notifyRecipients,
        }),
      });

      speedTrackerRef.current = { time: Date.now(), bytes: 0 };

      // Branch A: Direct Signed URL Upload to Supabase Storage (Vercel deployment)
      if (init.mode === 'supabase_signed' && init.signedUploadUrl && init.storageKey) {
        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhrRef.current = xhr;
          xhr.open('PUT', init.signedUploadUrl!, true);
          xhr.setRequestHeader('Content-Type', init.mimeType || resolvedMime);
          xhr.setRequestHeader('x-upsert', 'true');

          xhr.upload.onprogress = (ev) => {
            if (!ev.lengthComputable) return;
            setBytesUploaded(ev.loaded);
            setBytesTotal(ev.total);
            const now = Date.now();
            const elapsedSec = (now - speedTrackerRef.current.time) / 1000;
            if (elapsedSec >= 0.3) {
              const delta = ev.loaded - speedTrackerRef.current.bytes;
              const spd = Math.max(0, delta / elapsedSec);
              setSpeedBps(spd);
              if (spd > 0) setEtaSeconds((ev.total - ev.loaded) / spd);
              speedTrackerRef.current = { time: now, bytes: ev.loaded };
            }
          };

          xhr.onload = () => {
            xhrRef.current = null;
            if (xhr.status >= 200 && xhr.status < 300) resolve();
            else reject(new Error(`Storage upload failed (HTTP ${xhr.status})`));
          };
          xhr.onerror = () => {
            xhrRef.current = null;
            reject(new Error('Network error during file upload'));
          };
          xhr.onabort = () => {
            xhrRef.current = null;
            reject(new Error('Upload cancelled'));
          };
          xhr.send(selectedFile);
        });

        setPhase('FINALIZING');
        const completed = await apiRequest<{
          fileName: string;
          sizeBytes: number;
          recipientCount: number;
          expiresAt: string;
          notifyRecipients: boolean;
          dispatchedLinks: Array<{ email: string; linkUrl: string; manualOtp: string | null }>;
          mailWarnings?: string[];
        }>('/api/uploads/complete', {
          method: 'POST',
          body: JSON.stringify({
            storageKey: init.storageKey,
            fileName: selectedFile.name,
            sizeBytes: selectedFile.size,
            mimeType: init.mimeType || resolvedMime,
            recipientEmails: finalRecipients,
            expiresAt: expiresAtIso,
            note: note.trim() || undefined,
            notifyRecipients,
          }),
        });

        setBytesUploaded(selectedFile.size);
        setEtaSeconds(0);
        setCompletedInfo(completed);
        setPhase('DONE');
        void loadQuota();
        return;
      }

      // Branch B: Self-hosted Express tus 1.0 resumable chunked upload
      sessionIdRef.current = init.sessionId || null;
      const csrfToken = await ensureCsrfToken();
      const endpoint = `${getApiBaseUrl()}${init.tusEndpoint || '/api/uploads/tus'}`;

      const upload = new tus.Upload(selectedFile, {
        endpoint,
        retryDelays: [0, 1500, 3000, 6000, 12000],
        chunkSize: init.chunkSizeBytes || DEFAULT_CHUNK_SIZE,
        headers: {
          'X-CSRF-Token': csrfToken,
        },
        metadata: {
          sessionId: init.sessionId || '',
          filename: selectedFile.name,
          filetype: resolvedMime,
        },
        onBeforeRequest(req) {
          const xhr = req.getUnderlyingObject() as XMLHttpRequest | undefined;
          if (xhr) {
            xhr.withCredentials = true;
          }
        },
        onProgress(uploaded, total) {
          setBytesUploaded(uploaded);
          setBytesTotal(total);

          const now = Date.now();
          const elapsedSec = (now - speedTrackerRef.current.time) / 1000;
          if (elapsedSec >= 0.4) {
            const deltaBytes = uploaded - speedTrackerRef.current.bytes;
            const currentSpeed = Math.max(0, deltaBytes / elapsedSec);
            setSpeedBps(currentSpeed);
            if (currentSpeed > 0) {
              setEtaSeconds((total - uploaded) / currentSpeed);
            }
            speedTrackerRef.current = { time: now, bytes: uploaded };
          }
        },
        onError(err) {
          setError(
            `Upload interrupted: ${err.message || 'Network error'}. You can retry or resume.`,
          );
          setPhase('PAUSED');
        },
        onSuccess() {
          setPhase('FINALIZING');
          setBytesUploaded(selectedFile.size);
          setEtaSeconds(0);
          setCompletedInfo({
            fileName: init.sanitizedName,
            sizeBytes: selectedFile.size,
            recipientCount: finalRecipients.length,
            expiresAt: expiresAtIso,
          });
          setPhase('DONE');
          void loadQuota();
        },
      });

      tusUploadRef.current = upload;
      upload.start();
    } catch (err) {
      setPhase('IDLE');
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Failed to start file upload. Please try again.');
      }
    }
  };

  const handlePause = () => {
    if (tusUploadRef.current) {
      void tusUploadRef.current.abort(false);
      setPhase('PAUSED');
      setSpeedBps(0);
    }
  };

  const handleResume = () => {
    if (tusUploadRef.current) {
      setError(null);
      setPhase('UPLOADING');
      speedTrackerRef.current = { time: Date.now(), bytes: bytesUploaded };
      tusUploadRef.current.start();
    }
  };

  const handleCancel = async () => {
    if (xhrRef.current) {
      xhrRef.current.abort();
      xhrRef.current = null;
    }
    if (tusUploadRef.current) {
      await tusUploadRef.current.abort(true).catch(() => undefined);
      tusUploadRef.current = null;
    }
    if (sessionIdRef.current) {
      await apiRequest(`/api/uploads/sessions/${sessionIdRef.current}`, {
        method: 'DELETE',
      }).catch(() => undefined);
      sessionIdRef.current = null;
    }
    setPhase('IDLE');
    setBytesUploaded(0);
    setSpeedBps(0);
    setEtaSeconds(null);
    void loadQuota();
  };

  const handleReset = () => {
    setSelectedFile(null);
    setRecipients([]);
    setRecipientInput('');
    setNote('');
    setCompletedInfo(null);
    setError(null);
    setPhase('IDLE');
    setBytesUploaded(0);
    setBytesTotal(0);
    setSpeedBps(0);
    setEtaSeconds(null);
    sessionIdRef.current = null;
    tusUploadRef.current = null;
  };

  const progressPct =
    bytesTotal > 0 ? Math.min(100, Math.round((bytesUploaded / bytesTotal) * 100)) : 0;

  return (
    <div>
      <PageHeader
        title="Send Secure Files"
        subtitle={`Chunked resumable transfer up to ${formatBytes(
          maxFileBytes,
        )} with separate download link & 6-digit OTP email delivery.`}
      />

      {/* Live Storage Quota Banner */}
      {quota && (
        <Card
          className={`mb-6 p-4 ${
            quota.status === 'FULL'
              ? 'border-red-300 bg-red-50'
              : quota.status === 'CRITICAL_95'
                ? 'border-amber-300 bg-amber-50'
                : quota.status === 'WARNING_80'
                  ? 'border-heosl-soft bg-heosl-tint/40'
                  : ''
          }`}
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2.5 text-sm">
              {quota.status !== 'OK' && (
                <AlertTriangle
                  className={`h-4 w-4 shrink-0 ${
                    quota.status === 'FULL' ? 'text-red-700' : 'text-amber-700'
                  }`}
                />
              )}
              <span className="font-semibold text-heosl-charcoal">
                Organization Storage Budget:
              </span>
              <span className="tabular-nums text-heosl-slate">
                {formatBytes(quota.usedBytes)} used / {formatBytes(quota.quotaBytes)} total (
                <strong>{formatBytes(quota.freeBytes)}</strong> free)
              </span>
            </div>
            <span className="tabular-nums text-xs font-bold text-heosl-navy">
              {quota.usedPercent.toFixed(1)}% utilized
            </span>
          </div>
          <div className="mt-2.5 h-2 w-full overflow-hidden rounded-[3px] bg-heosl-border">
            <div
              className={`h-full transition-all ${
                quota.status === 'FULL'
                  ? 'bg-red-700'
                  : quota.status === 'CRITICAL_95'
                    ? 'bg-amber-600'
                    : 'bg-heosl-navy'
              }`}
              style={{ width: `${Math.min(100, quota.usedPercent)}%` }}
            />
          </div>
          {isQuotaFull && (
            <p className="mt-2 text-xs font-semibold text-red-800">
              Storage quota is full. New uploads are blocked until expired files are cleaned up or
              an administrator increases available storage.
            </p>
          )}
        </Card>
      )}

      {phase === 'DONE' && completedInfo ? (
        <Card className="mx-auto max-w-2xl overflow-hidden">
          <div className="bg-heosl-navy px-6 py-5 text-white">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="h-6 w-6 text-white" />
              <div>
                <h2 className="font-serif text-xl font-bold">File Sent Successfully</h2>
                <p className="text-xs text-white/80">
                  Two-email delivery (Download Link + Separate 6-Digit OTP) has been dispatched.
                </p>
              </div>
            </div>
          </div>
          <div className="p-6">
            <dl className="grid gap-3 rounded-[5px] border border-heosl-border bg-heosl-bg p-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wider text-heosl-slate">
                  File Name
                </dt>
                <dd className="mt-0.5 font-semibold text-slate-900">{completedInfo.fileName}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wider text-heosl-slate">
                  File Size
                </dt>
                <dd className="mt-0.5 tabular-nums font-semibold text-slate-900">
                  {formatBytes(completedInfo.sizeBytes)}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wider text-heosl-slate">
                  Recipients
                </dt>
                <dd className="mt-0.5 font-semibold text-slate-900">
                  {completedInfo.recipientCount} recipient
                  {completedInfo.recipientCount === 1 ? '' : 's'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wider text-heosl-slate">
                  Expires At
                </dt>
                <dd className="mt-0.5 font-semibold text-slate-900">
                  {formatDateTime(completedInfo.expiresAt)}
                </dd>
              </div>
            </dl>
            <div className="mt-4 space-y-2.5">
              {completedInfo.dispatchedLinks && completedInfo.dispatchedLinks.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-bold uppercase tracking-wider text-heosl-slate">
                    {completedInfo.notifyRecipients === false
                      ? 'Manual Sharing Links & OTPs (Owner Only — No Email Sent)'
                      : 'Secure Links (OTP Drops After Recipient Verifies Email)'}
                  </p>
                  <div className="space-y-2">
                    {completedInfo.dispatchedLinks.map((d) => (
                      <div
                        key={d.email}
                        className="rounded-[5px] border border-heosl-border bg-white p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-slate-900">{d.email}</span>
                          {d.manualOtp ? (
                            <span className="font-mono text-sm font-extrabold tracking-widest text-heosl-navy">
                              OTP: {d.manualOtp}
                            </span>
                          ) : (
                            <span className="rounded bg-heosl-tint px-2 py-0.5 text-[11px] font-semibold text-heosl-navy">
                              OTP held until email verified
                            </span>
                          )}
                        </div>
                        <p className="mt-1.5 break-all rounded bg-heosl-bg px-2.5 py-1.5 font-mono text-[11px] text-heosl-slate">
                          {d.linkUrl}
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              void navigator.clipboard?.writeText(d.linkUrl);
                              setCopiedKey(`link:${d.email}`);
                            }}
                          >
                            {copiedKey === `link:${d.email}` ? 'Link Copied!' : 'Copy Link'}
                          </Button>
                          {d.manualOtp && (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                void navigator.clipboard?.writeText(d.manualOtp!);
                                setCopiedKey(`otp:${d.email}`);
                              }}
                            >
                              {copiedKey === `otp:${d.email}` ? 'OTP Copied!' : 'Copy OTP'}
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {completedInfo.mailWarnings && completedInfo.mailWarnings.length > 0 && (
                <div className="rounded-[5px] border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <strong>Email warning:</strong> {completedInfo.mailWarnings.join('; ')}
                </div>
              )}
            </div>
            <div className="mt-6 flex flex-wrap gap-3">
              <Button onClick={handleReset}>
                <UploadCloud className="h-4 w-4" />
                Send Another File
              </Button>
            </div>
          </div>
        </Card>
      ) : (
        <form onSubmit={handleStartUpload} className="grid gap-6 lg:grid-cols-12">
          {/* Left Column: Dropzone & Strata Progress Bar */}
          <div className="space-y-6 lg:col-span-7">
            <Card className="p-6">
              <h2 className="font-serif text-lg font-bold text-heosl-charcoal">
                1. Select Archive File (.zip / .rar — Max {formatBytes(maxFileBytes)})
              </h2>
              <div className="mt-2 mb-4 w-36">
                <WaveDivider tone="navy" />
              </div>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  if (phase === 'IDLE' && !isQuotaFull) setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (phase !== 'IDLE' || isQuotaFull) return;
                  const dropped = e.dataTransfer.files?.[0] ?? null;
                  handleFilePick(dropped);
                }}
                onClick={() => {
                  if (phase === 'IDLE' && !isQuotaFull) fileInputRef.current?.click();
                }}
                className={`flex min-h-[210px] cursor-pointer flex-col items-center justify-center rounded-[6px] border-2 border-dashed px-6 py-8 text-center transition-colors ${
                  isQuotaFull || phase !== 'IDLE'
                    ? 'cursor-not-allowed border-slate-300 bg-slate-50 opacity-75'
                    : isDragging
                      ? 'border-heosl-navy bg-heosl-tint/60'
                      : 'border-heosl-soft/60 bg-heosl-bg/60 hover:border-heosl-navy hover:bg-heosl-tint/30'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".zip,.rar,application/zip,application/x-zip-compressed,application/vnd.rar,application/x-rar-compressed"
                  className="hidden"
                  disabled={phase !== 'IDLE' || isQuotaFull}
                  onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
                />
                <div className="flex h-12 w-12 items-center justify-center rounded-[5px] bg-heosl-navy text-white">
                  <FileUp className="h-6 w-6" />
                </div>
                {selectedFile ? (
                  <div className="mt-4">
                    <p className="text-sm font-bold text-heosl-navy">{selectedFile.name}</p>
                    <p className="mt-1 tabular-nums text-xs text-heosl-slate">
                      {formatBytes(selectedFile.size)} • Ready for chunked resumable upload
                    </p>
                    {phase === 'IDLE' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedFile(null);
                        }}
                        className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-red-700 hover:underline"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Choose different file
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="mt-4">
                    <p className="text-sm font-semibold text-heosl-charcoal">
                      Drag and drop your <strong>.zip</strong> or <strong>.rar</strong> file here, or{' '}
                      <span className="text-heosl-navy underline">browse</span>
                    </p>
                    <p className="mt-1 text-xs text-heosl-slate">
                      Only <strong>.zip</strong> and <strong>.rar</strong> archive files are allowed
                      (up to {formatBytes(maxFileBytes)}). Images (PNG/JPG), PDFs, Word documents,
                      and other file types are blocked.
                    </p>
                  </div>
                )}
              </div>

              {/* Strata-Band Styled Progress Bar */}
              {(phase === 'UPLOADING' || phase === 'PAUSED' || phase === 'FINALIZING') && (
                <div className="mt-6 rounded-[5px] border border-heosl-border bg-heosl-bg p-4">
                  <div className="flex items-center justify-between text-xs font-semibold text-heosl-charcoal">
                    <span>
                      {phase === 'FINALIZING'
                        ? 'Finalizing & dispatching emails...'
                        : phase === 'PAUSED'
                          ? 'Transfer paused'
                          : 'Uploading chunks securely...'}
                    </span>
                    <span className="tabular-nums text-heosl-navy">{progressPct}%</span>
                  </div>

                  {/* Horizontal seismic strata progress band with vertical white wellbore marker */}
                  <div className="relative mt-2.5 h-5 w-full overflow-hidden rounded-[3px] bg-heosl-border">
                    <div
                      className="h-full bg-heosl-navy transition-all duration-200"
                      style={{ width: `${progressPct}%` }}
                    />
                    <div
                      className="pointer-events-none absolute inset-y-0 left-[62.5%] w-[3px] bg-white/90"
                      aria-hidden="true"
                    />
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-heosl-slate tabular-nums">
                    <span>
                      {formatBytes(bytesUploaded)} / {formatBytes(bytesTotal)}
                    </span>
                    <div className="flex items-center gap-4">
                      <span>Speed: {speedBps > 0 ? `${formatBytes(speedBps)}/s` : '—'}</span>
                      <span>
                        ETA: {etaSeconds !== null ? formatDurationSeconds(etaSeconds) : 'Calculating...'}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2">
                    {phase === 'UPLOADING' ? (
                      <Button type="button" variant="secondary" size="sm" onClick={handlePause}>
                        <Pause className="h-3.5 w-3.5" />
                        Pause
                      </Button>
                    ) : phase === 'PAUSED' ? (
                      <Button type="button" size="sm" onClick={handleResume}>
                        <Play className="h-3.5 w-3.5" />
                        Resume Transfer
                      </Button>
                    ) : null}

                    {phase !== 'FINALIZING' && (
                      <Button type="button" variant="ghost" size="sm" onClick={handleCancel}>
                        <RotateCcw className="h-3.5 w-3.5" />
                        Cancel
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </Card>

            {/* Optional Note */}
            <Card className="p-6">
              <label
                htmlFor="transfer-note"
                className="font-serif text-lg font-bold text-heosl-charcoal"
              >
                Optional Note to Recipients
              </label>
              <p className="mt-0.5 text-xs text-heosl-slate">
                Included in Email 1 and shown after OTP verification.
              </p>
              <textarea
                id="transfer-note"
                rows={3}
                maxLength={2000}
                disabled={phase !== 'IDLE'}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Add context, project reference, or handling instructions..."
                className="mt-3 w-full rounded-[5px] border border-heosl-border bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-heosl-navy focus:outline-none focus:ring-2 focus:ring-heosl-navy/20"
              />
            </Card>
          </div>

          {/* Right Column: Recipients & Expiry */}
          <div className="space-y-6 lg:col-span-5">
            <Card className="p-6">
              <h2 className="font-serif text-lg font-bold text-heosl-charcoal">
                2. Recipients
              </h2>
              <p className="mt-0.5 text-xs text-heosl-slate">
                Supports Outlook, Gmail, Yahoo, and company domains. Each recipient receives two
                separate emails (Link + 6-digit OTP).
              </p>

              <div className="mt-4 flex gap-2">
                <input
                  type="text"
                  disabled={phase !== 'IDLE'}
                  value={recipientInput}
                  onChange={(e) => setRecipientInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      addRecipientsFromRaw(recipientInput);
                    }
                  }}
                  onBlur={() => {
                    if (recipientInput.trim()) addRecipientsFromRaw(recipientInput);
                  }}
                  placeholder="recipient@company.com"
                  className="flex-1 rounded-[5px] border border-heosl-border px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-heosl-navy focus:outline-none focus:ring-2 focus:ring-heosl-navy/20"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={phase !== 'IDLE'}
                  onClick={() => addRecipientsFromRaw(recipientInput)}
                >
                  <MailPlus className="h-4 w-4" />
                  Add
                </Button>
              </div>

              {recipientError && (
                <p className="mt-2 text-xs font-medium text-red-700">{recipientError}</p>
              )}

              {recipients.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {recipients.map((email) => (
                    <span
                      key={email}
                      className="inline-flex items-center gap-1.5 rounded-[4px] border border-heosl-navy/25 bg-heosl-tint px-2.5 py-1 text-xs font-semibold text-heosl-navy"
                    >
                      {email}
                      {phase === 'IDLE' && (
                        <button
                          type="button"
                          onClick={() => removeRecipient(email)}
                          className="rounded hover:bg-heosl-navy/10"
                          aria-label={`Remove ${email}`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}

              <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-[5px] border border-heosl-border bg-heosl-bg p-3 text-xs">
                <input
                  type="checkbox"
                  checked={notifyRecipients}
                  disabled={phase !== 'IDLE'}
                  onChange={(e) => setNotifyRecipients(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-heosl-navy"
                />
                <span>
                  <strong className="block text-slate-900">Notify recipient(s) by email</strong>
                  <span className="text-heosl-slate">
                    Ticked: emails the secure link now; OTP drops after recipient verifies their
                    email. Unticked: generates link &amp; OTP on your screen only for manual
                    sharing (recipient still verifies email first).
                  </span>
                </span>
              </label>
            </Card>

            <Card className="p-6">
              <div className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-heosl-navy" />
                <h2 className="font-serif text-lg font-bold text-heosl-charcoal">
                  3. Expiry Date & Time
                </h2>
              </div>
              <p className="mt-0.5 text-xs text-heosl-slate">
                Access blocks immediately after expiry and files are purged automatically.
              </p>

              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {(
                  [
                    ['1h', '1 Hour'],
                    ['24h', '24 Hours'],
                    ['7d', '7 Days'],
                    ['30d', '30 Days'],
                    ['custom', 'Custom'],
                  ] as Array<[ExpiryPreset, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    disabled={phase !== 'IDLE'}
                    onClick={() => setExpiryPreset(key)}
                    className={`rounded-[5px] border px-3 py-2 text-xs font-semibold transition-colors ${
                      expiryPreset === key
                        ? 'border-heosl-navy bg-heosl-navy text-white'
                        : 'border-heosl-border bg-white text-heosl-charcoal hover:border-heosl-navy'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {expiryPreset === 'custom' && (
                <div className="mt-4">
                  <label
                    htmlFor="custom-expiry"
                    className="mb-1 block text-xs font-semibold text-heosl-charcoal"
                  >
                    Custom Expiry Date & Time
                  </label>
                  <input
                    id="custom-expiry"
                    type="datetime-local"
                    disabled={phase !== 'IDLE'}
                    value={customExpiry}
                    min={toLocalDateTimeInputValue(new Date(Date.now() + 10 * 60 * 1000))}
                    onChange={(e) => setCustomExpiry(e.target.value)}
                    className="w-full rounded-[5px] border border-heosl-border px-3 py-2 text-sm text-slate-900 focus:border-heosl-navy focus:outline-none focus:ring-2 focus:ring-heosl-navy/20"
                  />
                </div>
              )}
            </Card>

            {error && (
              <div
                role="alert"
                className="rounded-[5px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            <Button
              type="submit"
              size="lg"
              disabled={phase !== 'IDLE' || !selectedFile || isQuotaFull}
              className="w-full"
            >
              <UploadCloud className="h-4 w-4" />
              Upload & Dispatch Secure Emails
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

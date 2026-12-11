'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import AppNav from '../components/AppNav';
import MobileTabBar from '../components/MobileTabBar';
import PageSpinner from '@/app/components/PageSpinner';
import { useDocuments, DOC_TYPE_OPTIONS, OTHER_DOC_TYPE, formatSize, docTitle, DocRecord } from './useDocuments';
import styles from './page.module.css';

function Icon({ paths, size = 18, sw = 2 }: { paths: string[]; size?: number; sw?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths.map((d, i) => <path key={i} d={d} />)}
    </svg>
  );
}

const I = {
  back: ['m15 18-6-6 6-6'],
  plus: ['M12 5v14M5 12h14'],
  close: ['M6 6l12 12M18 6L6 18'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  upload: ['M12 16V4M6 10l6-6 6 6M4 20h16'],
  download: ['M12 4v12M6 10l6 6 6-6M4 20h16'],
  file: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M12 18v-6M9 15h6'],
};

const STATUS: Record<string, { label: string; cls: string }> = {
  approved: { label: 'Approved', cls: styles.chipOk },
  rejected: { label: 'Not approved', cls: styles.chipBad },
};
const statusOf = (d: DocRecord) => STATUS[d.status ?? ''] ?? { label: 'In review', cls: styles.chipReview };

const extOf = (d: DocRecord) => (d.content_type === 'application/pdf' ? 'PDF' : d.content_type === 'image/png' ? 'PNG' : 'JPG');

const fmtDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** Native <dialog> as a modal: focus trap, Esc to close and a backdrop for free. */
function Modal({ label, onClose, wide, children }: { label: string; onClose: () => void; wide?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      className={`${styles.dialog} ${wide ? styles.dialogWide : ''}`}
      onClose={onClose}
      onClick={e => { if (e.target === ref.current) onClose(); }}
    >
      {children}
    </dialog>
  );
}

type Docs = ReturnType<typeof useDocuments>;

function AddDocument({ docs, initialType, initialName, onClose }: { docs: Docs; initialType: string; initialName: string; onClose: () => void }) {
  const { uploading, error, setError, upload } = docs;
  const [docType, setDocType] = useState(initialType);
  const [name, setName] = useState(initialName);
  const [file, setFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const isOther = docType === OTHER_DOC_TYPE;
  const canSubmit = !!file && (!isOther || name.trim().length > 0) && !uploading;

  useEffect(() => () => setError(null), [setError]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || !file) return;
    if (await upload(file, docType, name.trim())) setDone(isOther ? name.trim() : docType);
  };

  if (done) {
    return (
      <Modal label="Document uploaded" onClose={onClose}>
        <div className={styles.success}>
          <span className={styles.successIcon}><Icon size={30} sw={2.6} paths={I.check} /></span>
          <h2 className={styles.dialogTitle}>Document uploaded</h2>
          <p className={styles.successText}><b>{done}</b> is in your documents. We&apos;ll let you know once the CASA team has reviewed it.</p>
          <button type="button" className={styles.primaryBtn} onClick={onClose} autoFocus>Done</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal label="Add a new document" onClose={onClose}>
      <form onSubmit={submit}>
        <div className={styles.dialogHead}>
          <div>
            <h2 className={styles.dialogTitle}>Add a new document</h2>
            <p className={styles.dialogSub}>PDF, JPG or PNG, up to 10 MB.</p>
          </div>
          <button type="button" className={styles.iconBtn} onClick={onClose} aria-label="Close"><Icon size={16} sw={2.3} paths={I.close} /></button>
        </div>

        <div className={styles.dialogBody}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Document type</span>
            <select className={styles.input} value={docType} onChange={e => setDocType(e.target.value)}>
              {DOC_TYPE_OPTIONS.map(o => <option key={o}>{o}</option>)}
            </select>
          </label>

          {isOther && (
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Document name</span>
              <input className={styles.input} value={name} onChange={e => setName(e.target.value)} maxLength={60} placeholder="e.g. Enrolment letter" required autoFocus />
              <span className={styles.hint}>This is the name you and the CASA team will see.</span>
            </label>
          )}

          <div className={styles.field}>
            <span className={styles.fieldLabel}>File</span>
            {file ? (
              <div className={styles.fileRow}>
                <span className={styles.thumb}>{file.type === 'application/pdf' ? 'PDF' : file.type === 'image/png' ? 'PNG' : 'JPG'}</span>
                <div className={styles.rowBody}>
                  <div className={styles.rowTitle}>{file.name}</div>
                  <div className={styles.rowMeta}>{formatSize(file.size)}</div>
                </div>
                <button type="button" className={styles.iconBtnPlain} onClick={() => setFile(null)} aria-label="Remove file"><Icon size={16} sw={2.3} paths={I.close} /></button>
              </div>
            ) : (
              <label
                className={`${styles.dropzone} ${dragActive ? styles.dropzoneActive : ''}`}
                onDragOver={e => { e.preventDefault(); setDragActive(true); }}
                onDragLeave={() => setDragActive(false)}
                onDrop={e => { e.preventDefault(); setDragActive(false); const f = e.dataTransfer.files?.[0]; if (f) setFile(f); }}
              >
                <span className={styles.dropIcon}><Icon size={20} paths={I.upload} /></span>
                <span className={styles.dropTitle}>Drag &amp; drop or <u>upload a file</u></span>
                <input
                  type="file"
                  className={styles.visuallyHidden}
                  accept="application/pdf,image/jpeg,image/png"
                  onChange={e => { const f = e.target.files?.[0]; if (f) setFile(f); e.target.value = ''; }}
                />
              </label>
            )}
          </div>

          {error && <p className={styles.errorText} role="alert">{error}</p>}

          <div className={styles.actions}>
            <button type="button" className={styles.secondaryBtn} onClick={onClose}>Cancel</button>
            <button type="submit" className={styles.primaryBtn} disabled={!canSubmit}>{uploading ? 'Uploading…' : 'Submit document'}</button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function Viewer({ docs, doc, onClose, onReplace }: { docs: Docs; doc: DocRecord; onClose: () => void; onReplace: () => void }) {
  const { fileUrl, remove } = docs;
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  const status = statusOf(doc);

  useEffect(() => { fileUrl(doc.id).then(setUrl); }, [doc.id, fileUrl]);

  const download = async () => {
    const u = await fileUrl(doc.id, true);
    if (u) window.location.assign(u);
  };
  const del = async () => {
    if (!window.confirm(`Delete "${docTitle(doc)}"? This can't be undone.`)) return;
    await remove(doc.id);
    onClose();
  };

  return (
    <Modal label={docTitle(doc)} onClose={onClose} wide>
      <div className={styles.dialogHead}>
        <div className={styles.rowBody}>
          <h2 className={styles.dialogTitle}>{docTitle(doc)}</h2>
          <p className={styles.dialogSub}>{doc.file_name} · {formatSize(doc.size_bytes)} · {fmtDate(doc.created_at)}</p>
        </div>
        <span className={`${styles.chip} ${status.cls}`}>{status.label}</span>
        <button type="button" className={styles.iconBtn} onClick={onClose} aria-label="Close"><Icon size={16} sw={2.3} paths={I.close} /></button>
      </div>

      <div className={styles.preview}>
        {url === undefined ? (
          <PageSpinner inline />
        ) : url === null ? (
          <p className={styles.errorText}>We couldn&apos;t open this document. Please try again.</p>
        ) : doc.content_type === 'application/pdf' ? (
          <iframe src={url} title={docTitle(doc)} className={styles.previewFrame} />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL, not an optimisable asset
          <img src={url} alt={docTitle(doc)} className={styles.previewImg} />
        )}
      </div>

      {doc.status === 'rejected' && doc.rejection_reason && (
        <p className={styles.note}><b>Note from CASA:</b> {doc.rejection_reason}</p>
      )}

      <div className={styles.viewerActions}>
        <button type="button" className={styles.dangerBtn} onClick={del}>Delete</button>
        <span className={styles.grow} />
        {url && <a className={styles.secondaryBtn} href={url} target="_blank" rel="noopener noreferrer">Open in new tab</a>}
        <button type="button" className={styles.secondaryBtn} onClick={onReplace}>Upload a new version</button>
        <button type="button" className={styles.primaryBtn} onClick={download}><Icon size={15} sw={2.2} paths={I.download} /> Download</button>
      </div>
    </Modal>
  );
}

export default function DocumentsPage() {
  const docs = useDocuments();
  const { documents, loading } = docs;
  const [adding, setAdding] = useState<{ type: string; name: string } | null>(null);
  const [viewing, setViewing] = useState<DocRecord | null>(null);

  const add = (type = DOC_TYPE_OPTIONS[0], name = '') => { setViewing(null); setAdding({ type, name }); };
  const replace = (d: DocRecord) => add(d.doc_type, d.display_name ?? '');

  return (
    <div className={styles.page}>
      <div className={styles.desktopOnly}><AppNav /></div>
      <div className={`${styles.mobileOnly} ${styles.mobileHeader}`}>
        <Link href="/settings" className={styles.iconBtnPlain} aria-label="Back to settings"><Icon size={20} sw={2.2} paths={I.back} /></Link>
        <h1 className={styles.mobileTitle}>Documents</h1>
        {documents.length > 0 && (
          <button type="button" className={styles.addIconBtn} onClick={() => add()} aria-label="Add a new document"><Icon size={18} sw={2.4} paths={I.plus} /></button>
        )}
      </div>

      <main className={styles.main}>
        <div className={styles.head}>
          <div>
            <Link href="/settings" className={`${styles.backLink} ${styles.desktopOnly}`}>
              <Icon size={14} sw={2.4} paths={I.back} /> Back to settings
            </Link>
            <h1 className={`${styles.title} ${styles.desktopOnly}`}>Documents</h1>
            <p className={styles.subtitle}>Leases, insurance and other paperwork you&apos;ve shared. Only you and the CASA team can open these. This is separate from identity verification.</p>
          </div>
          {documents.length > 0 && (
            <button type="button" className={`${styles.primaryBtn} ${styles.desktopOnly}`} onClick={() => add()}>
              <Icon size={16} sw={2.4} paths={I.plus} /> Add a new document
            </button>
          )}
        </div>

        {loading ? (
          <PageSpinner inline />
        ) : documents.length === 0 ? (
          <div className={styles.empty}>
            <span className={styles.emptyIcon}><Icon size={28} paths={I.file} /></span>
            <h2 className={styles.emptyTitle}>No documents yet</h2>
            <p className={styles.emptyText}>Add your rental agreement, insurance certificate, proof of address or anything else your host asks for.</p>
            <button type="button" className={styles.primaryBtn} onClick={() => add()}>
              <Icon size={16} sw={2.4} paths={I.plus} /> Add a new document
            </button>
          </div>
        ) : (
          <ul className={styles.list}>
            {documents.map(d => {
              const s = statusOf(d);
              return (
                <li key={d.id} className={styles.row}>
                  <button type="button" className={styles.rowMain} onClick={() => setViewing(d)}>
                    <span className={styles.thumb}>{extOf(d)}</span>
                    <span className={styles.rowBody}>
                      <span className={styles.rowTitle}>{docTitle(d)}</span>
                      <span className={styles.rowMeta}>{d.file_name} · {formatSize(d.size_bytes)} · {fmtDate(d.created_at)}</span>
                    </span>
                    <span className={`${styles.chip} ${s.cls}`}>{s.label}</span>
                  </button>
                  {d.status === 'rejected' && (
                    <div className={styles.rowNote}>
                      <span><b>Note from CASA:</b> {d.rejection_reason || 'This document wasn’t approved.'}</span>
                      <button type="button" className={styles.noteBtn} onClick={() => replace(d)}>Upload a new version</button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </main>

      <div className={styles.mobileOnly}><MobileTabBar active="profile" /></div>

      {adding && <AddDocument docs={docs} initialType={adding.type} initialName={adding.name} onClose={() => setAdding(null)} />}
      {viewing && <Viewer docs={docs} doc={viewing} onClose={() => setViewing(null)} onReplace={() => replace(viewing)} />}
    </div>
  );
}

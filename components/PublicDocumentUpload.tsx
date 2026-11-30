import React, { useState, useEffect, useRef } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  Upload, FileText, CheckCircle2, AlertCircle, Loader2,
  Scale, ShieldCheck, FileImage, FileArchive, File, Trash2, ArrowRight
} from 'lucide-react';
import { getSupabase } from '../services/supabaseClient';
import { toast } from 'react-toastify';

/**
 * Public document upload for an intake.
 *
 * The visitor is anonymous, so this page never touches the database directly:
 * it asks /api/intake/document-upload (authorized by the unguessable resume
 * token in the link) for a single-use signed upload URL, uploads the file to
 * private storage, then has the server attach it to the intake.
 */

interface IntakeDetails {
  intakeId: string;
  fullName: string;
  matterType: string;
  documents: UploadedDocument[];
}

interface UploadedDocument {
  name: string;
  mimeType?: string;
  size?: number;
  storagePath?: string;
  uploadedAt?: string;
}

interface UploadingFile {
  id: string;
  name: string;
  size: number;
  type: string;
  progress: number;
  status: 'pending' | 'uploading' | 'complete' | 'error';
  error?: string;
}

const FILE_ICONS: Record<string, React.FC<{ size?: number; className?: string }>> = {
  'application/pdf': FileText,
  'image/': FileImage,
  'application/zip': FileArchive,
};

function getFileIcon(mimeType: string) {
  for (const [prefix, Icon] of Object.entries(FILE_ICONS)) {
    if (mimeType.startsWith(prefix)) return Icon;
  }
  return File;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function uploadApi(body: Record<string, unknown>): Promise<any> {
  const response = await fetch('/api/intake/document-upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error || 'Upload failed. Please try again.');
  return payload;
}

const PublicDocumentUpload: React.FC = () => {
  const { intakeId } = useParams<{ intakeId: string }>();
  const [searchParams] = useSearchParams();
  const resumeToken = searchParams.get('t') || '';

  const [intake, setIntake] = useState<IntakeDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<UploadingFile[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const loadIntake = async () => {
      if (!intakeId || !resumeToken) {
        setError('This upload link is incomplete. Please use the full link from your intake.');
        setLoading(false);
        return;
      }
      try {
        const details = await uploadApi({ action: 'details', intakeId, resumeToken });
        setIntake(details as IntakeDetails);
      } catch (err: any) {
        setError(err?.message || 'This upload link is invalid or has expired.');
      } finally {
        setLoading(false);
      }
    };
    loadIntake();
  }, [intakeId, resumeToken]);

  const handleFiles = async (selectedFiles: FileList | File[]) => {
    if (!intake || !intakeId || !resumeToken) return;
    const fileList = Array.from(selectedFiles);
    const supabase = getSupabase();
    if (!supabase) {
      setError('Uploads are unavailable right now. Please call the office so we can collect these directly.');
      return;
    }

    const newFiles = fileList.map(f => ({
      id: `file_${Math.random().toString(36).slice(2, 9)}`,
      name: f.name,
      size: f.size,
      type: f.type,
      progress: 0,
      status: 'pending' as const,
    }));

    setFiles(prev => [...prev, ...newFiles]);

    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      const tracking = newFiles[i];

      setFiles(prev => prev.map(f => f.id === tracking.id ? { ...f, status: 'uploading', progress: 20 } : f));

      try {
        const grant = await uploadApi({
          action: 'authorize',
          intakeId,
          resumeToken,
          fileName: file.name,
          mimeType: file.type,
          size: file.size,
        });

        const { error: uploadError } = await supabase.storage
          .from(grant.bucket)
          .uploadToSignedUrl(grant.path, grant.token, file, {
            contentType: file.type || 'application/octet-stream',
            upsert: false,
          });
        if (uploadError) throw new Error(uploadError.message || 'The file did not upload.');

        setFiles(prev => prev.map(f => f.id === tracking.id ? { ...f, progress: 70 } : f));

        const recorded = await uploadApi({
          action: 'record',
          intakeId,
          resumeToken,
          path: grant.path,
          fileName: file.name,
          mimeType: file.type,
          size: file.size,
        });

        setIntake(prev => prev ? { ...prev, documents: recorded.documents || prev.documents } : prev);
        setFiles(prev => prev.map(f => f.id === tracking.id ? { ...f, status: 'complete', progress: 100 } : f));
        toast.success(`Successfully uploaded ${file.name}`);
      } catch (err: any) {
        console.error('[PublicDocumentUpload] upload failed:', err);
        setFiles(prev => prev.map(f => f.id === tracking.id ? { ...f, status: 'error', error: err?.message || 'Upload failed' } : f));
        toast.error(`Failed to upload ${file.name}`);
      }
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files) handleFiles(e.dataTransfer.files);
  };

  const removeFile = (id: string) => {
    setFiles(prev => prev.filter(f => f.id !== id));
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#020617] text-slate-100 flex flex-col justify-center items-center">
        <Loader2 size={40} className="animate-spin text-gold-500 mb-4" />
        <p className="text-slate-400 font-medium">Securing connection and loading details…</p>
      </div>
    );
  }

  if (error || !intake) {
    return (
      <div className="min-h-screen bg-[#020617] text-slate-100 flex flex-col justify-center items-center px-4">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center shadow-2xl">
          <AlertCircle size={48} className="text-red-400 mx-auto mb-4" />
          <h2 className="text-xl font-bold text-white">Verification Failed</h2>
          <p className="text-slate-400 text-sm mt-2 leading-relaxed">
            {error || 'This document upload link is invalid or has expired.'}
          </p>
          <p className="text-slate-500 text-xs mt-3 leading-relaxed">
            Your intake itself is safe. If you need to send documents now, reply to your
            confirmation email or call the office and we'll take them directly.
          </p>
          <Link to="/" className="mt-6 inline-flex items-center gap-2 text-sm text-gold-400 hover:text-gold-300 font-semibold transition-colors">
            Go to CaseBuddy Law <ArrowRight size={14} />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#020617] text-slate-100 flex flex-col">
      {/* Top bar */}
      <header className="h-16 px-6 flex items-center border-b border-slate-800/60 shrink-0">
        <Link to="/" className="flex items-center gap-2">
          <Scale size={22} className="text-gold-500" />
          <span className="text-lg font-serif font-bold text-white">CaseBuddy Law</span>
        </Link>
        <span className="ml-auto flex items-center gap-1.5 text-xs text-slate-500">
          <ShieldCheck size={14} className="text-green-500" /> Private &amp; confidential
        </span>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-xl bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl">
          <div className="mb-6">
            <h1 className="text-2xl font-serif font-bold text-white">Upload Case Documents</h1>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              Hello <strong className="text-slate-200">{intake.fullName}</strong>. Please upload any photos, police reports, medical bills, or legal records for your <span className="text-gold-400 font-semibold">{intake.matterType}</span> matter.
            </p>
          </div>

          {intake.documents.length > 0 && (
            <div className="mb-5 rounded-xl border border-green-500/30 bg-green-500/10 p-3">
              <p className="text-xs font-semibold text-green-300">
                {intake.documents.length} document{intake.documents.length === 1 ? '' : 's'} already attached to your intake
              </p>
              <ul className="mt-1 space-y-0.5">
                {intake.documents.slice(-5).map((doc, index) => (
                  <li key={`${doc.storagePath || doc.name}-${index}`} className="text-[11px] text-slate-400 truncate">
                    {doc.name}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Drag & Drop Zone */}
          <div
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-all ${
              dragOver
                ? 'border-violet-500 bg-violet-500/10 scale-[0.99]'
                : 'border-slate-800 bg-slate-950/40 hover:border-slate-700 hover:bg-slate-900/10'
            }`}
          >
            <input
              type="file"
              ref={fileInputRef}
              onChange={(e) => { if (e.target.files) handleFiles(e.target.files); }}
              multiple
              className="hidden"
            />
            <Upload size={32} className="text-slate-500 mx-auto mb-3" />
            <p className="text-sm font-semibold text-white">Drag files here or click to browse</p>
            <p className="text-xs text-slate-500 mt-1">Supports PDF, JPG, PNG, DOCX up to 50MB</p>
          </div>

          {/* File upload progress / listing */}
          {files.length > 0 && (
            <div className="mt-6 space-y-3">
              <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider">This session</h3>
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {files.map(f => {
                  const FileIcon = getFileIcon(f.type);
                  return (
                    <div key={f.id} className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-slate-900 flex items-center justify-center text-slate-400 shrink-0">
                        <FileIcon size={16} />
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-white truncate">{f.name}</p>
                          <span className="text-[10px] text-slate-500 shrink-0">{formatFileSize(f.size)}</span>
                        </div>

                        {f.status === 'uploading' && (
                          <div className="w-full bg-slate-800 h-1 rounded-full mt-2 overflow-hidden">
                            <div className="bg-violet-500 h-full rounded-full transition-all duration-300" style={{ width: `${f.progress}%` }} />
                          </div>
                        )}

                        {f.status === 'error' && (
                          <p className="text-[10px] text-red-400 mt-1 flex items-center gap-1">
                            <AlertCircle size={10} /> {f.error || 'Upload failed'}
                          </p>
                        )}
                      </div>

                      <div className="shrink-0 flex items-center">
                        {f.status === 'complete' ? (
                          <CheckCircle2 size={16} className="text-green-400" />
                        ) : f.status === 'uploading' ? (
                          <Loader2 size={14} className="animate-spin text-violet-400" />
                        ) : (
                          <button
                            onClick={(e) => { e.stopPropagation(); removeFile(f.id); }}
                            className="p-1 rounded text-slate-500 hover:text-red-400 hover:bg-slate-800 transition-colors"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="mt-8 pt-5 border-t border-slate-800/60 flex items-center justify-between">
            <span className="text-[10px] text-slate-500 flex items-center gap-1">
              <ShieldCheck size={12} className="text-green-500" /> Encrypted &amp; stored privately
            </span>
            <button
              onClick={() => {
                toast.success('Thank you! Your documents have been attached to your file.');
                setFiles([]);
              }}
              disabled={files.length === 0 || files.some(f => f.status === 'uploading')}
              className="px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold transition-all"
            >
              Done Uploading
            </button>
          </div>
        </div>
      </main>
    </div>
  );
};

export default PublicDocumentUpload;

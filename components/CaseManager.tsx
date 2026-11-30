
import React, { useContext, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppContext } from '../App';
import { Case, CaseStatus } from '../types';
import { FileText, Upload, Eye, AlertTriangle, CheckCircle, Search, BrainCircuit, Plus, X, BookOpen, Library, Gavel, Scale, Clock, Pencil, Trash2, Download, MessageSquareText, CloudCheck, CloudOff, Phone } from 'lucide-react';
import { analyzeDocument, fileToGenerativePart } from '../services/geminiService';
import { MOCK_CASE_TEMPLATES } from '../constants';
import { handleError, handleSuccess } from '../utils/errorHandler';
import { toast } from 'react-toastify';
import { validateFile } from '../utils/fileValidation';
import { safeText } from '../utils/safeText';
import AgentHeader from './AgentHeader';
import CrossCasePanel from './CrossCasePanel';
import { OPERATIONAL_AGENTS, LEGAL_SPECIALISTS } from '../agents/personas';
import { getIntakeDetails, downloadIntakeTranscript, getLastSyncedAt, getSyncedCaseIds } from '../services/caseContext';

const MAYA = OPERATIONAL_AGENTS.find(a => a.id === 'maya')!;

function timeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

const CaseManager = () => {
  const { cases, activeCase, setActiveCase, addCase, updateCase, deleteCase } = useContext(AppContext);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const [syncedCaseIds, setSyncedCaseIds] = useState<Set<string>>(new Set());

  // Firm-wide cloud-backup status for the whole case list (not per-browser) —
  // re-checks whenever the case list changes (new case added/removed).
  React.useEffect(() => {
    let cancelled = false;
    const ids = cases.map(c => c.id).filter(Boolean);
    if (!ids.length) { setSyncedCaseIds(new Set()); return; }
    getSyncedCaseIds(ids).then(set => { if (!cancelled) setSyncedCaseIds(set); });
    return () => { cancelled = true; };
  }, [cases]);

  React.useEffect(() => {
    if (!activeCase) { setSyncedAt(null); return; }
    setSyncedAt(getLastSyncedAt(activeCase.id));
    const onSynced = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.caseId === activeCase.id) setSyncedAt(getLastSyncedAt(activeCase.id));
    };
    window.addEventListener('casebuddy:case-details-synced', onSynced);
    window.addEventListener('storage', onSynced);
    return () => {
      window.removeEventListener('casebuddy:case-details-synced', onSynced);
      window.removeEventListener('storage', onSynced);
    };
  }, [activeCase?.id]);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<any>(null);
  const [inputText, setInputText] = useState('');
  
  const [showNewCaseModal, setShowNewCaseModal] = useState(false);
  const [showLibraryModal, setShowLibraryModal] = useState(false);
  const [editingCase, setEditingCase] = useState<Case | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);
  
  const [newCaseData, setNewCaseData] = useState<Partial<Case>>({
    title: '',
    client: '',
    opposingCounsel: '',
    judge: '',
    summary: '',
    caseType: 'Criminal Law',
    assignedSpecialistId: 'criminal-defense'
  });

  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState<'updated' | 'title' | 'status' | 'client'>('updated');
  const [filterStatus, setFilterStatus] = useState<string>('all');

  const filteredCases = React.useMemo(() => {
    let list = [...cases];
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      list = list.filter(c =>
        c.title?.toLowerCase().includes(q) ||
        c.client?.toLowerCase().includes(q) ||
        c.judge?.toLowerCase().includes(q) ||
        c.opposingCounsel?.toLowerCase().includes(q) ||
        c.summary?.toLowerCase().includes(q)
      );
    }
    if (filterStatus !== 'all') {
      list = list.filter(c => c.status === filterStatus);
    }
    list.sort((a, b) => {
      if (sortBy === 'title') return (a.title || '').localeCompare(b.title || '');
      if (sortBy === 'client') return (a.client || '').localeCompare(b.client || '');
      if (sortBy === 'status') return (a.status || '').localeCompare(b.status || '');
      return new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime();
    });
    return list;
  }, [cases, searchTerm, sortBy, filterStatus]);

  const handleAnalyze = async () => {
    if (!inputText.trim()) {
      handleError(new Error('Empty input'), 'Please enter text to analyze', 'CaseManager');
      return;
    }
    setAnalyzing(true);
    setAnalysisResult(null);
    try {
      const result = await analyzeDocument(inputText);
      setAnalysisResult(result);
      handleSuccess('Document analyzed successfully');
    } catch (e) {
      handleError(e, 'Failed to analyze document. Please check your API key and try again.', 'CaseManager');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate file before uploading
    const validation = validateFile(file, {
      maxSizeBytes: 10 * 1024 * 1024, // 10MB
      allowedTypes: ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf']
    });

    if (!validation.valid) {
      handleError(new Error(validation.error), validation.error || 'File validation failed', 'CaseManager');
      e.target.value = ''; // Reset file input
      return;
    }

    setAnalyzing(true);
    setAnalysisResult(null);
    try {
      const imagePart = await fileToGenerativePart(file);
      const result = await analyzeDocument("Analyze this image document.", imagePart);
      setAnalysisResult(result);
      handleSuccess('File analyzed successfully');
    } catch (e) {
      handleError(e, 'Failed to process file. Please check your API key and try again.', 'CaseManager');
    } finally {
      setAnalyzing(false);
      e.target.value = ''; // Reset file input after upload
    }
  };

  const handleCreateCase = (e: React.FormEvent) => {
    e.preventDefault();

    // Input validation
    if (!newCaseData.title?.trim()) {
      handleError(new Error('Missing title'), 'Please enter a case title', 'CaseManager');
      return;
    }

    if (!newCaseData.client?.trim()) {
      handleError(new Error('Missing client'), 'Please enter a client name', 'CaseManager');
      return;
    }

    const newCase: Case = {
      id: Date.now().toString(),
      title: newCaseData.title.trim(),
      client: newCaseData.client.trim(),
      status: CaseStatus.PRE_TRIAL,
      opposingCounsel: newCaseData.opposingCounsel?.trim() || 'Unknown',
      judge: newCaseData.judge?.trim() || 'Unknown',
      nextCourtDate: 'TBD',
      summary: newCaseData.summary?.trim() || 'No summary provided.',
      winProbability: 50,
      caseType: newCaseData.caseType,
      assignedSpecialistId: newCaseData.assignedSpecialistId
    };
    addCase(newCase);
    handleSuccess(`Case "${newCase.title}" created successfully`);
    setShowNewCaseModal(false);
    setNewCaseData({ title: '', client: '', opposingCounsel: '', judge: '', summary: '', caseType: 'Criminal Law', assignedSpecialistId: 'criminal-defense' });
    // Case handoff — brief Sol + open War Room
    setTimeout(() => {
      toast.info(
        <span>
          🤝 <strong>Maya</strong> briefed the team on <em>{newCase.title}</em>.{' '}
          <a href="/app/deadlines" className="underline text-blue-300">Sol → Deadlines</a>{' · '}
          <a href="/app/war-room" className="underline text-blue-300">War Room</a>
        </span>,
        { autoClose: 7000 }
      );
    }, 800);
  };

  const handleLoadTemplate = (template: Case) => {
    // Create a deep copy with a new ID to avoid conflicts if added multiple times
    const newCase = { ...template, id: Date.now().toString() };
    addCase(newCase);
    handleSuccess(`Template "${newCase.title}" loaded successfully`);
    setShowLibraryModal(false);
  };

  const handleEditCase = (c: Case) => {
    setEditingCase({ ...c });
    setShowEditModal(true);
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCase) return;
    updateCase({ ...editingCase });
    handleSuccess('Case updated successfully');
    setShowEditModal(false);
    setEditingCase(null);
  };

  const handleDeleteCase = (id: string) => {
    if (!window.confirm('Delete this case? This cannot be undone.')) return;
    deleteCase(id);
    handleSuccess('Case deleted');
  };


  return (
    <div className="space-y-5">
      <AgentHeader agent={MAYA} compact />
      <div className="flex flex-col lg:flex-row gap-8">
      {/* Case List Sidebar */}
      <div className="w-full lg:w-1/3 flex flex-col gap-6">
        <div className="flex items-center justify-between">
           <h2 className="text-2xl font-bold font-serif text-white">Case Files</h2>
           <div className="flex gap-2">
             <button 
               onClick={() => setShowLibraryModal(true)}
               className="p-2 bg-slate-700 hover:bg-slate-600 text-gold-500 rounded-lg transition-colors"
               title="Practice Library (Mock Cases)"
             >
               <Library size={20} />
             </button>
             <button 
               onClick={() => setShowNewCaseModal(true)}
               className="p-2 bg-gold-600 hover:bg-gold-500 text-slate-900 rounded-lg transition-colors"
               title="New Case"
             >
               <Plus size={20} />
             </button>
           </div>
        </div>

        <div className="bg-slate-800 rounded-xl border border-slate-700 overflow-hidden min-h-[200px] flex-1 flex flex-col">
          {/* Search, Sort, Filter bar */}
          <div className="px-4 pt-3 pb-2 space-y-2 border-b border-slate-700">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search cases, clients, judges..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full bg-slate-800 text-slate-200 text-sm pl-9 pr-3 py-2 rounded-lg border border-slate-700 focus:border-gold-500 focus:outline-none placeholder-slate-500"
              />
              {searchTerm && (
                <button onClick={() => setSearchTerm('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white">
                  <X size={12} />
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <select
                value={filterStatus}
                onChange={e => setFilterStatus(e.target.value)}
                className="flex-1 bg-slate-800 text-slate-300 text-xs px-2 py-1.5 rounded border border-slate-700 focus:border-gold-500 focus:outline-none"
              >
                <option value="all">All Statuses</option>
                <option value="Active">Active</option>
                <option value="Discovery">Discovery</option>
                <option value="Trial">Trial</option>
                <option value="Appeal">Appeal</option>
                <option value="Closed">Closed</option>
              </select>
              <select
                value={sortBy}
                onChange={e => setSortBy(e.target.value as any)}
                className="flex-1 bg-slate-800 text-slate-300 text-xs px-2 py-1.5 rounded border border-slate-700 focus:border-gold-500 focus:outline-none"
              >
                <option value="updated">Recent</option>
                <option value="title">Title A-Z</option>
                <option value="client">Client A-Z</option>
                <option value="status">Status</option>
              </select>
            </div>
            {(searchTerm || filterStatus !== 'all') && (
              <p className="text-xs text-slate-500">{filteredCases.length} of {cases.length} cases</p>
            )}
          </div>

          {filteredCases.length === 0 && cases.length > 0 ? (
            <div className="p-6 text-center text-slate-400 text-sm">
              <Search size={24} className="mx-auto mb-2 opacity-40" />
              No cases match your search.
              <button onClick={() => { setSearchTerm(''); setFilterStatus('all'); }} className="block mx-auto mt-2 text-gold-500 hover:underline text-xs">Clear filters</button>
            </div>
          ) : cases.length === 0 ? (
            <div className="p-8 text-center text-slate-500 flex-1 flex flex-col items-center justify-center">
              <BookOpen size={32} className="mb-3 opacity-50" />
              <p className="mb-4">No active cases found.</p>
              <div className="flex flex-col gap-3 w-full">
                <button 
                  onClick={() => setShowNewCaseModal(true)}
                  className="text-gold-500 hover:underline text-sm font-medium"
                >
                  + Create Real Case
                </button>
                <span className="text-xs opacity-50">- OR -</span>
                <button 
                  onClick={() => setShowLibraryModal(true)}
                  className="bg-slate-700 hover:bg-slate-600 text-white py-2 px-4 rounded text-sm transition-colors"
                >
                  Browse Mock Trial Library
                </button>
              </div>
            </div>
          ) : (
            <div className="overflow-y-auto max-h-[600px]">
              {filteredCases.map(c => (
                <div 
                  key={c.id}
                  onClick={() => setActiveCase(c)}
                  className={`p-4 border-b border-slate-700 cursor-pointer transition-colors ${activeCase?.id === c.id ? 'bg-slate-700/50 border-l-4 border-l-gold-500' : 'hover:bg-slate-700/30'}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-semibold text-white">{safeText(c.title, 'Untitled Case')}</h3>
                    {syncedCaseIds.has(c.id) ? (
                      <span title="Backed up to cloud" className="shrink-0 mt-0.5">
                        <CloudCheck size={14} className="text-emerald-500" />
                      </span>
                    ) : (
                      <span title="Not yet backed up to cloud" className="shrink-0 mt-0.5">
                        <CloudOff size={14} className="text-slate-600" />
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 mt-1">{safeText(c.status)} • {safeText(c.client, 'Unknown Client')}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {activeCase && (
          <div className="bg-slate-800 p-6 rounded-xl border border-slate-700">
            <h3 className="text-lg font-semibold text-white mb-2">Case Details</h3>
            <div className="space-y-3 text-sm">
              <div>
                <span className="text-slate-400 block">Judge</span>
                <span className="text-slate-200">{safeText(activeCase.judge, 'TBD')}</span>
              </div>
              <div>
                <span className="text-slate-400 block">Opposing Counsel</span>
                <span className="text-slate-200">{safeText(activeCase.opposingCounsel, 'Unknown')}</span>
              </div>
              <div>
                <span className="text-slate-400 block">Summary</span>
                <span className="text-slate-300 leading-relaxed">{safeText(activeCase.summary)}</span>
              </div>
              {activeCase.caseType && (
                <div>
                  <span className="text-slate-400 block">Case Type</span>
                  <span className="text-slate-200">{safeText(activeCase.caseType)}</span>
                </div>
              )}
              {activeCase.assignedSpecialistId && (
                <div>
                  <span className="text-slate-400 block">Assigned Attorney</span>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-slate-200">
                      {LEGAL_SPECIALISTS.find(s => s.id === activeCase.assignedSpecialistId)?.name ?? activeCase.assignedSpecialistId}
                    </span>
                    <Link
                      to={`/app/firm?call=${encodeURIComponent(activeCase.assignedSpecialistId)}`}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-green-600/90 hover:bg-green-500 text-white text-xs font-semibold transition-colors"
                    >
                      <Phone size={11} /> Call
                    </Link>
                  </div>
                </div>
              )}
            </div>

            {/* Maya's intake call transcript — full record, downloadable */}
            {getIntakeDetails(activeCase.id)?.intakeTranscript?.length ? (
              <div className="mt-4 pt-4 border-t border-slate-700">
                <div className="flex items-center gap-2 text-slate-400 text-xs uppercase tracking-wider font-semibold mb-2">
                  <MessageSquareText size={14} /> Intake Call Transcript
                </div>
                <p className="text-xs text-slate-500 mb-2">
                  {getIntakeDetails(activeCase.id)?.intakeTranscript?.length} messages captured with Maya
                </p>
                <button
                  onClick={async () => {
                    const ok = await downloadIntakeTranscript(activeCase.id, activeCase.title || 'case');
                    if (ok) handleSuccess('Transcript downloaded'); else toast.error('No transcript found for this case');
                  }}
                  className="flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 hover:bg-emerald-500/20 transition-colors text-sm font-medium"
                >
                  <Download size={15} /> Download Full Transcript (.txt)
                </button>
                <p className="flex items-center gap-1.5 text-xs mt-2">
                  {syncedAt ? (
                    <span className="flex items-center gap-1.5 text-slate-500">
                      <CloudCheck size={13} className="text-emerald-500" /> Backed up to cloud &middot; {timeAgo(syncedAt)}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1.5 text-slate-500">
                      <CloudOff size={13} className="text-slate-500" /> Not yet backed up to cloud
                    </span>
                  )}
                </p>
              </div>
            ) : null}
            {/* Cross-agent quick actions */}
            <div className="mt-5 pt-4 border-t border-slate-700 space-y-2">
              <p className="text-xs text-slate-500 uppercase tracking-wider font-semibold mb-3">Send to Agent</p>
              <div className="grid grid-cols-1 gap-2">
                <Link to="/app/practice" className="flex items-center gap-2 px-3 py-2 rounded-lg bg-yellow-500/10 border border-yellow-500/25 text-yellow-400 hover:bg-yellow-500/20 transition-colors text-sm font-medium">
                  <Gavel size={15} /> 🎯 Trial Simulator with Rex
                </Link>
                <Link to="/app/witnesses" className="flex items-center gap-2 px-3 py-2 rounded-lg bg-yellow-500/10 border border-yellow-500/25 text-yellow-400 hover:bg-yellow-500/20 transition-colors text-sm font-medium">
                  <Scale size={15} /> 🎯 Witness Prep with Rex
                </Link>
                <Link to="/app/jury-sim" className="flex items-center gap-2 px-3 py-2 rounded-lg bg-cyan-500/10 border border-cyan-500/25 text-cyan-400 hover:bg-cyan-500/20 transition-colors text-sm font-medium">
                  <Scale size={15} /> 🧠 Jury Simulator with Jules
                </Link>
                <Link to="/app/strategy" className="flex items-center gap-2 px-3 py-2 rounded-lg bg-blue-500/10 border border-blue-500/25 text-blue-400 hover:bg-blue-500/20 transition-colors text-sm font-medium">
                  <BrainCircuit size={15} /> 📚 Strategy Room with Lex
                </Link>
                <Link to="/app/deadlines" className="flex items-center gap-2 px-3 py-2 rounded-lg bg-orange-500/10 border border-orange-500/25 text-orange-400 hover:bg-orange-500/20 transition-colors text-sm font-medium">
                  <Clock size={15} /> ⏰ Track Deadlines with Sol
                </Link>
              </div>
            </div>
          </div>
        )}

        {/* Cross-Case Intelligence Panel */}
        {activeCase && <CrossCasePanel activeCase={activeCase} />}
      </div>

      {/* Document Analysis Area */}
      <div className="flex-1 flex flex-col gap-6">
        <h2 className="text-2xl font-bold font-serif text-white">AI Document Intelligence</h2>
        
        <div className="bg-slate-800 rounded-xl border border-slate-700 p-6 flex-1 flex flex-col">
          <div className="mb-6">
            <label className="block text-sm font-medium text-slate-300 mb-2">Quick Analysis (Paste Text or Upload)</label>
            <div className="flex gap-2 mb-2">
               <textarea 
                  className="w-full bg-slate-900 border border-slate-600 rounded-lg p-3 text-slate-200 text-sm focus:border-gold-500 focus:ring-1 focus:ring-gold-500 outline-none transition-all h-32"
                  placeholder="Paste legal text here (depositions, motions, police reports)..."
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                />
            </div>
            
            <div className="flex items-center justify-between">
              <div className="relative">
                 <input 
                    type="file" 
                    id="doc-upload" 
                    className="hidden" 
                    accept="image/*,application/pdf"
                    onChange={handleFileUpload}
                 />
                 <label htmlFor="doc-upload" className="flex items-center gap-2 cursor-pointer text-sm text-slate-400 hover:text-white transition-colors px-3 py-2 rounded-lg hover:bg-slate-700">
                    <Upload size={16} />
                    Upload Scan/Image
                 </label>
              </div>
              <button 
                onClick={handleAnalyze}
                disabled={analyzing}
                className="bg-gold-600 hover:bg-gold-500 text-slate-900 px-6 py-2 rounded-lg font-semibold text-sm transition-colors disabled:opacity-50 flex items-center gap-2"
              >
                {analyzing ? 'Processing...' : <><Search size={16} /> Analyze</>}
              </button>
            </div>
          </div>

          {/* Results Area */}
          <div className="flex-1 bg-slate-900/50 rounded-lg border border-slate-700 p-4 overflow-y-auto">
            {!analysisResult && !analyzing && (
              <div className="h-full flex flex-col items-center justify-center text-slate-500 opacity-50">
                <FileText size={48} className="mb-4" />
                <p>No analysis results yet.</p>
              </div>
            )}

            {analyzing && (
               <div className="h-full flex flex-col items-center justify-center text-gold-500 animate-pulse">
                 <BrainCircuit size={48} className="mb-4" />
                 <p>AI is reading and cross-referencing...</p>
               </div>
            )}

            {analysisResult && (
              <div className="space-y-6 animate-fadeIn">
                <div>
                  <h4 className="flex items-center gap-2 text-gold-500 font-semibold mb-2">
                    <Eye size={18} />
                    Summary
                  </h4>
                  <p className="text-slate-300 text-sm leading-relaxed bg-slate-800 p-3 rounded border border-slate-700">
                    {analysisResult.summary}
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <h4 className="flex items-center gap-2 text-blue-400 font-semibold mb-2">
                      <CheckCircle size={18} />
                      Key Entities
                    </h4>
                    <ul className="bg-slate-800 p-3 rounded border border-slate-700 space-y-1">
                      {analysisResult.entities?.map((ent: string, i: number) => (
                        <li key={i} className="text-xs text-slate-300 px-2 py-1 bg-slate-700/50 rounded inline-block mr-2 mb-1">
                          {ent}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <h4 className="flex items-center gap-2 text-red-400 font-semibold mb-2">
                      <AlertTriangle size={18} />
                      Risks & Contradictions
                    </h4>
                    <ul className="bg-slate-800 p-3 rounded border border-slate-700 space-y-2">
                      {analysisResult.risks?.map((risk: string, i: number) => (
                        <li key={i} className="text-sm text-slate-300 flex items-start gap-2">
                          <span className="text-red-500 mt-1">•</span>
                          {risk}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* New Case Modal */}
      {showNewCaseModal && (
        <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-700 rounded-xl p-6 w-full max-w-md shadow-2xl">
             <div className="flex justify-between items-center mb-4">
               <h3 className="text-xl font-bold text-white">Add New Case</h3>
               <button onClick={() => setShowNewCaseModal(false)} className="text-slate-400 hover:text-white"><X size={24} /></button>
             </div>
             <form onSubmit={handleCreateCase} className="space-y-4">
                <div>
                  <label className="block text-sm text-slate-400 mb-1">Case Title</label>
                  <input 
                    required
                    type="text" 
                    className="w-full bg-slate-800 border border-slate-700 rounded p-2 text-white focus:border-gold-500 outline-none" 
                    value={newCaseData.title}
                    onChange={e => setNewCaseData({...newCaseData, title: e.target.value})}
                  />
                </div>
                <div>
                  <label className="block text-sm text-slate-400 mb-1">Client Name</label>
                  <input 
                    required
                    type="text" 
                    className="w-full bg-slate-800 border border-slate-700 rounded p-2 text-white focus:border-gold-500 outline-none"
                    value={newCaseData.client}
                    onChange={e => setNewCaseData({...newCaseData, client: e.target.value})}
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                   <div>
                      <label className="block text-sm text-slate-400 mb-1">Opposing Counsel</label>
                      <input 
                        type="text" 
                        className="w-full bg-slate-800 border border-slate-700 rounded p-2 text-white focus:border-gold-500 outline-none"
                        value={newCaseData.opposingCounsel}
                        onChange={e => setNewCaseData({...newCaseData, opposingCounsel: e.target.value})}
                      />
                   </div>
                   <div>
                      <label className="block text-sm text-slate-400 mb-1">Judge</label>
                      <input 
                        type="text" 
                        className="w-full bg-slate-800 border border-slate-700 rounded p-2 text-white focus:border-gold-500 outline-none"
                        value={newCaseData.judge}
                        onChange={e => setNewCaseData({...newCaseData, judge: e.target.value})}
                      />
                   </div>
                </div>
                <div>
                  <label className="block text-sm text-slate-400 mb-1">Case Summary / Context</label>
                  <textarea 
                    required
                    rows={3}
                    className="w-full bg-slate-800 border border-slate-700 rounded p-2 text-white text-sm focus:border-gold-500 outline-none mb-3"
                    placeholder="Briefly describe the charges or civil complaint..."
                    value={newCaseData.summary}
                    onChange={e => setNewCaseData({...newCaseData, summary: e.target.value})}
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm text-slate-400 mb-1">Case Type</label>
                    <select
                      className="w-full bg-slate-800 border border-slate-700 rounded p-2 text-white focus:border-gold-500 outline-none text-sm"
                      value={newCaseData.caseType}
                      onChange={e => {
                        const ct = e.target.value;
                        const mapping: Record<string, string> = {
                          'Criminal Law': 'criminal-defense',
                          'Personal Injury': 'personal-injury',
                          'Family Law': 'family-law',
                          'Immigration Law': 'immigration',
                          'IP / Patent Law': 'intellectual-property',
                          'Corporate / Business Law': 'corporate',
                          'Employment / Labor Law': 'employment',
                          'Real Estate Law': 'real-estate',
                          'Bankruptcy / Insolvency': 'bankruptcy',
                          'Civil Litigation': 'civil-litigation',
                          'Estate Planning & Probate': 'estate-planning',
                          'Tax Law': 'tax-law',
                          'VA Disability & Veterans Benefits': 'veterans-benefits'
                        };
                        setNewCaseData({
                          ...newCaseData,
                          caseType: ct,
                          assignedSpecialistId: mapping[ct] || 'criminal-defense'
                        });
                      }}
                    >
                      <option value="Criminal Law">Criminal Law</option>
                      <option value="Personal Injury">Personal Injury</option>
                      <option value="Family Law">Family Law</option>
                      <option value="Immigration Law">Immigration Law</option>
                      <option value="IP / Patent Law">IP / Patent Law</option>
                      <option value="Corporate / Business Law">Corporate / Business Law</option>
                      <option value="Employment / Labor Law">Employment / Labor Law</option>
                      <option value="Real Estate Law">Real Estate Law</option>
                      <option value="Bankruptcy / Insolvency">Bankruptcy / Insolvency</option>
                      <option value="Civil Litigation">Civil Litigation</option>
                      <option value="Estate Planning & Probate">Estate Planning & Probate</option>
                      <option value="Tax Law">Tax Law</option>
                      <option value="VA Disability & Veterans Benefits">VA Disability & Veterans Benefits</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm text-slate-400 mb-1">Assigned Attorney</label>
                    <select
                      className="w-full bg-slate-800 border border-slate-700 rounded p-2 text-white focus:border-gold-500 outline-none text-sm"
                      value={newCaseData.assignedSpecialistId}
                      onChange={e => setNewCaseData({...newCaseData, assignedSpecialistId: e.target.value})}
                    >
                      {LEGAL_SPECIALISTS.map(s => (
                        <option key={s.id} value={s.id}>{s.name} ({s.practiceArea})</option>
                      ))}
                    </select>
                  </div>
                </div>
                <button 
                  type="submit"
                  className="w-full bg-gold-600 hover:bg-gold-500 text-slate-900 font-bold py-3 rounded-lg mt-2"
                >
                  Create Case
                </button>
             </form>
          </div>
        </div>
      )}

      {/* Library (Mock Cases) Modal */}
      {showLibraryModal && (
        <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
           <div className="bg-slate-900 border border-slate-700 rounded-xl p-6 w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl">
              <div className="flex justify-between items-center mb-6 flex-shrink-0">
                <div>
                  <h3 className="text-2xl font-bold font-serif text-white flex items-center gap-3">
                    <Library className="text-gold-500" /> Practice Library
                  </h3>
                  <p className="text-slate-400 text-sm mt-1">Select a scenario to practice with if you don't have real case data.</p>
                </div>
                <button onClick={() => setShowLibraryModal(false)} className="text-slate-400 hover:text-white"><X size={24} /></button>
              </div>
              
              <div className="overflow-y-auto custom-scrollbar pr-2 space-y-8 flex-1">
                 {MOCK_CASE_TEMPLATES.map((section, idx) => (
                    <div key={idx}>
                       <h4 className="text-lg font-bold text-white mb-3 sticky top-0 bg-slate-900 py-2 border-b border-slate-800 z-10">
                         {section.category}
                       </h4>
                       <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                          {section.cases.map((templateCase) => (
                             <button 
                               key={templateCase.id}
                               onClick={() => handleLoadTemplate(templateCase)}
                               className="bg-slate-800 hover:bg-slate-700 border border-slate-700 hover:border-gold-500/50 rounded-lg p-4 text-left transition-all group"
                             >
                                <div className="flex justify-between items-start mb-2">
                                   <span className="text-xs font-bold text-gold-500 uppercase tracking-wider border border-gold-500/30 px-2 py-0.5 rounded">
                                      {templateCase.status}
                                   </span>
                                </div>
                                <h5 className="font-bold text-white text-lg mb-1 group-hover:text-gold-400 transition-colors">{templateCase.title}</h5>
                                <p className="text-xs text-slate-400 mb-3 line-clamp-1">vs. {templateCase.opposingCounsel}</p>
                                <p className="text-sm text-slate-300 line-clamp-3 leading-relaxed">
                                   {templateCase.summary}
                                </p>
                             </button>
                          ))}
                       </div>
                    </div>
                 ))}
              </div>
           </div>
        </div>
      )}
      </div>
    </div>
  );
};

export default CaseManager;

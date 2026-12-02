import React, { useMemo, useState } from 'react';
import { GitBranch, GitCommit, Lock, RotateCcw } from 'lucide-react';
import { getCopy } from '../data/i18n';
import { CommitNode, Language } from '../types/cad';

interface VersionControlViewProps {
  language: Language;
  commits: CommitNode[];
  branches: string[];
  activeBranch: string;
  onSelectBranch: (branch: string) => void;
  onCreateBranch: (name: string) => void;
  onCommit: (message: string) => Promise<void>;
  onRestoreCommit: (commit: CommitNode) => void;
  isVaultReady: boolean;
}

interface DiffLine {
  type: 'same' | 'add' | 'del';
  text: string;
}

function computeLineDiff(oldCode: string, newCode: string): DiffLine[] {
  const a = oldCode.split('\n');
  const b = newCode.split('\n');
  const lines: DiffLine[] = [];
  const maxLen = Math.max(a.length, b.length);
  let i = 0;
  let j = 0;

  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ type: 'same', text: a[i] });
      i++;
      j++;
    } else if (j < b.length && (i >= a.length || (b[j + 1] === a[i] && i < maxLen))) {
      lines.push({ type: 'add', text: b[j] });
      j++;
    } else if (i < a.length && (j >= b.length || a[i + 1] === b[j])) {
      lines.push({ type: 'del', text: a[i] });
      i++;
    } else {
      if (i < a.length) {
        lines.push({ type: 'del', text: a[i] });
        i++;
      }
      if (j < b.length) {
        lines.push({ type: 'add', text: b[j] });
        j++;
      }
    }
  }
  return lines;
}

export const VersionControlView: React.FC<VersionControlViewProps> = ({
  language,
  commits,
  branches,
  activeBranch,
  onSelectBranch,
  onCreateBranch,
  onCommit,
  onRestoreCommit,
  isVaultReady,
}) => {
  const t = getCopy(language).versions;
  const [commitMsg, setCommitMsg] = useState('');
  const [newBranchName, setNewBranchName] = useState('');
  const [committing, setCommitting] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compareId, setCompareId] = useState<string | null>(null);

  const branchCommits = useMemo(() => {
    return commits.filter((c) => c.branch === activeBranch).slice().reverse();
  }, [commits, activeBranch]);

  const activeCommit = useMemo(() => {
    if (selectedId) {
      return commits.find((c) => c.commitId === selectedId) || branchCommits[0] || null;
    }
    return branchCommits[0] || null;
  }, [commits, branchCommits, selectedId]);

  const baseCommit = useMemo(() => {
    if (!activeCommit) return null;
    if (compareId) {
      return commits.find((c) => c.commitId === compareId) || null;
    }
    if (activeCommit.parentId) {
      return commits.find((c) => c.commitId === activeCommit.parentId) || null;
    }
    return null;
  }, [commits, activeCommit, compareId]);

  const diffLines = useMemo(() => {
    if (!activeCommit) return [];
    return computeLineDiff(baseCommit ? baseCommit.code : '', activeCommit.code);
  }, [activeCommit, baseCommit]);

  const handleCommitSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commitMsg.trim() || committing) return;
    setCommitting(true);
    try {
      await onCommit(commitMsg.trim());
      setCommitMsg('');
    } finally {
      setCommitting(false);
    }
  };

  const handleBranchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newBranchName.trim().replace(/[^a-zA-Z0-9_-]/g, '-');
    if (!clean) return;
    onCreateBranch(clean);
    setNewBranchName('');
  };

  return (
    <div className="h-full overflow-y-auto bg-[#0B0F14] p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#222B38] pb-4">
        <div>
          <h1 className="text-2xl font-semibold text-white tracking-tight">{t.title}</h1>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">{t.subtitle}</p>
        </div>
        <div className="flex items-center gap-2 text-xs font-mono text-emerald-400">
          <Lock className="w-3.5 h-3.5" />
          <span>{isVaultReady ? 'AES-256-GCM E2EE' : 'Vault Locked'}</span>
        </div>
      </div>

      {/* Commit & Branch Action Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <form
          onSubmit={handleCommitSubmit}
          className="lg:col-span-2 flex flex-col sm:flex-row gap-2 bg-[#131922] border border-[#222B38] rounded-lg p-3"
        >
          <input
            type="text"
            value={commitMsg}
            onChange={(e) => setCommitMsg(e.target.value)}
            placeholder={t.commitPlaceholder}
            className="flex-1 bg-[#0B0F14] border border-[#222B38] rounded-md px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
          />
          <button
            type="submit"
            disabled={!commitMsg.trim() || committing}
            className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center justify-center gap-1.5"
          >
            <GitCommit className="w-4 h-4" />
            <span>{t.commitBtn}</span>
          </button>
        </form>

        <form
          onSubmit={handleBranchSubmit}
          className="flex gap-2 bg-[#131922] border border-[#222B38] rounded-lg p-3"
        >
          <select
            value={activeBranch}
            onChange={(e) => onSelectBranch(e.target.value)}
            className="bg-[#0B0F14] border border-[#222B38] rounded-md px-2.5 py-2 text-xs font-mono text-white focus:outline-none focus:border-amber-500"
          >
            {branches.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={newBranchName}
            onChange={(e) => setNewBranchName(e.target.value)}
            placeholder={t.branchNew}
            className="flex-1 min-w-0 bg-[#0B0F14] border border-[#222B38] rounded-md px-2.5 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
          />
          <button
            type="submit"
            disabled={!newBranchName.trim()}
            className="px-3 py-2 bg-[#1E2734] hover:bg-[#273344] disabled:opacity-40 text-slate-200 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1"
          >
            <GitBranch className="w-3.5 h-3.5" />
            <span>{t.createBranchBtn}</span>
          </button>
        </form>
      </div>

      {/* Main Timeline + Diff Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Timeline */}
        <div className="lg:col-span-5 border border-[#222B38] rounded-lg bg-[#131922] overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-[#222B38] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">{t.historyTitle}</h2>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              {branchCommits.length} commits · {activeBranch}
            </span>
          </div>

          {branchCommits.length === 0 ? (
            <div className="p-6 text-sm text-slate-400">{t.emptyHistory}</div>
          ) : (
            <div className="divide-y divide-[#222B38] max-h-[540px] overflow-y-auto">
              {branchCommits.map((c, idx) => {
                const isSelected = activeCommit?.commitId === c.commitId;
                const prev = branchCommits[idx + 1];
                const volDelta = prev ? (c.volumeMm3 - prev.volumeMm3) / 1000 : 0;
                return (
                  <div
                    key={c.commitId}
                    onClick={() => {
                      setSelectedId(c.commitId);
                      setCompareId(null);
                    }}
                    className={`p-3.5 cursor-pointer transition-colors ${
                      isSelected ? 'bg-amber-500/10' : 'hover:bg-[#19212D]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-sm font-medium text-white leading-snug">{c.message}</div>
                      <span className="font-mono text-[11px] text-amber-400 shrink-0">
                        {c.commitId.slice(0, 7)}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
                      <span className="font-sans text-slate-300">{c.author}</span>
                      <span>·</span>
                      <span>{new Date(c.timestamp).toLocaleString()}</span>
                      <span>·</span>
                      <span>{(c.volumeMm3 / 1000).toFixed(2)} cm³</span>
                      {prev && Math.abs(volDelta) > 0.01 && (
                        <>
                          <span>·</span>
                          <span className={volDelta >= 0 ? 'text-emerald-400' : 'text-sky-400'}>
                            {volDelta >= 0 ? '+' : ''}
                            {volDelta.toFixed(2)} cm³
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Diff Inspector */}
        <div className="lg:col-span-7 border border-[#222B38] rounded-lg bg-[#131922] overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-[#222B38] flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-white">{t.diffTitle}</h2>
            {activeCommit && (
              <div className="flex items-center gap-2">
                <select
                  value={compareId || activeCommit.parentId || ''}
                  onChange={(e) => setCompareId(e.target.value || null)}
                  className="bg-[#0B0F14] border border-[#222B38] rounded-md px-2 py-1 text-xs font-mono text-slate-300"
                >
                  <option value="">Initial Empty</option>
                  {commits
                    .filter((c) => c.commitId !== activeCommit.commitId)
                    .map((c) => (
                      <option key={c.commitId} value={c.commitId}>
                        vs {c.commitId.slice(0, 7)} ({c.branch})
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  onClick={() => onRestoreCommit(activeCommit)}
                  className="px-3 py-1 bg-[#1E2734] hover:bg-amber-500 hover:text-slate-950 text-slate-200 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{t.restoreBtn}</span>
                </button>
              </div>
            )}
          </div>

          {!activeCommit ? (
            <div className="p-6 text-sm text-slate-400">{t.selectCompare}</div>
          ) : (
            <div className="p-4 overflow-auto max-h-[540px] bg-[#0B0F14] font-mono text-xs leading-relaxed">
              {diffLines.map((line, i) => (
                <div
                  key={i}
                  className={`px-2 py-0.5 whitespace-pre ${
                    line.type === 'add'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : line.type === 'del'
                      ? 'bg-red-500/15 text-red-300'
                      : 'text-slate-400'
                  }`}
                >
                  <span className="inline-block w-5 select-none opacity-60">
                    {line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}
                  </span>
                  {line.text}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Code2,
  Download,
  GitBranch,
  Layers,
  Lock,
  Play,
  RotateCcw,
  Sliders,
} from 'lucide-react';
import { evaluateCadQueryScript, updateCodeParameter } from './cad/cadqueryEngine';
import { analyzeDfmAndMass } from './cad/dfmAnalyzer';
import { AnalysisDashboard } from './components/AnalysisDashboard';
import { CadViewport3D } from './components/CadViewport3D';
import { DocsView } from './components/DocsView';
import { ExportModal } from './components/ExportModal';
import { ExternalEventRow, PeerInfo, SyncAndApiView, WebhookLogRow } from './components/SyncAndApiView';
import { VersionControlView } from './components/VersionControlView';
import { getCopy } from './data/i18n';
import { ENGINEERING_MATERIALS, getMaterialById } from './data/materials';
import { STARTER_TEMPLATES } from './data/templates';
import {
  computeKeyFingerprint,
  decryptCommitEnvelope,
  encryptCommitEnvelope,
  loadEncryptedEnvelopesLocal,
  saveEncryptedEnvelopeLocal,
  sha256Hex,
} from './crypto/e2eeVault';
import {
  CadEvaluationResult,
  CommitNode,
  EncryptedEnvelope,
  Language,
  ViewportRenderMode,
  WorkspaceTab,
} from './types/cad';

export default function App() {
  const [language, setLanguage] = useState<Language>('id');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('studio');
  const [studioPanelTab, setStudioPanelTab] = useState<'params' | 'code' | 'features'>('params');

  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(STARTER_TEMPLATES[0].id);
  const [code, setCode] = useState<string>(STARTER_TEMPLATES[0].code);
  const [activeMaterialId, setActiveMaterialId] = useState<string>(
    STARTER_TEMPLATES[0].recommendedMaterialId,
  );
  const [renderMode, setRenderMode] = useState<ViewportRenderMode>('pbr');
  const [exportOpen, setExportOpen] = useState(false);

  // CAD Evaluation State
  const [evalResult, setEvalResult] = useState<CadEvaluationResult>(() =>
    evaluateCadQueryScript(STARTER_TEMPLATES[0].code),
  );
  const prevGeomRef = useRef(evalResult.geometry);

  // Version Control & E2EE State
  const [passphrase, setPassphrase] = useState<string>('studiocad-e2ee-default');
  const [keyFingerprint, setKeyFingerprint] = useState<string>('');
  const [roomId, setRoomId] = useState<string>('engineering-alpha');
  const [memberName, setMemberName] = useState<string>('Lead Engineer');
  const [roomToken, setRoomToken] = useState<string>('');
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [commits, setCommits] = useState<CommitNode[]>([]);
  const [branches, setBranches] = useState<string[]>(['main']);
  const [activeBranch, setActiveBranch] = useState<string>('main');
  const [webhookLogs, setWebhookLogs] = useState<WebhookLogRow[]>([]);
  const [externalEvents, setExternalEvents] = useState<ExternalEventRow[]>([]);
  const [capabilities, setCapabilities] = useState<{
    builtInKernel: string;
    nativeCadQuery: { available: boolean; version: string | null };
  } | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const clientIdRef = useRef<string>(Math.random().toString(36).slice(2, 8));

  const t = getCopy(language);
  const activeMaterial = useMemo(() => getMaterialById(activeMaterialId), [activeMaterialId]);

  const dfm = useMemo(
    () => analyzeDfmAndMass(evalResult, activeMaterial),
    [evalResult, activeMaterial],
  );

  // Compile CadQuery script with cleanup of old BufferGeometry
  const compileScript = useCallback((source: string) => {
    const res = evaluateCadQueryScript(source);
    if (prevGeomRef.current && prevGeomRef.current !== res.geometry) {
      prevGeomRef.current.dispose();
    }
    prevGeomRef.current = res.geometry;
    setEvalResult(res);
  }, []);

  // Debounced auto-compile when code changes
  useEffect(() => {
    const timer = window.setTimeout(() => {
      compileScript(code);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [code, compileScript]);

  // Compute key fingerprint & load local IndexedDB encrypted commits
  const refreshLocalVault = useCallback(
    async (targetRoom: string, pass: string) => {
      const fp = await computeKeyFingerprint(pass);
      setKeyFingerprint(fp);
      const envelopes = await loadEncryptedEnvelopesLocal(targetRoom);
      const decrypted: CommitNode[] = [];
      const branchSet = new Set<string>(['main']);

      for (const env of envelopes) {
        try {
          const node = await decryptCommitEnvelope(env, pass);
          decrypted.push(node);
          branchSet.add(node.branch);
        } catch {
          // Skip envelopes encrypted with a different passphrase
        }
      }
      setCommits(decrypted);
      setBranches(Array.from(branchSet));
    },
    [],
  );

  useEffect(() => {
    refreshLocalVault(roomId, passphrase).catch(() => {});
  }, [roomId, passphrase, refreshLocalVault]);

  // Fetch capabilities once
  useEffect(() => {
    fetch('/api/cad/capabilities')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setCapabilities(data);
      })
      .catch(() => {});
  }, []);

  // Connect to room session & WebSocket relay
  const connectToRoom = useCallback(
    async (targetRoom: string, targetMember: string) => {
      const res = await fetch('/api/rooms/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: targetRoom, memberName: targetMember }),
      });
      if (!res.ok) {
        setSyncMessage('Failed to join room');
        return;
      }
      const data = (await res.json()) as { roomId: string; memberName: string; token: string };
      setRoomId(data.roomId);
      setMemberName(data.memberName);
      setRoomToken(data.token);

      // Load webhook logs
      fetch(`/api/webhooks/logs/${data.roomId}`, {
        headers: { Authorization: `Bearer ${data.token}` },
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((logData) => {
          if (logData?.logs) setWebhookLogs(logData.logs);
        })
        .catch(() => {});

      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws?roomId=${encodeURIComponent(
        data.roomId,
      )}&token=${encodeURIComponent(data.token)}&clientId=${encodeURIComponent(clientIdRef.current)}`;

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        setSyncMessage(`Synced · ${data.roomId}`);
      };

      ws.onclose = () => {
        setWsConnected(false);
      };

      ws.onmessage = async (event) => {
        try {
          const msg = JSON.parse(event.data as string) as {
            type?: string;
            members?: PeerInfo[];
            envelopes?: EncryptedEnvelope[];
            envelope?: EncryptedEnvelope;
            externalEvents?: ExternalEventRow[];
            event?: ExternalEventRow;
          };

          if (msg.type === 'presence:update' && msg.members) {
            setPeers(msg.members);
          } else if (msg.type === 'vault:init') {
            if (msg.externalEvents) setExternalEvents(msg.externalEvents);
            if (msg.envelopes && msg.envelopes.length > 0) {
              for (const env of msg.envelopes) {
                await saveEncryptedEnvelopeLocal(data.roomId, env);
              }
              await refreshLocalVault(data.roomId, passphrase);
            }
          } else if (msg.type === 'vault:sync' && msg.envelope) {
            await saveEncryptedEnvelopeLocal(data.roomId, msg.envelope);
            await refreshLocalVault(data.roomId, passphrase);
            setSyncMessage(`Received E2EE commit ${msg.envelope.commitId.slice(0, 7)}`);
          } else if (msg.type === 'external:event' && msg.event) {
            setExternalEvents((prev) => [...prev.slice(-19), msg.event!]);
          }
        } catch {
          // Ignore malformed ws messages
        }
      };
    },
    [passphrase, refreshLocalVault],
  );

  // Auto-connect default collaboration room on initial mount
  useEffect(() => {
    connectToRoom('engineering-alpha', 'Lead Engineer').catch(() => {});
    return () => {
      wsRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleTemplateSelect = (templateId: string) => {
    const tpl = STARTER_TEMPLATES.find((item) => item.id === templateId);
    if (!tpl) return;
    setSelectedTemplateId(tpl.id);
    setCode(tpl.code);
    setActiveMaterialId(tpl.recommendedMaterialId);
  };

  const handleParamChange = (paramName: string, newVal: number) => {
    setCode((prev) => updateCodeParameter(prev, paramName, newVal));
  };

  const handleCreateCommit = async (message: string) => {
    const branchCommits = commits.filter((c) => c.branch === activeBranch);
    const parentId =
      branchCommits.length > 0 ? branchCommits[branchCommits.length - 1].commitId : null;
    const timestamp = new Date().toISOString();
    const commitId = await sha256Hex(`${roomId}:${activeBranch}:${parentId}:${timestamp}:${code}`);

    const node: CommitNode = {
      commitId,
      parentId,
      branch: activeBranch,
      author: memberName,
      timestamp,
      message,
      code,
      materialId: activeMaterialId,
      volumeMm3: evalResult.metrics.volumeMm3,
      boundingBoxMm: evalResult.metrics.boundingBoxMm,
      encrypted: true,
    };

    const envelope = await encryptCommitEnvelope(
      node,
      passphrase,
      evalResult.metrics.triangleCount,
    );
    await saveEncryptedEnvelopeLocal(roomId, envelope);
    setCommits((prev) => [...prev, node]);

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'vault:push', envelope }));
    } else if (roomToken) {
      await fetch(`/api/sync/${roomId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${roomToken}`,
        },
        body: JSON.stringify({ envelope }),
      });
    }
    setSyncMessage(`Committed ${commitId.slice(0, 7)}`);
  };

  const handleRestoreCommit = (commit: CommitNode) => {
    setCode(commit.code);
    setActiveMaterialId(commit.materialId);
    setActiveBranch(commit.branch);
    setActiveTab('studio');
  };

  const handleCreateBranch = (name: string) => {
    if (!branches.includes(name)) {
      setBranches((prev) => [...prev, name]);
    }
    setActiveBranch(name);
  };

  const handlePushEnvelopes = async () => {
    if (!roomToken) return;
    const localEnvelopes = await loadEncryptedEnvelopesLocal(roomId);
    for (const env of localEnvelopes) {
      await fetch(`/api/sync/${roomId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${roomToken}`,
        },
        body: JSON.stringify({ envelope: env }),
      });
    }
    setSyncMessage(`Pushed ${localEnvelopes.length} E2EE envelopes`);
  };

  const handlePullEnvelopes = async () => {
    if (!roomToken) return;
    const res = await fetch(`/api/sync/${roomId}`, {
      headers: { Authorization: `Bearer ${roomToken}` },
    });
    if (!res.ok) return;
    const data = (await res.json()) as {
      envelopes: EncryptedEnvelope[];
      externalEvents?: ExternalEventRow[];
    };
    for (const env of data.envelopes || []) {
      await saveEncryptedEnvelopeLocal(roomId, env);
    }
    if (data.externalEvents) setExternalEvents(data.externalEvents);
    await refreshLocalVault(roomId, passphrase);
    setSyncMessage(`Pulled ${data.envelopes?.length ?? 0} E2EE envelopes`);
  };

  const handleDispatchWebhook = async (targetUrl: string, secret: string) => {
    if (!roomToken) return;
    const res = await fetch('/api/webhooks/dispatch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${roomToken}`,
      },
      body: JSON.stringify({
        targetUrl,
        webhookSecret: secret,
        event: 'cad.revision.analyzed',
        payload: {
          templateId: selectedTemplateId,
          branch: activeBranch,
          material: activeMaterial.name,
          volumeMm3: evalResult.metrics.volumeMm3,
          massGrams: dfm.massGrams,
          boundingBoxMm: evalResult.metrics.boundingBoxMm,
          overhangPercent: dfm.additive.overhangPercent,
          cncBuyToFly: dfm.cnc.buyToFlyRatio,
        },
      }),
    });
    const data = (await res.json()) as { receipt?: WebhookLogRow; error?: string };
    if (data.receipt) {
      setWebhookLogs((prev) => [data.receipt!, ...prev]);
      setSyncMessage(`Webhook ${data.receipt.ok ? 'OK' : 'Failed'} (${data.receipt.statusCode ?? 'ERR'})`);
    } else if (data.error) {
      setSyncMessage(data.error);
    }
  };

  const activeTemplate = STARTER_TEMPLATES.find((item) => item.id === selectedTemplateId) || STARTER_TEMPLATES[0];

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#0B0F14] text-[#E6EDF5]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="h-14 shrink-0 px-6 border-b border-[#222B38] bg-[#0B0F14] flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <a
          href="#studio"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('studio');
          }}
          className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          StudioCAD
        </a>

        {/* Zone 2: 5 Single-Line Text Navigation Links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
          {(
            [
              { id: 'studio', label: t.nav.studio },
              { id: 'analysis', label: t.nav.analysis },
              { id: 'versions', label: t.nav.versions },
              { id: 'sync', label: t.nav.sync },
              { id: 'docs', label: t.nav.docs },
            ] as const
          ).map((navItem) => {
            const active = activeTab === navItem.id;
            return (
              <button
                key={navItem.id}
                type="button"
                onClick={() => setActiveTab(navItem.id)}
                className={`py-4 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-amber-500 text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                {navItem.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 Primary Action Button */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-500 hover:bg-amber-400 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t.nav.exportCta}</span>
          </button>
        </div>
      </header>

      {/* Workspace Sub-Toolbar (Template, Material, Room/Branch metadata, ID/EN switcher) */}
      <div className="shrink-0 px-6 py-2 border-b border-[#222B38] bg-[#131922] flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          {/* Mobile Nav Fallback */}
          <div className="flex md:hidden items-center gap-1">
            {(
              [
                { id: 'studio', label: t.nav.studio },
                { id: 'analysis', label: t.nav.analysis },
                { id: 'versions', label: t.nav.versions },
                { id: 'sync', label: t.nav.sync },
                { id: 'docs', label: t.nav.docs },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`px-2 py-1 rounded-sm whitespace-nowrap ${
                  activeTab === item.id ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-400'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-2 text-slate-400">
            <span className="whitespace-nowrap">{t.subbar.templateLabel}</span>
            <select
              value={selectedTemplateId}
              onChange={(e) => handleTemplateSelect(e.target.value)}
              className="bg-[#0B0F14] border border-[#222B38] rounded-sm px-2.5 py-1 text-xs text-white focus:outline-none focus:border-amber-500"
            >
              {STARTER_TEMPLATES.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {language === 'id' ? tpl.nameId : tpl.nameEn}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2 text-slate-400">
            <span className="whitespace-nowrap">{t.studio.material}</span>
            <select
              value={activeMaterialId}
              onChange={(e) => setActiveMaterialId(e.target.value)}
              className="bg-[#0B0F14] border border-[#222B38] rounded-sm px-2.5 py-1 text-xs text-white focus:outline-none focus:border-amber-500"
            >
              {ENGINEERING_MATERIALS.map((mat) => (
                <option key={mat.id} value={mat.id}>
                  {mat.name} ({mat.densityGcm3} g/cm³)
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Clean Unboxed Metadata + Bilingual Switcher */}
        <div className="flex items-center gap-4">
          <div className="hidden lg:flex items-center gap-2 font-mono text-slate-400">
            <span className="flex items-center gap-1 text-slate-300">
              <GitBranch className="w-3.5 h-3.5 text-amber-400" />
              {activeBranch}
            </span>
            <span>·</span>
            <span>
              {t.subbar.roomLabel}: {roomId}
            </span>
            <span>·</span>
            <button
              type="button"
              onClick={() => setActiveTab('sync')}
              className="flex items-center gap-1 text-emerald-400 hover:text-emerald-300 transition-colors"
            >
              <Lock className="w-3 h-3" />
              <span>{keyFingerprint ? t.subbar.vaultUnlocked : t.subbar.vaultLocked}</span>
            </button>
          </div>

          {/* Bilingual ID / EN Toggle */}
          <div className="flex items-center bg-[#0B0F14] border border-[#222B38] rounded-sm p-0.5">
            <button
              type="button"
              onClick={() => setLanguage('id')}
              className={`px-2 py-0.5 text-[11px] font-mono rounded-xs transition-colors ${
                language === 'id' ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-white'
              }`}
            >
              ID
            </button>
            <button
              type="button"
              onClick={() => setLanguage('en')}
              className={`px-2 py-0.5 text-[11px] font-mono rounded-xs transition-colors ${
                language === 'en' ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-white'
              }`}
            >
              EN
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Viewport */}
      <main className="flex-1 min-h-0 overflow-hidden">
        {activeTab === 'studio' && (
          <div className="h-full flex flex-col lg:flex-row">
            {/* Left Workbench: Parameters / CadQuery Script / Feature Tree */}
            <aside className="lg:w-[390px] xl:w-[420px] shrink-0 h-[42vh] lg:h-full border-b lg:border-b-0 lg:border-r border-[#222B38] bg-[#131922] flex flex-col">
              {/* Workbench Tabs */}
              <div className="shrink-0 flex items-center justify-between px-3 py-2 border-b border-[#222B38]">
                <div className="flex items-center gap-1 bg-[#0B0F14] p-0.5 rounded-md border border-[#222B38]">
                  <button
                    type="button"
                    onClick={() => setStudioPanelTab('params')}
                    className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                      studioPanelTab === 'params'
                        ? 'bg-[#1E2734] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Sliders className="w-3.5 h-3.5 text-amber-400" />
                    <span>{t.studio.paramsTab}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStudioPanelTab('code')}
                    className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                      studioPanelTab === 'code'
                        ? 'bg-[#1E2734] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Code2 className="w-3.5 h-3.5 text-sky-400" />
                    <span>{t.studio.codeTab}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStudioPanelTab('features')}
                    className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                      studioPanelTab === 'features'
                        ? 'bg-[#1E2734] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5 text-emerald-400" />
                    <span>{t.studio.featuresTab}</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => compileScript(code)}
                  title={t.studio.compileBtn}
                  className="p-1.5 text-amber-400 hover:text-amber-300 hover:bg-[#1E2734] rounded-sm transition-colors"
                >
                  <Play className="w-4 h-4" />
                </button>
              </div>

              {/* Error Banner if CadQuery Parse Fails */}
              {!evalResult.success && evalResult.error && (
                <div className="shrink-0 px-3 py-2 bg-red-500/15 border-b border-red-500/30 text-xs text-red-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span className="font-mono">
                    {evalResult.errorLine ? `L${evalResult.errorLine}: ` : ''}
                    {evalResult.error}
                  </span>
                </div>
              )}

              {/* Panel Body */}
              <div className="flex-1 min-h-0 overflow-y-auto">
                {studioPanelTab === 'params' && (
                  <div className="p-4 space-y-4">
                    <p className="text-xs text-slate-400">{t.studio.liveSyncNote}</p>
                    {evalResult.parameters.length === 0 ? (
                      <div className="text-xs text-slate-500 bg-[#0B0F14] border border-[#222B38] rounded-md p-3">
                        {t.studio.noParams}
                      </div>
                    ) : (
                      <div className="space-y-3.5">
                        {evalResult.parameters.map((p) => (
                          <div key={p.name} className="space-y-1.5 pb-3 border-b border-[#222B38]/70 last:border-b-0">
                            <div className="flex items-center justify-between gap-2">
                              <label
                                htmlFor={`param-${p.name}`}
                                className="text-xs font-mono font-medium text-slate-200"
                              >
                                {p.name}
                              </label>
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="number"
                                  value={p.value}
                                  min={p.min}
                                  max={p.max}
                                  step={p.step}
                                  onChange={(e) => {
                                    const num = parseFloat(e.target.value);
                                    if (!Number.isNaN(num)) handleParamChange(p.name, num);
                                  }}
                                  className="w-20 bg-[#0B0F14] border border-[#222B38] rounded-sm px-2 py-0.5 text-right text-xs font-mono tabular-nums text-amber-400 focus:outline-none focus:border-amber-500"
                                />
                                <span className="text-[11px] font-mono text-slate-500 w-7">
                                  {p.unit}
                                </span>
                              </div>
                            </div>
                            <input
                              id={`param-${p.name}`}
                              type="range"
                              min={p.min}
                              max={p.max}
                              step={p.step}
                              value={p.value}
                              onChange={(e) => handleParamChange(p.name, parseFloat(e.target.value))}
                              className="w-full accent-amber-500 cursor-pointer"
                            />
                            <div className="flex justify-between text-[10px] font-mono tabular-nums text-slate-500">
                              <span>{p.min} {p.unit}</span>
                              <span>{p.max} {p.unit}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {studioPanelTab === 'code' && (
                  <div className="h-full flex flex-col">
                    <div className="px-3 py-2 border-b border-[#222B38] bg-[#0B0F14] flex items-center justify-between text-xs">
                      <span className="font-mono text-slate-400">main.py · CadQuery</span>
                      <button
                        type="button"
                        onClick={() => setCode(activeTemplate.code)}
                        className="flex items-center gap-1 text-slate-400 hover:text-white transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{t.studio.resetTemplate}</span>
                      </button>
                    </div>
                    <textarea
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      spellCheck={false}
                      className="flex-1 w-full bg-[#0B0F14] p-3.5 text-xs font-mono text-slate-200 leading-relaxed resize-none focus:outline-none"
                    />
                  </div>
                )}

                {studioPanelTab === 'features' && (
                  <div className="divide-y divide-[#222B38]">
                    {evalResult.features.map((feat, idx) => (
                      <div key={feat.id} className="px-4 py-2.5 flex items-start justify-between gap-3">
                        <div>
                          <div className="text-xs font-mono font-medium text-white">
                            {String(idx + 1).padStart(2, '0')}. {feat.label}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">{feat.details}</div>
                        </div>
                        <span className="text-[11px] font-mono text-slate-500">{feat.type}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </aside>

            {/* Center 3D Viewport */}
            <section className="flex-1 min-w-0 h-full">
              <CadViewport3D
                evalResult={evalResult}
                material={activeMaterial}
                language={language}
                renderMode={renderMode}
                onRenderModeChange={setRenderMode}
              />
            </section>

            {/* Right Live Spec Inspector */}
            <aside className="hidden xl:flex xl:w-[270px] shrink-0 border-l border-[#222B38] bg-[#131922] flex-col justify-between overflow-y-auto">
              <div className="p-4 space-y-5">
                <div className="border-b border-[#222B38] pb-2.5">
                  <h2 className="text-sm font-semibold text-white">{t.studio.metricsTitle}</h2>
                </div>

                <dl className="space-y-3 text-xs">
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">{t.studio.mass}</dt>
                    <dd className="font-mono tabular-nums text-amber-400 font-semibold">
                      {dfm.massGrams.toLocaleString()} g
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">{t.studio.volume}</dt>
                    <dd className="font-mono tabular-nums text-slate-100">
                      {(evalResult.metrics.volumeMm3 / 1000).toFixed(2)} cm³
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">{t.studio.area}</dt>
                    <dd className="font-mono tabular-nums text-slate-100">
                      {(evalResult.metrics.surfaceAreaMm2 / 100).toFixed(1)} cm²
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">{t.studio.bbox}</dt>
                    <dd className="font-mono tabular-nums text-slate-100 text-right">
                      {evalResult.metrics.boundingBoxMm.join(' × ')} mm
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">{t.studio.triangles}</dt>
                    <dd className="font-mono tabular-nums text-slate-100">
                      {evalResult.metrics.triangleCount.toLocaleString()}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">{t.studio.watertight}</dt>
                    <dd
                      className={`font-mono ${
                        evalResult.metrics.watertightEstimate ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      {evalResult.metrics.watertightEstimate ? t.studio.yes : t.studio.no}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">{t.studio.compileTime}</dt>
                    <dd className="font-mono tabular-nums text-slate-300">
                      {evalResult.metrics.compileTimeMs} ms
                    </dd>
                  </div>
                </dl>

                {/* Quick DFM Summary */}
                <div className="pt-4 border-t border-[#222B38] space-y-2.5 text-xs">
                  <div className="font-medium text-slate-300">DFM Snapshot</div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Overhang &gt;45°</span>
                    <span
                      className={`font-mono tabular-nums ${
                        dfm.additive.overhangPercent > 14 ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                    >
                      {dfm.additive.overhangPercent}%
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">CNC Buy-to-Fly</span>
                    <span className="font-mono tabular-nums text-sky-400">
                      {dfm.cnc.buyToFlyRatio}x
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('analysis')}
                    className="w-full mt-2 py-1.5 px-3 bg-[#0B0F14] hover:bg-[#1E2734] border border-[#222B38] rounded-sm text-xs text-slate-200 transition-colors"
                  >
                    {t.nav.analysis} →
                  </button>
                </div>
              </div>

              <div className="p-4 border-t border-[#222B38] text-[11px] font-mono text-slate-500">
                CoM: ({evalResult.metrics.centerOfMassMm.join(', ')}) mm
              </div>
            </aside>
          </div>
        )}

        {activeTab === 'analysis' && (
          <AnalysisDashboard
            evalResult={evalResult}
            dfm={dfm}
            language={language}
            activeMaterialId={activeMaterialId}
            onSelectMaterial={setActiveMaterialId}
          />
        )}

        {activeTab === 'versions' && (
          <VersionControlView
            language={language}
            commits={commits}
            branches={branches}
            activeBranch={activeBranch}
            onSelectBranch={setActiveBranch}
            onCreateBranch={handleCreateBranch}
            onCommit={handleCreateCommit}
            onRestoreCommit={handleRestoreCommit}
            isVaultReady={Boolean(keyFingerprint)}
          />
        )}

        {activeTab === 'sync' && (
          <SyncAndApiView
            language={language}
            passphrase={passphrase}
            keyFingerprint={keyFingerprint}
            onUpdatePassphrase={async (newPass) => {
              setPassphrase(newPass);
              await refreshLocalVault(roomId, newPass);
            }}
            roomId={roomId}
            memberName={memberName}
            roomToken={roomToken}
            wsConnected={wsConnected}
            peers={peers}
            onConnectRoom={connectToRoom}
            onPushEnvelopes={handlePushEnvelopes}
            onPullEnvelopes={handlePullEnvelopes}
            webhookLogs={webhookLogs}
            externalEvents={externalEvents}
            onDispatchWebhook={handleDispatchWebhook}
            capabilities={capabilities}
            syncMessage={syncMessage}
          />
        )}

        {activeTab === 'docs' && <DocsView language={language} roomId={roomId} />}
      </main>

      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        language={language}
        defaultPartName={language === 'id' ? activeTemplate.nameId : activeTemplate.nameEn}
        evalResult={evalResult}
        dfm={dfm}
        material={activeMaterial}
      />
    </div>
  );
}

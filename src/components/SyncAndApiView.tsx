import React, { useState } from 'react';
import {
  Check,
  Copy,
  DownloadCloud,
  KeyRound,
  RefreshCw,
  Send,
  ShieldCheck,
  UploadCloud,
} from 'lucide-react';
import { getCopy } from '../data/i18n';
import { Language } from '../types/cad';

export interface PeerInfo {
  clientId: string;
  name: string;
}

export interface WebhookLogRow {
  id: string;
  roomId: string;
  targetHost: string;
  event: string;
  statusCode: number | null;
  latencyMs: number;
  ok: boolean;
  error?: string;
  timestamp: string;
}

export interface ExternalEventRow {
  id: string;
  source: string;
  eventType: string;
  status: string;
  timestamp: string;
  note: string;
}

interface SyncAndApiViewProps {
  language: Language;
  passphrase: string;
  keyFingerprint: string;
  onUpdatePassphrase: (newPassphrase: string) => Promise<void>;
  roomId: string;
  memberName: string;
  roomToken: string;
  wsConnected: boolean;
  peers: PeerInfo[];
  onConnectRoom: (roomId: string, memberName: string) => Promise<void>;
  onPushEnvelopes: () => Promise<void>;
  onPullEnvelopes: () => Promise<void>;
  webhookLogs: WebhookLogRow[];
  externalEvents: ExternalEventRow[];
  onDispatchWebhook: (targetUrl: string, secret: string) => Promise<void>;
  capabilities: {
    builtInKernel: string;
    nativeCadQuery: { available: boolean; version: string | null };
  } | null;
  syncMessage: string | null;
}

export const SyncAndApiView: React.FC<SyncAndApiViewProps> = ({
  language,
  passphrase,
  keyFingerprint,
  onUpdatePassphrase,
  roomId,
  memberName,
  roomToken,
  wsConnected,
  peers,
  onConnectRoom,
  onPushEnvelopes,
  onPullEnvelopes,
  webhookLogs,
  externalEvents,
  onDispatchWebhook,
  capabilities,
  syncMessage,
}) => {
  const t = getCopy(language).sync;

  const [draftPass, setDraftPass] = useState(passphrase);
  const [draftRoom, setDraftRoom] = useState(roomId);
  const [draftMember, setDraftMember] = useState(memberName);
  const [webhookUrl, setWebhookUrl] = useState('https://httpbin.org/post');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  const originUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const externalEndpoint = `${originUrl}/api/external/v1/projects/${roomId}`;

  const handleApplyKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftPass.trim()) return;
    setBusyAction('key');
    try {
      await onUpdatePassphrase(draftPass.trim());
    } finally {
      setBusyAction(null);
    }
  };

  const handleJoinRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftRoom.trim()) return;
    setBusyAction('room');
    try {
      await onConnectRoom(draftRoom.trim(), draftMember.trim() || 'Lead Engineer');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePush = async () => {
    setBusyAction('push');
    try {
      await onPushEnvelopes();
    } finally {
      setBusyAction(null);
    }
  };

  const handlePull = async () => {
    setBusyAction('pull');
    try {
      await onPullEnvelopes();
    } finally {
      setBusyAction(null);
    }
  };

  const handleWebhookSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!webhookUrl.trim()) return;
    setBusyAction('webhook');
    try {
      await onDispatchWebhook(webhookUrl.trim(), webhookSecret);
    } finally {
      setBusyAction(null);
    }
  };

  const copyToken = async () => {
    if (!roomToken) return;
    await navigator.clipboard.writeText(roomToken);
    setCopiedToken(true);
    window.setTimeout(() => setCopiedToken(false), 1800);
  };

  return (
    <div className="h-full overflow-y-auto bg-[#0B0F14] p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#222B38] pb-4">
        <div>
          <h1 className="text-2xl font-semibold text-white tracking-tight">{t.title}</h1>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">{t.subtitle}</p>
        </div>
        {syncMessage && (
          <div className="text-xs font-mono text-amber-400">{syncMessage}</div>
        )}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* E2EE Key Vault */}
        <section className="border border-[#222B38] rounded-lg bg-[#131922] p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-[#222B38] pb-3">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>{t.e2eeTitle}</span>
            </h2>
            <span className="text-xs font-mono text-emerald-400">PBKDF2 · AES-256-GCM</span>
          </div>

          <form onSubmit={handleApplyKey} className="space-y-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">{t.passphraseLabel}</label>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={draftPass}
                  onChange={(e) => setDraftPass(e.target.value)}
                  className="flex-1 bg-[#0B0F14] border border-[#222B38] rounded-md px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-amber-500"
                />
                <button
                  type="submit"
                  disabled={busyAction === 'key'}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>{t.applyKeyBtn}</span>
                </button>
              </div>
            </div>
          </form>

          <div className="bg-[#0B0F14] border border-[#222B38] rounded-md p-3 flex items-center justify-between text-xs">
            <span className="text-slate-400">{t.fingerprintLabel}</span>
            <span className="font-mono tabular-nums text-emerald-400 font-medium">
              {keyFingerprint || 'Pending'}
            </span>
          </div>

          {/* Native & Built-in CadQuery Engine Status */}
          <div className="pt-3 border-t border-[#222B38] space-y-2">
            <div className="text-xs font-medium text-slate-300">{t.nativeEngineTitle}</div>
            <div className="bg-[#0B0F14] border border-[#222B38] rounded-md p-3 text-xs space-y-1.5 font-mono">
              <div className="flex justify-between">
                <span className="text-slate-400">Primary Engine</span>
                <span className="text-emerald-400">
                  {capabilities?.builtInKernel || 'StudioCAD Parametric AST + BVH-CSG'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Host Python CadQuery</span>
                <span className={capabilities?.nativeCadQuery.available ? 'text-emerald-400' : 'text-slate-400'}>
                  {capabilities?.nativeCadQuery.available
                    ? `Detected (${capabilities.nativeCadQuery.version})`
                    : 'Browser CSG Mode (No OCCT binary on host)'}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Cross-Device Room Sync */}
        <section className="border border-[#222B38] rounded-lg bg-[#131922] p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-[#222B38] pb-3">
            <h2 className="text-base font-semibold text-white">{t.roomSyncTitle}</h2>
            <span className={`text-xs font-mono ${wsConnected ? 'text-emerald-400' : 'text-slate-400'}`}>
              {wsConnected ? `WebSocket Live · ${peers.length} peer(s)` : 'Offline'}
            </span>
          </div>

          <form onSubmit={handleJoinRoom} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">{t.roomIdLabel}</label>
              <input
                type="text"
                value={draftRoom}
                onChange={(e) => setDraftRoom(e.target.value)}
                pattern="[a-zA-Z0-9_-]{3,48}"
                className="w-full bg-[#0B0F14] border border-[#222B38] rounded-md px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">{t.memberNameLabel}</label>
              <input
                type="text"
                value={draftMember}
                onChange={(e) => setDraftMember(e.target.value)}
                className="w-full bg-[#0B0F14] border border-[#222B38] rounded-md px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
              />
            </div>
            <div className="sm:col-span-2 flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={busyAction === 'room'}
                className="px-4 py-2 bg-[#1E2734] hover:bg-[#2A3749] text-white text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t.connectRoomBtn}</span>
              </button>
              <button
                type="button"
                onClick={handlePush}
                disabled={busyAction === 'push' || !roomToken}
                className="px-3 py-2 bg-[#0B0F14] border border-[#222B38] hover:border-amber-500/60 text-slate-200 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <UploadCloud className="w-3.5 h-3.5 text-amber-400" />
                <span>{t.pushSyncBtn}</span>
              </button>
              <button
                type="button"
                onClick={handlePull}
                disabled={busyAction === 'pull' || !roomToken}
                className="px-3 py-2 bg-[#0B0F14] border border-[#222B38] hover:border-sky-500/60 text-slate-200 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <DownloadCloud className="w-3.5 h-3.5 text-sky-400" />
                <span>{t.pullSyncBtn}</span>
              </button>
            </div>
          </form>

          {/* Active Peers */}
          <div className="pt-2 border-t border-[#222B38] space-y-1.5">
            <div className="text-xs text-slate-400">{t.connectedPeers}</div>
            <div className="flex flex-wrap gap-3 text-xs font-mono text-slate-300">
              {peers.length === 0 ? (
                <span className="text-slate-500">No active peers in room</span>
              ) : (
                peers.map((p) => (
                  <span key={p.clientId}>
                    {p.name} ({p.clientId})
                  </span>
                ))
              )}
            </div>
          </div>
        </section>

        {/* External Third-Party API & Webhooks */}
        <section className="xl:col-span-2 border border-[#222B38] rounded-lg bg-[#131922] p-5 space-y-5">
          <div className="flex items-center justify-between border-b border-[#222B38] pb-3">
            <h2 className="text-base font-semibold text-white">{t.externalApiTitle}</h2>
            <span className="text-xs font-mono text-slate-400">REST v1 · HMAC-SHA256</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* REST Endpoint + Bearer Token */}
            <div className="space-y-3">
              <div>
                <div className="text-xs text-slate-400 mb-1">{t.apiEndpointLabel}</div>
                <div className="bg-[#0B0F14] border border-[#222B38] rounded-md px-3 py-2 text-xs font-mono text-sky-300 break-all">
                  GET {externalEndpoint}
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs text-slate-400">{t.bearerTokenLabel}</span>
                  <button
                    type="button"
                    onClick={copyToken}
                    className="text-xs text-amber-400 hover:text-amber-300 flex items-center gap-1"
                  >
                    {copiedToken ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{t.copyTokenBtn}</span>
                  </button>
                </div>
                <div className="bg-[#0B0F14] border border-[#222B38] rounded-md px-3 py-2 text-xs font-mono text-slate-400 truncate">
                  {roomToken || 'Connect room to issue Bearer token'}
                </div>
              </div>

              {/* External Inbound Events */}
              {externalEvents.length > 0 && (
                <div className="space-y-1.5 pt-2">
                  <div className="text-xs text-slate-400">External CAM / PLM Events</div>
                  <div className="bg-[#0B0F14] border border-[#222B38] rounded-md divide-y divide-[#222B38] max-h-36 overflow-y-auto">
                    {externalEvents.map((ev) => (
                      <div key={ev.id} className="px-3 py-2 text-xs flex justify-between gap-2">
                        <span className="text-slate-200">
                          {ev.source} · {ev.eventType} ({ev.status})
                        </span>
                        <span className="font-mono text-slate-500 shrink-0">
                          {new Date(ev.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Outbound Webhook Form + Logs */}
            <div className="space-y-3">
              <form onSubmit={handleWebhookSubmit} className="space-y-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">{t.webhookUrlLabel}</label>
                  <input
                    type="url"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="https://example.com/cad-webhook"
                    className="w-full bg-[#0B0F14] border border-[#222B38] rounded-md px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="password"
                    value={webhookSecret}
                    onChange={(e) => setWebhookSecret(e.target.value)}
                    placeholder={t.webhookSecretLabel}
                    className="flex-1 bg-[#0B0F14] border border-[#222B38] rounded-md px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="submit"
                    disabled={busyAction === 'webhook' || !roomToken}
                    className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs rounded-md transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{t.dispatchBtn}</span>
                  </button>
                </div>
              </form>

              <div className="pt-2 space-y-1.5">
                <div className="text-xs text-slate-400">{t.webhookLogsTitle}</div>
                <div className="bg-[#0B0F14] border border-[#222B38] rounded-md overflow-hidden">
                  {webhookLogs.length === 0 ? (
                    <div className="p-3 text-xs text-slate-500">No webhook dispatches recorded yet.</div>
                  ) : (
                    <table className="w-full text-xs font-mono tabular-nums">
                      <tbody className="divide-y divide-[#222B38]">
                        {webhookLogs.slice(0, 6).map((log) => (
                          <tr key={log.id} className="text-slate-300">
                            <td className="px-3 py-1.5">{log.targetHost}</td>
                            <td className={`px-3 py-1.5 ${log.ok ? 'text-emerald-400' : 'text-red-400'}`}>
                              {log.statusCode ?? 'ERR'}
                            </td>
                            <td className="px-3 py-1.5 text-right text-slate-400">{log.latencyMs} ms</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};

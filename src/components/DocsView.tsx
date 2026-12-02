import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { getCopy } from '../data/i18n';
import { Language } from '../types/cad';

interface DocsViewProps {
  language: Language;
  roomId: string;
}

export const DocsView: React.FC<DocsViewProps> = ({ language, roomId }) => {
  const t = getCopy(language).docs;
  const [activeSection, setActiveSection] = useState<'cadquery' | 'dfm' | 'exports' | 'e2ee' | 'api'>('cadquery');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://studiocad.example';

  const copySnippet = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const sections =
    language === 'id'
      ? [
          { id: 'cadquery' as const, label: '01. Sintaks CadQuery & Parameter' },
          { id: 'dfm' as const, label: '02. Aturan DFM Cetak 3D & CNC' },
          { id: 'exports' as const, label: '03. Format Ekspor STL, STEP, AMF, 3MF' },
          { id: 'e2ee' as const, label: '04. Keamanan Enkripsi E2EE' },
          { id: 'api' as const, label: '05. Integrasi REST API & Webhook' },
        ]
      : [
          { id: 'cadquery' as const, label: '01. CadQuery Syntax & Parameters' },
          { id: 'dfm' as const, label: '02. Additive & CNC DFM Rules' },
          { id: 'exports' as const, label: '03. STL, STEP, AMF & 3MF Exports' },
          { id: 'e2ee' as const, label: '04. End-to-End Encryption Security' },
          { id: 'api' as const, label: '05. REST API & Webhook Integration' },
        ];

  const cqSnippet = `import cadquery as cq

# Top-level variables auto-bind to parametric sliders
width = 80.0    # min=40, max=160, step=1, unit=mm
height = 14.0   # min=6, max=40, step=0.5, unit=mm
bore = 18.0     # min=8, max=40, step=0.5, unit=mm

result = (
    cq.Workplane("XY")
    .box(width, width * 0.75, height, centered=(True, True, False))
    .faces(">Z")
    .workplane()
    .hole(bore)
    .rarray(width - 18.0, width * 0.75 - 18.0, 2, 2)
    .cboreHole(5.5, 9.5, 3.0)
)`;

  const curlSnippet = `# 1. Obtain a scoped room Bearer token
curl -s -X POST "${origin}/api/rooms/session" \\
  -H "Content-Type: application/json" \\
  -d '{"roomId": "${roomId}", "memberName": "CAM-Pipeline"}'

# 2. Fetch latest encrypted revision & DFM summary
curl -s "${origin}/api/external/v1/projects/${roomId}" \\
  -H "Authorization: Bearer <ROOM_TOKEN>"

# 3. Push external CAM / Slicer job status event back into StudioCAD
curl -s -X POST "${origin}/api/external/v1/projects/${roomId}/events" \\
  -H "Authorization: Bearer <ROOM_TOKEN>" \\
  -H "Content-Type: application/json" \\
  -d '{"source":"PrusaSlicer-CI","eventType":"slice.completed","status":"PASS","note":"0.16mm PETG-CF"}'`;

  const pythonSnippet = `import requests

BASE = "${origin}"
session = requests.post(f"{BASE}/api/rooms/session", json={"roomId": "${roomId}", "memberName": "FreeCAD-Sync"}).json()
headers = {"Authorization": f"Bearer {session['token']}"}

project = requests.get(f"{BASE}/api/external/v1/projects/${roomId}", headers=headers).json()
print("Latest commit:", project["latestRevision"]["commitId"])
print("Bounding box (mm):", project["latestRevision"]["summary"]["boundingBoxMm"])`;

  return (
    <div className="h-full overflow-y-auto bg-[#0B0F14] p-6 space-y-6">
      <div className="border-b border-[#222B38] pb-4">
        <h1 className="text-2xl font-semibold text-white tracking-tight">{t.title}</h1>
        <p className="text-sm text-slate-400 mt-1 max-w-3xl">{t.subtitle}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <nav className="lg:col-span-3 space-y-1">
          {sections.map((sec) => (
            <button
              key={sec.id}
              type="button"
              onClick={() => setActiveSection(sec.id)}
              className={`w-full text-left px-3 py-2.5 rounded-md text-xs font-medium transition-colors ${
                activeSection === sec.id
                  ? 'bg-[#131922] text-amber-400 border border-[#222B38]'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-[#131922]/50'
              }`}
            >
              {sec.label}
            </button>
          ))}
        </nav>

        <article className="lg:col-span-9 border border-[#222B38] rounded-lg bg-[#131922] p-6 space-y-5">
          {activeSection === 'cadquery' && (
            <>
              <h2 className="text-lg font-semibold text-white">
                {language === 'id' ? 'Panduan Pemodelan Parametrik CadQuery' : 'Parametric CadQuery Modeling Reference'}
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                {language === 'id'
                  ? 'StudioCAD mengevaluasi skrip Python CadQuery secara langsung menggunakan AST parser aman dan kernel CSG. Variabel skalar di bagian atas skrip otomatis menghasilkan penggeser parametrik dengan rentang min, max, step, dan unit opsional.'
                  : 'StudioCAD evaluates Python CadQuery scripts directly via a safe AST parser and CSG kernel. Top-level scalar variables automatically bind to interactive sliders with optional min, max, step, and unit metadata.'}
              </p>
              <CodeSnippetBlock
                id="cq"
                code={cqSnippet}
                copiedKey={copiedKey}
                onCopy={copySnippet}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-slate-300 pt-2">
                <div className="bg-[#0B0F14] border border-[#222B38] rounded-md p-3.5 space-y-1.5">
                  <div className="font-mono text-amber-400 font-semibold">Workplane & Primitives</div>
                  <p className="text-slate-400 font-mono">
                    Workplane("XY"|"XZ"|"YZ"), .box(), .cylinder(), .sphere(), .rect(), .circle(), .polygon(), .slot2D(), .moveTo(), .lineTo(), .close()
                  </p>
                </div>
                <div className="bg-[#0B0F14] border border-[#222B38] rounded-md p-3.5 space-y-1.5">
                  <div className="font-mono text-sky-400 font-semibold">Patterns, Holes & Booleans</div>
                  <p className="text-slate-400 font-mono">
                    .rarray(), .polarArray(), .extrude(), .cutBlind(), .cutThruAll(), .hole(), .cboreHole(), .cskHole(), .union(), .cut(), .intersect()
                  </p>
                </div>
              </div>
            </>
          )}

          {activeSection === 'dfm' && (
            <>
              <h2 className="text-lg font-semibold text-white">
                {language === 'id' ? 'Metodologi Analisis DFM Manufaktur' : 'Manufacturing DFM Analysis Methodology'}
              </h2>
              <div className="space-y-4 text-sm text-slate-300 leading-relaxed">
                <p>
                  {language === 'id'
                    ? 'Modul analisis mengevaluasi setiap segitiga normal pada mesh 3D (sistem koordinat Z-up) terhadap pelat cetak maupun orientasi spindel CNC:'
                    : 'The analysis module evaluates every triangle normal in the 3D solid mesh (Z-up coordinate convention) against the additive build plate and CNC spindle axes:'}
                </p>
                <ul className="list-disc pl-5 space-y-2 text-slate-300">
                  <li>
                    <strong className="text-white">Overhang 3D Print:</strong>{' '}
                    {language === 'id'
                      ? 'Permukaan menghadap ke bawah dengan sudut >45° dari vertikal ditandai merah pada pratinjau Overhang dan dihitung estimasi volume support serta kebutuhan filamen.'
                      : 'Downward-facing faces exceeding 45° from vertical are highlighted crimson in the Overhang viewport and factored into support volume and filament weight.'}
                  </li>
                  <li>
                    <strong className="text-white">CNC Buy-to-Fly & Endmill:</strong>{' '}
                    {language === 'id'
                      ? 'Menghitung rasio volume stok billet (+4 mm margin) terhadap volume komponen jadi, jumlah setup multi-sumbu, dan diameter endmill minimum dari lubang terkecil.'
                      : 'Computes billet stock volume (+4 mm margin) against finished part volume, required multi-axis fixture setups, and minimum endmill diameter from small holes.'}
                  </li>
                </ul>
              </div>
            </>
          )}

          {activeSection === 'exports' && (
            <>
              <h2 className="text-lg font-semibold text-white">
                {language === 'id' ? 'Spesifikasi Ekspor Standar Industri' : 'Industry-Standard Export Formats'}
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="bg-[#0B0F14] border border-[#222B38] rounded-md p-4 space-y-1.5">
                  <div className="font-mono text-white font-semibold">Binary STL (.stl)</div>
                  <p className="text-slate-400">
                    {language === 'id'
                      ? 'Header 80-byte + jumlah segitiga uint32 + vektor normal & koordinat float32 little-endian dalam milimeter.'
                      : '80-byte header + uint32 triangle count + little-endian float32 normals & vertices in millimeters.'}
                  </p>
                </div>
                <div className="bg-[#0B0F14] border border-[#222B38] rounded-md p-4 space-y-1.5">
                  <div className="font-mono text-white font-semibold">STEP AP214 (.step)</div>
                  <p className="text-slate-400">
                    {language === 'id'
                      ? 'Format ISO 10303-21 dengan entitas FACETED_BREP, CLOSED_SHELL, ADVANCED_FACE, dan unit milimeter SI.'
                      : 'ISO 10303-21 ASCII exchange with FACETED_BREP, CLOSED_SHELL, POLY_LOOP, and SI millimeter units.'}
                  </p>
                </div>
                <div className="bg-[#0B0F14] border border-[#222B38] rounded-md p-4 space-y-1.5">
                  <div className="font-mono text-white font-semibold">AMF XML (.amf)</div>
                  <p className="text-slate-400">
                    {language === 'id'
                      ? 'Dokumen XML ASTM F2915 lengkap dengan definisi material, warna RGB, dan simpul terindeks.'
                      : 'ASTM F2915 XML schema embedding material properties, RGB color metadata, and indexed vertices.'}
                  </p>
                </div>
                <div className="bg-[#0B0F14] border border-[#222B38] rounded-md p-4 space-y-1.5">
                  <div className="font-mono text-white font-semibold">3MF Archive (.3mf)</div>
                  <p className="text-slate-400">
                    {language === 'id'
                      ? 'Arsip ZIP Open Packaging Convention berisi [Content_Types].xml, _rels/.rels, dan 3D/3dmodel.model.'
                      : 'Open Packaging Convention ZIP archive bundling [Content_Types].xml, _rels/.rels, and 3D/3dmodel.model.'}
                  </p>
                </div>
              </div>
            </>
          )}

          {activeSection === 'e2ee' && (
            <>
              <h2 className="text-lg font-semibold text-white">
                {language === 'id' ? 'Arsitektur Enkripsi Ujung-ke-Ujung (Zero-Knowledge)' : 'End-to-End Encryption Architecture'}
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                {language === 'id'
                  ? 'Frasa sandi ruang kerja tidak pernah dikirim ke server atau disimpan di penyedia eksternal. Kunci simetris 256-bit diturunkan secara lokal melalui WebCrypto PBKDF2-SHA256 (210.000 iterasi + salt acak 128-bit) dan setiap revisi dienkripsi dengan AES-256-GCM sebelum disimpan ke IndexedDB maupun disiarkan ke perangkat lain melalui WebSocket.'
                  : 'Your workspace passphrase never leaves the browser. A 256-bit key is derived locally using WebCrypto PBKDF2-SHA256 (210,000 iterations + random 128-bit salt), and every revision is encrypted with AES-256-GCM before persisting in IndexedDB or relaying over WebSockets.'}
              </p>
            </>
          )}

          {activeSection === 'api' && (
            <>
              <h2 className="text-lg font-semibold text-white">
                {language === 'id' ? 'Integrasi REST API & Webhook Pihak Ketiga' : 'Third-Party REST API & Webhook Integration'}
              </h2>
              <p className="text-sm text-slate-300">
                {language === 'id'
                  ? 'Hubungkan StudioCAD dengan pipeline CI manufaktur, perangkat lunak PLM, slicer, atau skrip FreeCAD eksternal menggunakan token Bearer ruang kerja.'
                  : 'Connect StudioCAD to manufacturing CI pipelines, PLM systems, slicers, or external FreeCAD scripts using your room-scoped Bearer token.'}
              </p>
              <CodeSnippetBlock
                id="curl"
                code={curlSnippet}
                copiedKey={copiedKey}
                onCopy={copySnippet}
              />
              <CodeSnippetBlock
                id="py"
                code={pythonSnippet}
                copiedKey={copiedKey}
                onCopy={copySnippet}
              />
            </>
          )}
        </article>
      </div>
    </div>
  );
};

function CodeSnippetBlock({
  id,
  code,
  copiedKey,
  onCopy,
}: {
  id: string;
  code: string;
  copiedKey: string | null;
  onCopy: (id: string, code: string) => void;
}) {
  return (
    <div className="relative bg-[#0B0F14] border border-[#222B38] rounded-md overflow-hidden">
      <button
        type="button"
        onClick={() => onCopy(id, code)}
        className="absolute top-2.5 right-2.5 px-2.5 py-1 bg-[#131922] hover:bg-[#1E2734] border border-[#222B38] rounded-sm text-[11px] text-slate-300 flex items-center gap-1"
      >
        {copiedKey === id ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
        <span>{copiedKey === id ? 'Copied' : 'Copy'}</span>
      </button>
      <pre className="p-4 text-xs font-mono text-slate-300 overflow-x-auto leading-relaxed">{code}</pre>
    </div>
  );
}

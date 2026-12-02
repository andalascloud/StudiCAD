import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { getCopy } from '../data/i18n';
import { ENGINEERING_MATERIALS } from '../data/materials';
import { CadEvaluationResult, DfmAnalysis, Language } from '../types/cad';

interface AnalysisDashboardProps {
  evalResult: CadEvaluationResult;
  dfm: DfmAnalysis;
  language: Language;
  activeMaterialId: string;
  onSelectMaterial: (id: string) => void;
}

export const AnalysisDashboard: React.FC<AnalysisDashboardProps> = ({
  evalResult,
  dfm,
  language,
  activeMaterialId,
  onSelectMaterial,
}) => {
  const t = getCopy(language).analysis;
  const tStudio = getCopy(language).studio;
  const [hoveredCurveIdx, setHoveredCurveIdx] = useState<number | null>(null);

  const curvePts = dfm.additive.layerCurve;
  const maxTime = Math.max(...curvePts.map((p) => p.printTimeHours), 1);
  const maxRa = Math.max(...curvePts.map((p) => p.surfaceRaUm), 1);

  const svgW = 460;
  const svgH = 190;
  const padL = 44;
  const padR = 44;
  const padT = 20;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const timePath = curvePts
    .map((pt, i) => {
      const x = padL + (i / Math.max(1, curvePts.length - 1)) * plotW;
      const y = padT + plotH - (pt.printTimeHours / maxTime) * plotH;
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');

  const raPath = curvePts
    .map((pt, i) => {
      const x = padL + (i / Math.max(1, curvePts.length - 1)) * plotW;
      const y = padT + plotH - (pt.surfaceRaUm / maxRa) * plotH;
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');

  const partSharePct = Math.min(
    100,
    Math.round((evalResult.metrics.volumeMm3 / Math.max(1, dfm.cnc.stockVolumeMm3)) * 100),
  );

  return (
    <div className="h-full overflow-y-auto bg-[#0B0F14] p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#222B38] pb-4">
        <div>
          <h1 className="text-2xl font-semibold text-white tracking-tight">{t.title}</h1>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">{t.subtitle}</p>
        </div>
        <div className="text-xs font-mono tabular-nums text-slate-400">
          {dfm.material.name} · {dfm.material.densityGcm3} g/cm³ · {dfm.material.tensileStrengthMpa} MPa
        </div>
      </div>

      {/* Top KPI Strip (Single-Elevation, clean dividers) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-[#222B38] rounded-lg bg-[#131922] divide-y lg:divide-y-0 lg:divide-x divide-[#222B38]">
        <div className="p-4">
          <div className="text-xs text-slate-400">{tStudio.mass}</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-white mt-1">
            {dfm.massGrams.toLocaleString()} <span className="text-sm font-normal text-slate-400">g</span>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 mt-1">
            ${dfm.materialCostUsd.toFixed(2)} raw stock
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-400">{tStudio.volume}</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-white mt-1">
            {(evalResult.metrics.volumeMm3 / 1000).toFixed(2)}{' '}
            <span className="text-sm font-normal text-slate-400">cm³</span>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 mt-1">
            {evalResult.metrics.volumeMm3.toLocaleString()} mm³
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-400">{t.printTime}</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-amber-400 mt-1">
            {dfm.additive.estimatedPrintHours} <span className="text-sm font-normal text-slate-400">h</span>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 mt-1">
            {dfm.additive.filamentGrams} g · ${dfm.additive.printCostUsd.toFixed(2)}
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-400">{t.machiningTime}</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-sky-400 mt-1">
            {dfm.cnc.estimatedMachiningMinutes}{' '}
            <span className="text-sm font-normal text-slate-400">min</span>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 mt-1">
            {dfm.cnc.estimatedSetupCount} setup · ${dfm.cnc.machiningCostUsd.toFixed(2)}
          </div>
        </div>
      </div>

      {/* Two-Column DFM Analysis Modules */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Additive Manufacturing DFM */}
        <section className="border border-[#222B38] rounded-lg bg-[#131922] p-5 space-y-5">
          <div className="flex items-center justify-between border-b border-[#222B38] pb-3">
            <h2 className="text-base font-semibold text-white">{t.additiveTitle}</h2>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              {t.overhangArea}: {dfm.additive.overhangPercent}%
            </span>
          </div>

          {/* Overhang Angle Distribution Bar Chart */}
          <div className="space-y-2.5">
            <div className="text-xs font-medium text-slate-300">{t.overhangChart}</div>
            <div className="space-y-2">
              {dfm.additive.overhangBuckets.map((b) => {
                const barColor =
                  b.severity === 'safe'
                    ? 'bg-emerald-500'
                    : b.severity === 'caution'
                    ? 'bg-amber-500'
                    : 'bg-red-500';
                return (
                  <div key={b.range} className="space-y-1">
                    <div className="flex justify-between text-xs font-mono tabular-nums">
                      <span className="text-slate-300">{b.range}</span>
                      <span className="text-slate-400">
                        {b.areaMm2.toLocaleString()} mm² ({b.percent}%)
                      </span>
                    </div>
                    <div className="h-2.5 w-full bg-[#0B0F14] rounded-sm overflow-hidden border border-[#222B38]">
                      <div
                        className={`h-full ${barColor} transition-all duration-300`}
                        style={{ width: `${Math.max(2, b.percent)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Interactive SVG Layer Height vs Print Time & Roughness Curve */}
          <div className="space-y-2 pt-2 border-t border-[#222B38]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-300">{t.layerCurveChart}</span>
              <div className="flex items-center gap-3 text-[11px] font-mono text-slate-400">
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-0.5 bg-amber-400 inline-block" /> Time (h)
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-0.5 bg-sky-400 inline-block" /> Ra (μm)
                </span>
              </div>
            </div>

            <svg
              viewBox={`0 0 ${svgW} ${svgH}`}
              className="w-full h-44 bg-[#0B0F14] rounded-md border border-[#222B38]"
            >
              {/* Grid lines */}
              {[0.25, 0.5, 0.75].map((f) => {
                const y = padT + plotH * (1 - f);
                return (
                  <line
                    key={f}
                    x1={padL}
                    y1={y}
                    x2={svgW - padR}
                    y2={y}
                    stroke="#1E2734"
                    strokeDasharray="3 3"
                  />
                );
              })}

              <path d={timePath} fill="none" stroke="#f59e0b" strokeWidth="2.2" />
              <path d={raPath} fill="none" stroke="#38bdf8" strokeWidth="2.2" />

              {curvePts.map((pt, i) => {
                const x = padL + (i / Math.max(1, curvePts.length - 1)) * plotW;
                const yT = padT + plotH - (pt.printTimeHours / maxTime) * plotH;
                const yR = padT + plotH - (pt.surfaceRaUm / maxRa) * plotH;
                const active = hoveredCurveIdx === i;
                return (
                  <g
                    key={pt.layerMm}
                    onMouseEnter={() => setHoveredCurveIdx(i)}
                    onMouseLeave={() => setHoveredCurveIdx(null)}
                    className="cursor-pointer"
                  >
                    <rect
                      x={x - 24}
                      y={padT}
                      width={48}
                      height={plotH + 20}
                      fill="transparent"
                    />
                    {active && (
                      <line
                        x1={x}
                        y1={padT}
                        x2={x}
                        y2={padT + plotH}
                        stroke="#475569"
                        strokeWidth="1"
                      />
                    )}
                    <circle
                      cx={x}
                      cy={yT}
                      r={active ? 5 : 3.5}
                      fill="#f59e0b"
                      stroke="#0B0F14"
                      strokeWidth="1.5"
                    />
                    <circle
                      cx={x}
                      cy={yR}
                      r={active ? 5 : 3.5}
                      fill="#38bdf8"
                      stroke="#0B0F14"
                      strokeWidth="1.5"
                    />
                    <text
                      x={x}
                      y={svgH - 10}
                      textAnchor="middle"
                      fill="#94a3b8"
                      fontSize="10"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {pt.layerMm}mm
                    </text>
                  </g>
                );
              })}

              {/* Hover readout */}
              {hoveredCurveIdx !== null && curvePts[hoveredCurveIdx] && (
                <text
                  x={svgW / 2}
                  y={14}
                  textAnchor="middle"
                  fill="#e2e8f0"
                  fontSize="11"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {curvePts[hoveredCurveIdx].layerMm} mm → {curvePts[hoveredCurveIdx].printTimeHours} h · Ra{' '}
                  {curvePts[hoveredCurveIdx].surfaceRaUm} μm
                </text>
              )}
            </svg>
          </div>

          {/* Additive Key Stats & Rule Checks */}
          <div className="grid grid-cols-3 gap-3 text-xs pt-2 border-t border-[#222B38]">
            <div>
              <div className="text-slate-400">{t.supportVol}</div>
              <div className="font-mono tabular-nums text-slate-100 mt-0.5">
                {(dfm.additive.estimatedSupportVolumeMm3 / 1000).toFixed(2)} cm³
              </div>
            </div>
            <div>
              <div className="text-slate-400">{t.filamentMass}</div>
              <div className="font-mono tabular-nums text-slate-100 mt-0.5">
                {dfm.additive.filamentGrams} g ({dfm.additive.filamentLengthM} m)
              </div>
            </div>
            <div>
              <div className="text-slate-400">{t.minWall}</div>
              <div className="font-mono tabular-nums text-slate-100 mt-0.5">
                {dfm.additive.minWallEstimateMm} mm
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-[#222B38]">
            {dfm.additive.warnings.map((w) => (
              <div key={w.code} className="flex items-start gap-2 text-xs">
                {w.severity === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : w.severity === 'warn' ? (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                )}
                <span className="text-slate-300">
                  <strong className="font-mono text-slate-400 mr-1.5">{w.code}</strong>
                  {language === 'id' ? w.messageId : w.messageEn}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* CNC Machining DFM */}
        <section className="border border-[#222B38] rounded-lg bg-[#131922] p-5 space-y-5">
          <div className="flex items-center justify-between border-b border-[#222B38] pb-3">
            <h2 className="text-base font-semibold text-white">{t.cncTitle}</h2>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              {t.buyToFly}: {dfm.cnc.buyToFlyRatio}x
            </span>
          </div>

          {/* Buy-to-Fly Billet Stock vs Part Visualization */}
          <div className="space-y-2.5">
            <div className="flex justify-between text-xs">
              <span className="font-medium text-slate-300">{t.cncWasteChart}</span>
              <span className="font-mono tabular-nums text-slate-400">
                Part {partSharePct}% · Swarf/Waste {dfm.cnc.wastePercent}%
              </span>
            </div>
            <div className="h-7 w-full bg-[#0B0F14] rounded-md border border-[#222B38] overflow-hidden flex">
              <div
                className="h-full bg-sky-500 flex items-center justify-center text-[11px] font-mono text-slate-950 font-semibold transition-all duration-300"
                style={{ width: `${Math.max(8, partSharePct)}%` }}
              >
                {partSharePct}%
              </div>
              <div
                className="h-full bg-slate-700/60 flex items-center justify-center text-[11px] font-mono text-slate-300 transition-all duration-300"
                style={{ width: `${Math.max(0, 100 - partSharePct)}%` }}
              >
                {dfm.cnc.wastePercent}%
              </div>
            </div>
            <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-400">
              <span>
                {t.stockSize}: {dfm.cnc.stockBoxMm.join(' × ')} mm
              </span>
              <span>{(dfm.cnc.removedVolumeMm3 / 1000).toFixed(1)} cm³ removed</span>
            </div>
          </div>

          {/* CNC Tooling & Setup Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-3 border-t border-[#222B38] text-xs">
            <div>
              <div className="text-slate-400">{t.minTool}</div>
              <div className="text-lg font-mono tabular-nums text-white mt-0.5">
                Ø{dfm.cnc.recommendedMinToolMm} mm
              </div>
            </div>
            <div>
              <div className="text-slate-400">{t.setupCount}</div>
              <div className="text-lg font-mono tabular-nums text-white mt-0.5">
                {dfm.cnc.estimatedSetupCount}x
              </div>
            </div>
            <div>
              <div className="text-slate-400">{t.machiningCost}</div>
              <div className="text-lg font-mono tabular-nums text-sky-400 mt-0.5">
                ${dfm.cnc.machiningCostUsd.toFixed(2)}
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-[#222B38]">
            {dfm.cnc.warnings.map((w) => (
              <div key={w.code} className="flex items-start gap-2 text-xs">
                {w.severity === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : w.severity === 'warn' ? (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                )}
                <span className="text-slate-300">
                  <strong className="font-mono text-slate-400 mr-1.5">{w.code}</strong>
                  {language === 'id' ? w.messageId : w.messageEn}
                </span>
              </div>
            ))}
          </div>

          {/* Cross-Material Matrix */}
          <div className="pt-3 border-t border-[#222B38] space-y-2">
            <div className="text-xs font-medium text-slate-300">{t.materialMatrix}</div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#222B38] text-slate-400 text-left">
                    <th className="py-2 font-medium">Material</th>
                    <th className="py-2 font-medium text-right">Mass (g)</th>
                    <th className="py-2 font-medium text-right">Yield (MPa)</th>
                    <th className="py-2 font-medium text-right">Stock ($)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#222B38]/60 font-mono tabular-nums">
                  {ENGINEERING_MATERIALS.map((mat) => {
                    const mGrams = ((evalResult.metrics.volumeMm3 / 1000) * mat.densityGcm3).toFixed(1);
                    const mCost = ((Number(mGrams) / 1000) * mat.costPerKgUsd).toFixed(2);
                    const selected = mat.id === activeMaterialId;
                    return (
                      <tr
                        key={mat.id}
                        onClick={() => onSelectMaterial(mat.id)}
                        className={`cursor-pointer transition-colors ${
                          selected ? 'bg-amber-500/10 text-amber-300' : 'text-slate-300 hover:bg-[#1A222D]'
                        }`}
                      >
                        <td className="py-2 font-sans font-medium flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-xs inline-block shrink-0"
                            style={{ backgroundColor: mat.colorHex }}
                          />
                          <span>{mat.name}</span>
                        </td>
                        <td className="py-2 text-right">{mGrams}</td>
                        <td className="py-2 text-right">{mat.tensileStrengthMpa}</td>
                        <td className="py-2 text-right">${mCost}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};

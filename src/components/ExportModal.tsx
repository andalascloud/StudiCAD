import React, { useState } from 'react';
import { Download, X } from 'lucide-react';
import {
  exportEngineeringReportCsv,
  exportEngineeringReportJson,
  exportTo3mf,
  exportToAmf,
  exportToStepAp214,
  exportToStlBinary,
  triggerBlobDownload,
} from '../cad/exporters';
import { getCopy } from '../data/i18n';
import { CadEvaluationResult, DfmAnalysis, EngineeringMaterial, Language } from '../types/cad';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  language: Language;
  defaultPartName: string;
  evalResult: CadEvaluationResult;
  dfm: DfmAnalysis;
  material: EngineeringMaterial;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  language,
  defaultPartName,
  evalResult,
  dfm,
  material,
}) => {
  const t = getCopy(language).exportModal;
  const [partName, setPartName] = useState(defaultPartName);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);

  if (!open) return null;

  const safeSlug =
    partName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'studiocad_part';

  const handleExport = async (fmt: 'stl' | 'step' | 'amf' | '3mf' | 'json' | 'csv') => {
    setExportingFormat(fmt);
    try {
      if (fmt === 'json') {
        const blob = exportEngineeringReportJson(partName || 'StudioCAD Part', evalResult, dfm);
        triggerBlobDownload(blob, `${safeSlug}_engineering.json`);
        return;
      }
      if (fmt === 'csv') {
        const blob = exportEngineeringReportCsv(partName || 'StudioCAD Part', evalResult, dfm);
        triggerBlobDownload(blob, `${safeSlug}_bom.csv`);
        return;
      }
      if (!evalResult.geometry) return;

      if (fmt === 'stl') {
        triggerBlobDownload(exportToStlBinary(evalResult.geometry, safeSlug), `${safeSlug}.stl`);
      } else if (fmt === 'step') {
        triggerBlobDownload(exportToStepAp214(evalResult.geometry, safeSlug), `${safeSlug}.step`);
      } else if (fmt === 'amf') {
        triggerBlobDownload(exportToAmf(evalResult.geometry, safeSlug, material), `${safeSlug}.amf`);
      } else if (fmt === '3mf') {
        const blob = await exportTo3mf(evalResult.geometry, safeSlug, material);
        triggerBlobDownload(blob, `${safeSlug}.3mf`);
      }
    } finally {
      setExportingFormat(null);
    }
  };

  const hasGeometry = Boolean(evalResult.geometry);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-2xl bg-[#131922] border border-[#222B38] rounded-lg shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#222B38]">
          <div>
            <h2 className="text-lg font-semibold text-white">{t.title}</h2>
            <p className="text-xs text-slate-400 mt-0.5">{t.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-md hover:bg-[#1E2734]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[80vh] overflow-y-auto">
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">{t.partNameLabel}</label>
            <input
              type="text"
              value={partName}
              onChange={(e) => setPartName(e.target.value)}
              className="w-full bg-[#0B0F14] border border-[#222B38] rounded-md px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-medium text-slate-300">{t.cadFormats}</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                { id: 'stl' as const, title: 'Binary STL (.stl)', desc: t.stlDesc },
                { id: 'step' as const, title: 'STEP AP214 (.step)', desc: t.stepDesc },
                { id: 'amf' as const, title: 'AMF XML (.amf)', desc: t.amfDesc },
                { id: '3mf' as const, title: '3MF Package (.3mf)', desc: t.threemfDesc },
              ].map((item) => (
                <div
                  key={item.id}
                  className="bg-[#0B0F14] border border-[#222B38] rounded-md p-3.5 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="text-sm font-mono font-semibold text-white">{item.title}</div>
                    <p className="text-xs text-slate-400 mt-1">{item.desc}</p>
                  </div>
                  <button
                    type="button"
                    disabled={!hasGeometry || exportingFormat === item.id}
                    onClick={() => handleExport(item.id)}
                    className="w-full py-1.5 px-3 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs rounded-sm transition-colors flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{t.downloadBtn}</span>
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-[#222B38]">
            <div className="text-xs font-medium text-slate-300">{t.dataFormats}</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                { id: 'json' as const, title: 'Engineering Spec (.json)', desc: t.jsonDesc },
                { id: 'csv' as const, title: 'BOM & DFM Sheet (.csv)', desc: t.csvDesc },
              ].map((item) => (
                <div
                  key={item.id}
                  className="bg-[#0B0F14] border border-[#222B38] rounded-md p-3.5 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="text-sm font-mono font-semibold text-white">{item.title}</div>
                    <p className="text-xs text-slate-400 mt-1">{item.desc}</p>
                  </div>
                  <button
                    type="button"
                    disabled={exportingFormat === item.id}
                    onClick={() => handleExport(item.id)}
                    className="w-full py-1.5 px-3 bg-[#1E2734] hover:bg-[#2A3749] text-white font-medium text-xs rounded-sm transition-colors flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{t.downloadBtn}</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-[#222B38] flex items-center justify-between text-xs text-slate-400">
          <span className="font-mono tabular-nums">
            {evalResult.metrics.triangleCount.toLocaleString()} triangles · {evalResult.metrics.boundingBoxMm.join(' × ')} mm
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-slate-300 hover:text-white rounded-sm"
          >
            {t.closeBtn}
          </button>
        </div>
      </div>
    </div>
  );
};

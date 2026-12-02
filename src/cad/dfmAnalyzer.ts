import * as THREE from 'three';
import {
  CadEvaluationResult,
  DfmAnalysis,
  EngineeringMaterial,
  LayerHeightCurvePoint,
  OverhangBucket,
} from '../types/cad';

export function analyzeDfmAndMass(
  evalResult: CadEvaluationResult,
  material: EngineeringMaterial,
): DfmAnalysis {
  const { metrics, features, parameters, geometry } = evalResult;
  const volumeCm3 = metrics.volumeMm3 / 1000;
  const massGrams = Number((volumeCm3 * material.densityGcm3).toFixed(2));
  const massKg = massGrams / 1000;
  const materialCostUsd = Number((massKg * material.costPerKgUsd).toFixed(2));

  // Overhang analysis from actual mesh triangles (CadQuery Z-up)
  const buckets = [
    { range: '0° – 30°', minDeg: 0, maxDeg: 30, areaMm2: 0, severity: 'safe' as const },
    { range: '30° – 45°', minDeg: 30, maxDeg: 45, areaMm2: 0, severity: 'caution' as const },
    { range: '45° – 90°', minDeg: 45, maxDeg: 90, areaMm2: 0, severity: 'support' as const },
  ];

  let totalAnalyzedArea = 0;
  let overhangAreaMm2 = 0;

  if (geometry && geometry.attributes.position) {
    const pos = geometry.attributes.position;
    const minZ = metrics.minMm[2];
    const triCount = Math.floor(pos.count / 3);
    const v0 = new THREE.Vector3();
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const n = new THREE.Vector3();

    for (let i = 0; i < triCount * 3; i += 3) {
      v0.fromBufferAttribute(pos, i);
      v1.fromBufferAttribute(pos, i + 1);
      v2.fromBufferAttribute(pos, i + 2);
      e1.subVectors(v1, v0);
      e2.subVectors(v2, v0);
      n.crossVectors(e1, e2);
      const area = 0.5 * n.length();
      if (area <= 1e-6) continue;
      n.normalize();

      // Skip bottom faces sitting directly on the build plate
      const avgZ = (v0.z + v1.z + v2.z) / 3;
      const isBuildPlateContact = n.z < -0.95 && Math.abs(avgZ - minZ) < 0.25;
      if (isBuildPlateContact) continue;

      totalAnalyzedArea += area;

      if (n.z < -0.02) {
        // Angle from vertical downward: 0 deg = straight down (90 deg overhang from vertical wall)
        // Standard slicer overhang angle from vertical wall: 0 deg = vertical wall, 90 deg = horizontal ceiling
        const overhangFromVerticalDeg = Math.max(
          0,
          Math.min(90, 90 - (Math.acos(THREE.MathUtils.clamp(-n.z, -1, 1)) * 180) / Math.PI),
        );
        if (overhangFromVerticalDeg <= 30) {
          buckets[0].areaMm2 += area;
        } else if (overhangFromVerticalDeg <= 45) {
          buckets[1].areaMm2 += area;
        } else {
          buckets[2].areaMm2 += area;
          overhangAreaMm2 += area;
        }
      } else {
        buckets[0].areaMm2 += area;
      }
    }
  }

  const denomArea = Math.max(1, totalAnalyzedArea);
  const overhangBuckets: OverhangBucket[] = buckets.map((b) => ({
    ...b,
    areaMm2: Number(b.areaMm2.toFixed(1)),
    percent: Number(((b.areaMm2 / denomArea) * 100).toFixed(1)),
  }));

  const overhangPercent = Number(((overhangAreaMm2 / denomArea) * 100).toFixed(1));
  const avgHeight = Math.max(5, metrics.boundingBoxMm[2] * 0.45);
  const estimatedSupportVolumeMm3 = Number((overhangAreaMm2 * avgHeight * 0.14).toFixed(1));

  // Additive material consumption assuming 35% infill + 3 perimeters + supports
  const effectivePolymerFactor = 0.58;
  const printPolymerCm3 = (metrics.volumeMm3 * effectivePolymerFactor + estimatedSupportVolumeMm3 * 0.35) / 1000;
  const filamentGrams = Number((printPolymerCm3 * (material.category === 'polymer' ? material.densityGcm3 : 1.24)).toFixed(1));
  const filamentLengthM = Number(((printPolymerCm3 * 1000) / (Math.PI * 0.875 * 0.875) / 1000).toFixed(2));
  const baseVolumetricRateCm3PerHr = material.category === 'polymer' ? 18.0 : 9.5;
  const estimatedPrintHours = Number(Math.max(0.25, printPolymerCm3 / baseVolumetricRateCm3PerHr + 0.18).toFixed(2));
  const printCostUsd = Number((filamentGrams * 0.045 + estimatedPrintHours * 1.85).toFixed(2));

  // Estimate minimum wall thickness from parameter hints or bounding ratio
  const wallParams = parameters.filter((p) =>
    /thick|wall|fin|rib/i.test(p.name),
  );
  const minWallEstimateMm =
    wallParams.length > 0
      ? Math.min(...wallParams.map((p) => p.value))
      : Number(Math.max(1.2, Math.min(...metrics.boundingBoxMm) * 0.25).toFixed(2));

  const layerHeights = [0.08, 0.12, 0.16, 0.2, 0.28];
  const layerCurve: LayerHeightCurvePoint[] = layerHeights.map((lh) => ({
    layerMm: lh,
    printTimeHours: Number((estimatedPrintHours * (0.2 / lh)).toFixed(2)),
    surfaceRaUm: Number((lh * 28.5).toFixed(1)),
  }));

  const additiveWarnings: DfmAnalysis['additive']['warnings'] = [];
  if (overhangPercent > 14) {
    additiveWarnings.push({
      code: 'AM-OVR-45',
      severity: 'warn',
      messageId: `${overhangPercent}% permukaan memiliki overhang >45°; aktifkan struktur support.`,
      messageEn: `${overhangPercent}% of surfaces exceed 45° overhang; enable support structures.`,
    });
  } else {
    additiveWarnings.push({
      code: 'AM-OVR-OK',
      severity: 'ok',
      messageId: 'Geometri overhang berada dalam batas aman cetak 3D mandiri.',
      messageEn: 'Overhang geometry is within self-supporting 3D print limits.',
    });
  }

  if (minWallEstimateMm < 1.5) {
    additiveWarnings.push({
      code: 'AM-WALL-THIN',
      severity: 'fail',
      messageId: `Ketebalan dinding terdeteksi ${minWallEstimateMm} mm (<1.5 mm berisiko melengkung).`,
      messageEn: `Detected wall thickness ${minWallEstimateMm} mm (<1.5 mm risks warping).`,
    });
  } else {
    additiveWarnings.push({
      code: 'AM-WALL-OK',
      severity: 'ok',
      messageId: `Ketebalan dinding minimum ${minWallEstimateMm} mm memenuhi standar manufaktur aditif.`,
      messageEn: `Minimum wall thickness ${minWallEstimateMm} mm meets additive manufacturing standards.`,
    });
  }

  // CNC Machining DFM
  const stockAllowance = 4.0;
  const stockBoxMm: [number, number, number] = [
    Number((metrics.boundingBoxMm[0] + stockAllowance).toFixed(1)),
    Number((metrics.boundingBoxMm[1] + stockAllowance).toFixed(1)),
    Number((metrics.boundingBoxMm[2] + stockAllowance).toFixed(1)),
  ];
  const stockVolumeMm3 = Number((stockBoxMm[0] * stockBoxMm[1] * stockBoxMm[2]).toFixed(1));
  const removedVolumeMm3 = Number(Math.max(0, stockVolumeMm3 - metrics.volumeMm3).toFixed(1));
  const buyToFlyRatio = Number((stockVolumeMm3 / Math.max(1, metrics.volumeMm3)).toFixed(2));
  const wastePercent = Number(((removedVolumeMm3 / Math.max(1, stockVolumeMm3)) * 100).toFixed(1));

  const holeDiaParams = parameters.filter((p) => /dia|hole|slot/i.test(p.name));
  const smallestFeature =
    holeDiaParams.length > 0 ? Math.min(...holeDiaParams.map((p) => p.value)) : 6.0;
  const recommendedMinToolMm = Number(Math.max(1.5, Math.min(12, smallestFeature * 0.85)).toFixed(1));

  const multiAxisWorkplanes = features.filter(
    (f) => f.type === 'workplane' && (f.label.includes('XZ') || f.label.includes('YZ')),
  ).length;
  const estimatedSetupCount = Math.min(6, Math.max(1, 1 + multiAxisWorkplanes));

  // MRR (Material Removal Rate) scaled by material machinability
  const mrrCm3PerMin = 12.5 * material.cncMachinability;
  const removedCm3 = removedVolumeMm3 / 1000;
  const estimatedMachiningMinutes = Number(
    (removedCm3 / mrrCm3PerMin + estimatedSetupCount * 6.5).toFixed(1),
  );
  const stockCostUsd = (stockVolumeMm3 / 1000 / 1000) * material.densityGcm3 * material.costPerKgUsd;
  const machiningCostUsd = Number((stockCostUsd + estimatedMachiningMinutes * 1.45).toFixed(2));

  const cncWarnings: DfmAnalysis['cnc']['warnings'] = [];
  if (buyToFlyRatio > 3.2) {
    cncWarnings.push({
      code: 'CNC-SCRAP',
      severity: 'warn',
      messageId: `Rasio Buy-to-Fly ${buyToFlyRatio}x (${wastePercent}% bahan terbuang); pertimbangkan cetak near-net.`,
      messageEn: `Buy-to-Fly ratio ${buyToFlyRatio}x (${wastePercent}% material removed); consider near-net forming.`,
    });
  } else {
    cncWarnings.push({
      code: 'CNC-SCRAP-OK',
      severity: 'ok',
      messageId: `Rasio Buy-to-Fly ${buyToFlyRatio}x efisien untuk pemesinan blok billet.`,
      messageEn: `Buy-to-Fly ratio ${buyToFlyRatio}x is efficient for billet CNC machining.`,
    });
  }

  if (estimatedSetupCount > 2) {
    cncWarnings.push({
      code: 'CNC-AXIS',
      severity: 'warn',
      messageId: `Memerlukan ${estimatedSetupCount} orientasi pencekaman (disarankan CNC 5-axis indexing).`,
      messageEn: `Requires ${estimatedSetupCount} fixture orientations (5-axis indexing recommended).`,
    });
  } else {
    cncWarnings.push({
      code: 'CNC-AXIS-OK',
      severity: 'ok',
      messageId: `Dapat dikerjakan dengan ${estimatedSetupCount} setup pada mesin CNC 3-axis standar.`,
      messageEn: `Machinable in ${estimatedSetupCount} setup(s) on standard 3-axis CNC mills.`,
    });
  }

  return {
    material,
    massGrams,
    massKg: Number(massKg.toFixed(4)),
    materialCostUsd,
    additive: {
      overhangBuckets,
      overhangAreaMm2: Number(overhangAreaMm2.toFixed(1)),
      overhangPercent,
      estimatedSupportVolumeMm3,
      filamentGrams,
      filamentLengthM,
      estimatedPrintHours,
      printCostUsd,
      minWallEstimateMm,
      warnings: additiveWarnings,
      layerCurve,
    },
    cnc: {
      stockBoxMm,
      stockVolumeMm3,
      removedVolumeMm3,
      buyToFlyRatio,
      wastePercent,
      recommendedMinToolMm,
      estimatedSetupCount,
      estimatedMachiningMinutes,
      machiningCostUsd,
      warnings: cncWarnings,
    },
  };
}

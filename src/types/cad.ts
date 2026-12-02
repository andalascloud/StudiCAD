import type * as THREE from 'three';

export type Language = 'id' | 'en';

export type WorkspaceTab = 'studio' | 'analysis' | 'versions' | 'sync' | 'docs';

export type ViewportRenderMode = 'pbr' | 'wireframe' | 'overhang' | 'cnc';

export type CameraPreset = 'iso' | 'top' | 'front' | 'right';

export interface CadParameter {
  name: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  line: number;
  description?: string;
}

export interface FeatureNode {
  id: string;
  type:
    | 'workplane'
    | 'box'
    | 'cylinder'
    | 'sphere'
    | 'extrude'
    | 'cut'
    | 'hole'
    | 'cboreHole'
    | 'cskHole'
    | 'fillet'
    | 'chamfer'
    | 'union'
    | 'intersect'
    | 'transform'
    | 'assembly';
  label: string;
  details: string;
  params?: Record<string, number | string>;
}

export interface PartComponent {
  name: string;
  geometry: THREE.BufferGeometry;
  colorHex?: string;
}

export interface CadEvaluationResult {
  success: boolean;
  error?: string;
  errorLine?: number;
  geometry: THREE.BufferGeometry | null;
  parts: PartComponent[];
  parameters: CadParameter[];
  features: FeatureNode[];
  metrics: {
    volumeMm3: number;
    surfaceAreaMm2: number;
    boundingBoxMm: [number, number, number];
    minMm: [number, number, number];
    maxMm: [number, number, number];
    centerOfMassMm: [number, number, number];
    triangleCount: number;
    vertexCount: number;
    compileTimeMs: number;
    watertightEstimate: boolean;
  };
  logs: string[];
}

export interface EngineeringMaterial {
  id: string;
  name: string;
  category: 'metal' | 'polymer';
  densityGcm3: number;
  tensileStrengthMpa: number;
  costPerKgUsd: number;
  cncMachinability: number; // 0.2 - 1.0 (higher = faster/easier)
  printabilityScore: number; // 0 - 100
  colorHex: string;
  metalness: number;
  roughness: number;
}

export interface OverhangBucket {
  range: string;
  minDeg: number;
  maxDeg: number;
  areaMm2: number;
  percent: number;
  severity: 'safe' | 'caution' | 'support';
}

export interface LayerHeightCurvePoint {
  layerMm: number;
  printTimeHours: number;
  surfaceRaUm: number;
}

export interface DfmAnalysis {
  material: EngineeringMaterial;
  massGrams: number;
  massKg: number;
  materialCostUsd: number;
  additive: {
    overhangBuckets: OverhangBucket[];
    overhangAreaMm2: number;
    overhangPercent: number;
    estimatedSupportVolumeMm3: number;
    filamentGrams: number;
    filamentLengthM: number;
    estimatedPrintHours: number;
    printCostUsd: number;
    minWallEstimateMm: number;
    warnings: Array<{ code: string; severity: 'ok' | 'warn' | 'fail'; messageId: string; messageEn: string }>;
    layerCurve: LayerHeightCurvePoint[];
  };
  cnc: {
    stockBoxMm: [number, number, number];
    stockVolumeMm3: number;
    removedVolumeMm3: number;
    buyToFlyRatio: number;
    wastePercent: number;
    recommendedMinToolMm: number;
    estimatedSetupCount: number;
    estimatedMachiningMinutes: number;
    machiningCostUsd: number;
    warnings: Array<{ code: string; severity: 'ok' | 'warn' | 'fail'; messageId: string; messageEn: string }>;
  };
}

export interface CommitNode {
  commitId: string;
  parentId: string | null;
  branch: string;
  author: string;
  timestamp: string;
  message: string;
  code: string;
  materialId: string;
  volumeMm3: number;
  boundingBoxMm: [number, number, number];
  encrypted?: boolean;
}

export interface EncryptedEnvelope {
  commitId: string;
  parentId: string | null;
  branch: string;
  author: string;
  timestamp: string;
  keyFingerprint: string;
  salt: string;
  iv: string;
  ciphertext: string;
  summary?: {
    volumeMm3?: number;
    boundingBoxMm?: [number, number, number];
    triangleCount?: number;
  };
}

export interface StarterTemplate {
  id: string;
  nameId: string;
  nameEn: string;
  category: string;
  recommendedMaterialId: string;
  code: string;
}

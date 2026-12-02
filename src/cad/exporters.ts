import JSZip from 'jszip';
import * as THREE from 'three';
import { CadEvaluationResult, DfmAnalysis, EngineeringMaterial } from '../types/cad';

interface IndexedMeshData {
  vertices: Array<[number, number, number]>;
  triangles: Array<[number, number, number]>;
  normals: Array<[number, number, number]>;
}

function extractIndexedMesh(geometry: THREE.BufferGeometry): IndexedMeshData {
  const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = nonIndexed.attributes.position;
  const triCount = Math.floor(pos.count / 3);

  const vertexMap = new Map<string, number>();
  const vertices: Array<[number, number, number]> = [];
  const triangles: Array<[number, number, number]> = [];
  const normals: Array<[number, number, number]> = [];

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const n = new THREE.Vector3();

  const getVertIdx = (x: number, y: number, z: number): number => {
    const rx = Number(x.toFixed(4));
    const ry = Number(y.toFixed(4));
    const rz = Number(z.toFixed(4));
    const key = `${rx},${ry},${rz}`;
    const existing = vertexMap.get(key);
    if (existing !== undefined) return existing;
    const idx = vertices.length;
    vertices.push([rx, ry, rz]);
    vertexMap.set(key, idx);
    return idx;
  };

  for (let i = 0; i < triCount * 3; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);

    ab.subVectors(b, a);
    ac.subVectors(c, a);
    n.crossVectors(ab, ac).normalize();

    const ia = getVertIdx(a.x, a.y, a.z);
    const ib = getVertIdx(b.x, b.y, b.z);
    const ic = getVertIdx(c.x, c.y, c.z);

    triangles.push([ia, ib, ic]);
    normals.push([
      Number((Number.isFinite(n.x) ? n.x : 0).toFixed(6)),
      Number((Number.isFinite(n.y) ? n.y : 0).toFixed(6)),
      Number((Number.isFinite(n.z) ? n.z : 1).toFixed(6)),
    ]);
  }

  if (nonIndexed !== geometry) {
    nonIndexed.dispose();
  }

  return { vertices, triangles, normals };
}

export function exportToStlBinary(geometry: THREE.BufferGeometry, partName = 'StudioCAD_Part'): Blob {
  const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = nonIndexed.attributes.position;
  const triCount = Math.floor(pos.count / 3);
  const bufferLength = 84 + triCount * 50;
  const buffer = new ArrayBuffer(bufferLength);
  const view = new DataView(buffer);

  const headerText = `StudioCAD Binary STL | ${partName} | Units=mm`;
  for (let i = 0; i < 80; i++) {
    view.setUint8(i, i < headerText.length ? headerText.charCodeAt(i) : 32);
  }
  view.setUint32(80, triCount, true);

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const n = new THREE.Vector3();

  let offset = 84;
  for (let i = 0; i < triCount * 3; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    n.crossVectors(ab, ac).normalize();

    view.setFloat32(offset, Number.isFinite(n.x) ? n.x : 0, true);
    view.setFloat32(offset + 4, Number.isFinite(n.y) ? n.y : 0, true);
    view.setFloat32(offset + 8, Number.isFinite(n.z) ? n.z : 1, true);

    view.setFloat32(offset + 12, a.x, true);
    view.setFloat32(offset + 16, a.y, true);
    view.setFloat32(offset + 20, a.z, true);

    view.setFloat32(offset + 24, b.x, true);
    view.setFloat32(offset + 28, b.y, true);
    view.setFloat32(offset + 32, b.z, true);

    view.setFloat32(offset + 36, c.x, true);
    view.setFloat32(offset + 40, c.y, true);
    view.setFloat32(offset + 44, c.z, true);

    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }

  if (nonIndexed !== geometry) nonIndexed.dispose();
  return new Blob([buffer], { type: 'application/sla' });
}

export function exportToAmf(
  geometry: THREE.BufferGeometry,
  partName: string,
  material: EngineeringMaterial,
): Blob {
  const { vertices, triangles } = extractIndexedMesh(geometry);
  const color = new THREE.Color(material.colorHex);

  const lines: string[] = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<amf unit="millimeter" version="1.1">',
    `  <metadata type="name">${escapeXml(partName)}</metadata>`,
    '  <metadata type="producer">StudioCAD Parametric CadQuery Engine</metadata>',
    '  <material id="1">',
    `    <metadata type="name">${escapeXml(material.name)}</metadata>`,
    `    <color><r>${color.r.toFixed(3)}</r><g>${color.g.toFixed(3)}</g><b>${color.b.toFixed(3)}</b><a>1.0</a></color>`,
    '  </material>',
    '  <object id="0">',
    '    <mesh>',
    '      <vertices>',
  ];

  for (const [x, y, z] of vertices) {
    lines.push(`        <vertex><coordinates><x>${x}</x><y>${y}</y><z>${z}</z></coordinates></vertex>`);
  }

  lines.push('      </vertices>');
  lines.push('      <volume materialid="1">');

  for (const [v1, v2, v3] of triangles) {
    lines.push(`        <triangle><v1>${v1}</v1><v2>${v2}</v2><v3>${v3}</v3></triangle>`);
  }

  lines.push('      </volume>');
  lines.push('    </mesh>');
  lines.push('  </object>');
  lines.push('</amf>');

  return new Blob([lines.join('\n')], { type: 'application/x-amf' });
}

export async function exportTo3mf(
  geometry: THREE.BufferGeometry,
  partName: string,
  material: EngineeringMaterial,
): Promise<Blob> {
  const { vertices, triangles } = extractIndexedMesh(geometry);
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`,
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`,
  );

  const modelLines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
    `  <metadata name="Title">${escapeXml(partName)}</metadata>`,
    '  <metadata name="Designer">StudioCAD Parametric CadQuery Engine</metadata>',
    `  <metadata name="Material">${escapeXml(material.name)}</metadata>`,
    '  <resources>',
    '    <basematerials id="1">',
    `      <base name="${escapeXml(material.name)}" displaycolor="${material.colorHex.toUpperCase()}" />`,
    '    </basematerials>',
    '    <object id="2" type="model" pid="1" pindex="0">',
    '      <mesh>',
    '        <vertices>',
  ];

  for (const [x, y, z] of vertices) {
    modelLines.push(`          <vertex x="${x}" y="${y}" z="${z}" />`);
  }

  modelLines.push('        </vertices>');
  modelLines.push('        <triangles>');

  for (const [v1, v2, v3] of triangles) {
    modelLines.push(`          <triangle v1="${v1}" v2="${v2}" v3="${v3}" />`);
  }

  modelLines.push('        </triangles>');
  modelLines.push('      </mesh>');
  modelLines.push('    </object>');
  modelLines.push('  </resources>');
  modelLines.push('  <build>');
  modelLines.push('    <item objectid="2" />');
  modelLines.push('  </build>');
  modelLines.push('</model>');

  zip.file('3D/3dmodel.model', modelLines.join('\n'));
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml' });
}

export function exportToStepAp214(
  geometry: THREE.BufferGeometry,
  partName = 'StudioCAD_Part',
): Blob {
  const { vertices, triangles } = extractIndexedMesh(geometry);
  const now = new Date().toISOString().replace(/\.\d+Z$/, '');
  const safeName = partName.replace(/[^a-zA-Z0-9_-]/g, '_');

  const lines: string[] = [
    'ISO-10303-21;',
    'HEADER;',
    `FILE_DESCRIPTION(('STEP AP214 Faceted B-Rep Export from StudioCAD'),'2;1');`,
    `FILE_NAME('${safeName}.step','${now}',('StudioCAD Engineer'),('Engineering Team'),'StudioCAD CadQuery Kernel','StudioCAD','');`,
    `FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));`,
    'ENDSEC;',
    'DATA;',
    `#1=APPLICATION_CONTEXT('automotive design');`,
    `#2=APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#1);`,
    `#3=PRODUCT_CONTEXT('',#1,'mechanical');`,
    `#4=PRODUCT('${safeName}','${safeName}','Parametric CadQuery Model',(#3));`,
    `#5=PRODUCT_DEFINITION_FORMATION('1','',#4);`,
    `#6=PRODUCT_DEFINITION_CONTEXT('part definition',#1,'design');`,
    `#7=PRODUCT_DEFINITION('design','',#5,#6);`,
    `#8=PRODUCT_DEFINITION_SHAPE('','',#7);`,
    `#9=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));`,
    `#10=(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.));`,
    `#11=(NAMED_UNIT(*)SOLID_ANGLE_UNIT()SI_UNIT($,.STERADIAN.));`,
    `#12=UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(0.01),#9,'distance_accuracy_value','confusion accuracy');`,
    `#13=(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#12))GLOBAL_UNIT_ASSIGNED_CONTEXT((#9,#10,#11))REPRESENTATION_CONTEXT('Context3D','3D Context'));`,
  ];

  let nextId = 20;
  const pointEntityIds: number[] = [];
  for (const [x, y, z] of vertices) {
    const id = nextId++;
    pointEntityIds.push(id);
    lines.push(`#${id}=CARTESIAN_POINT('',(${x},${y},${z}));`);
  }

  const faceEntityIds: number[] = [];
  for (const [i1, i2, i3] of triangles) {
    const p1 = pointEntityIds[i1];
    const p2 = pointEntityIds[i2];
    const p3 = pointEntityIds[i3];
    const polyId = nextId++;
    const boundId = nextId++;
    const faceId = nextId++;
    lines.push(`#${polyId}=POLY_LOOP('',(#${p1},#${p2},#${p3}));`);
    lines.push(`#${boundId}=FACE_OUTER_BOUND('',#${polyId},.T.);`);
    lines.push(`#${faceId}=FACE_SURFACE('',#${boundId},#14,.T.);`);
    faceEntityIds.push(faceId);
  }

  const originId = nextId++;
  const dirZId = nextId++;
  const dirXId = nextId++;
  const axisId = nextId++;
  lines.push(`#${originId}=CARTESIAN_POINT('',(0.,0.,0.));`);
  lines.push(`#${dirZId}=DIRECTION('',(0.,0.,1.));`);
  lines.push(`#${dirXId}=DIRECTION('',(1.,0.,0.));`);
  lines.push(`#${axisId}=AXIS2_PLACEMENT_3D('',#${originId},#${dirZId},#${dirXId});`);
  lines.push(`#14=PLANE('',#${axisId});`);

  const shellId = nextId++;
  const brepId = nextId++;
  const shapeRepId = nextId++;
  lines.push(`#${shellId}=CLOSED_SHELL('',(${faceEntityIds.map((id) => `#${id}`).join(',')}));`);
  lines.push(`#${brepId}=FACETED_BREP('${safeName}',#${shellId});`);
  lines.push(`#${shapeRepId}=FACETED_BREP_SHAPE_REPRESENTATION('${safeName}',(#${brepId},#${axisId}),#13);`);
  lines.push(`#${nextId++}=SHAPE_DEFINITION_REPRESENTATION(#8,#${shapeRepId});`);
  lines.push('ENDSEC;');
  lines.push('END-ISO-10303-21;');

  return new Blob([lines.join('\n')], { type: 'application/step' });
}

export function exportEngineeringReportJson(
  partName: string,
  evalResult: CadEvaluationResult,
  dfm: DfmAnalysis,
): Blob {
  const report = {
    schema: 'studiocad.engineering-report.v1',
    exportedAt: new Date().toISOString(),
    partName,
    material: dfm.material,
    parameters: evalResult.parameters.map(({ name, value, unit }) => ({ name, value, unit })),
    geometryMetrics: evalResult.metrics,
    massGrams: dfm.massGrams,
    materialCostUsd: dfm.materialCostUsd,
    additiveDfm: dfm.additive,
    cncDfm: dfm.cnc,
    featureTree: evalResult.features,
  };
  return new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
}

export function exportEngineeringReportCsv(
  partName: string,
  evalResult: CadEvaluationResult,
  dfm: DfmAnalysis,
): Blob {
  const rows: string[][] = [
    ['Section', 'Metric', 'Value', 'Unit'],
    ['Part', 'Name', partName, ''],
    ['Part', 'Material', dfm.material.name, ''],
    ['Geometry', 'Volume', String(evalResult.metrics.volumeMm3), 'mm3'],
    ['Geometry', 'SurfaceArea', String(evalResult.metrics.surfaceAreaMm2), 'mm2'],
    ['Geometry', 'BoundingBoxX', String(evalResult.metrics.boundingBoxMm[0]), 'mm'],
    ['Geometry', 'BoundingBoxY', String(evalResult.metrics.boundingBoxMm[1]), 'mm'],
    ['Geometry', 'BoundingBoxZ', String(evalResult.metrics.boundingBoxMm[2]), 'mm'],
    ['Geometry', 'Triangles', String(evalResult.metrics.triangleCount), 'count'],
    ['Mass', 'EstimatedMass', String(dfm.massGrams), 'g'],
    ['Mass', 'MaterialCost', String(dfm.materialCostUsd), 'USD'],
    ['Additive', 'OverhangPercent', String(dfm.additive.overhangPercent), '%'],
    ['Additive', 'SupportVolume', String(dfm.additive.estimatedSupportVolumeMm3), 'mm3'],
    ['Additive', 'FilamentGrams', String(dfm.additive.filamentGrams), 'g'],
    ['Additive', 'PrintTimeHours', String(dfm.additive.estimatedPrintHours), 'h'],
    ['CNC', 'BuyToFlyRatio', String(dfm.cnc.buyToFlyRatio), 'ratio'],
    ['CNC', 'WastePercent', String(dfm.cnc.wastePercent), '%'],
    ['CNC', 'MinEndmillDiameter', String(dfm.cnc.recommendedMinToolMm), 'mm'],
    ['CNC', 'MachiningTime', String(dfm.cnc.estimatedMachiningMinutes), 'min'],
    ['CNC', 'MachiningCost', String(dfm.cnc.machiningCostUsd), 'USD'],
  ];

  for (const p of evalResult.parameters) {
    rows.push(['Parameter', p.name, String(p.value), p.unit]);
  }

  const csv = rows
    .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n');
  return new Blob([csv], { type: 'text/csv;charset=utf-8' });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Box,
  ChevronDown,
  ChevronUp,
  Eye,
  Grid,
  Layers,
  Maximize2,
  Scissors,
} from 'lucide-react';
import { getCopy } from '../data/i18n';
import {
  CadEvaluationResult,
  CameraPreset,
  EngineeringMaterial,
  Language,
  ViewportRenderMode,
} from '../types/cad';

interface CadViewport3DProps {
  evalResult: CadEvaluationResult;
  material: EngineeringMaterial;
  language: Language;
  renderMode: ViewportRenderMode;
  onRenderModeChange: (mode: ViewportRenderMode) => void;
}

// Reusable scratch vectors (zero GC in render loop)
const _targetCamPos = new THREE.Vector3();
const _targetCtrl = new THREE.Vector3();
const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _n = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createBuildPlateTexture(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0e141c';
  ctx.fillRect(0, 0, size, size);

  const cells = 24;
  const step = size / cells;

  // Minor grid lines (10mm)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= cells; i++) {
    const p = i * step;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  // Major grid lines every 4 cells
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i <= cells; i += 4) {
    const p = i * step;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  // Center axes highlight
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(size / 2, 0);
  ctx.lineTo(size / 2, size);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, size / 2);
  ctx.lineTo(size, size / 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.22)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildVertexColoredAnalysisGeometry(
  sourceGeom: THREE.BufferGeometry,
  mode: 'overhang' | 'cnc',
  minZ: number,
): THREE.BufferGeometry {
  const geom = sourceGeom.index ? sourceGeom.toNonIndexed() : sourceGeom.clone();
  const pos = geom.attributes.position;
  const count = pos.count;
  const colors = new Float32Array(count * 3);

  const safeColor = new THREE.Color('#10b981');
  const cautionColor = new THREE.Color('#f59e0b');
  const warnColor = new THREE.Color('#ef4444');
  const cncTopColor = new THREE.Color('#38bdf8');
  const cncWallColor = new THREE.Color('#94a3b8');
  const cncUndercutColor = new THREE.Color('#f59e0b');
  const basePlateColor = new THREE.Color('#475569');

  for (let i = 0; i < count; i += 3) {
    _v0.fromBufferAttribute(pos, i);
    _v1.fromBufferAttribute(pos, i + 1);
    _v2.fromBufferAttribute(pos, i + 2);
    _e1.subVectors(_v1, _v0);
    _e2.subVectors(_v2, _v0);
    _n.crossVectors(_e1, _e2).normalize();

    const avgZ = (_v0.z + _v1.z + _v2.z) / 3;
    const isBottom = _n.z < -0.95 && Math.abs(avgZ - minZ) < 0.25;

    let c = safeColor;
    if (mode === 'overhang') {
      if (isBottom) {
        c = basePlateColor;
      } else if (_n.z < -0.02) {
        const overhangDeg = Math.max(
          0,
          Math.min(90, 90 - (Math.acos(THREE.MathUtils.clamp(-_n.z, -1, 1)) * 180) / Math.PI),
        );
        if (overhangDeg > 45) c = warnColor;
        else if (overhangDeg > 30) c = cautionColor;
        else c = safeColor;
      } else {
        c = safeColor;
      }
    } else {
      // CNC 3-axis accessibility mode
      if (_n.z > 0.35) c = cncTopColor;
      else if (_n.z >= -0.08) c = cncWallColor;
      else if (isBottom) c = basePlateColor;
      else c = cncUndercutColor;
    }

    for (let k = 0; k < 3; k++) {
      const idx = (i + k) * 3;
      colors[idx] = c.r;
      colors[idx + 1] = c.g;
      colors[idx + 2] = c.b;
    }
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  return geom;
}

export const CadViewport3D: React.FC<CadViewport3DProps> = ({
  evalResult,
  material,
  language,
  renderMode,
  onRenderModeChange,
}) => {
  const t = getCopy(language).studio.viewport;
  const mountRef = useRef<HTMLDivElement>(null);

  const [showEdges, setShowEdges] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [showBbox, setShowBbox] = useState(false);
  const [isOrtho, setIsOrtho] = useState(false);
  const [sectionPercent, setSectionPercent] = useState(100);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [contextLost, setContextLost] = useState(false);

  // Refs to interact with persistent Three.js objects without re-mounting WebGL
  const sceneRef = useRef<{
    scene: THREE.Scene;
    renderer: THREE.WebGLRenderer;
    perspCam: THREE.PerspectiveCamera;
    orthoCam: THREE.OrthographicCamera;
    activeCam: THREE.PerspectiveCamera | THREE.OrthographicCamera;
    controls: OrbitControls;
    cadRoot: THREE.Group;
    gridMesh: THREE.Mesh;
    shadowPlane: THREE.Mesh;
    bboxHelper: THREE.Box3Helper | null;
    clipPlane: THREE.Plane;
    requestRender: () => void;
    transitionActive: boolean;
    modelCenterY: number;
    modelRadius: number;
    partMinZ: number;
    partMaxZ: number;
  } | null>(null);

  // Initialize WebGL Scene Once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(320, container.clientWidth);
    const height = Math.max(240, container.clientHeight);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.localClippingEnabled = true;

    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0B0F14');
    scene.fog = new THREE.FogExp2('#0B0F14', 0.0014);

    // Studio environment reflection
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    pmremGenerator.dispose();

    // Cameras
    const aspect = width / height;
    const perspCam = new THREE.PerspectiveCamera(42, aspect, 0.5, 4000);
    perspCam.position.set(140, 115, 145);

    const frustum = 140;
    const orthoCam = new THREE.OrthographicCamera(
      (-frustum * aspect) / 2,
      (frustum * aspect) / 2,
      frustum / 2,
      -frustum / 2,
      0.5,
      4000,
    );
    orthoCam.position.copy(perspCam.position);

    const controls = new OrbitControls(perspCam, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 20;
    controls.maxDistance = 900;
    controls.target.set(0, 22, 0);

    // 3-Point Studio Lighting
    const hemiLight = new THREE.HemisphereLight('#bfd8f8', '#141922', 0.75);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#fff5e6', 2.2);
    keyLight.position.set(140, 220, 160);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 20;
    keyLight.shadow.camera.far = 650;
    keyLight.shadow.camera.left = -140;
    keyLight.shadow.camera.right = 140;
    keyLight.shadow.camera.top = 140;
    keyLight.shadow.camera.bottom = -140;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#93c5fd', 0.95);
    rimLight.position.set(-150, 90, -140);
    scene.add(rimLight);

    // Build Plate & Contact Shadow
    const plateTex = createBuildPlateTexture();
    plateTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const gridGeo = new THREE.PlaneGeometry(240, 240);
    gridGeo.rotateX(-Math.PI / 2);
    const gridMat = new THREE.MeshStandardMaterial({
      map: plateTex,
      roughness: 0.85,
      metalness: 0.1,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const gridMesh = new THREE.Mesh(gridGeo, gridMat);
    gridMesh.position.y = -0.04;
    gridMesh.receiveShadow = !isSoftwareGl;
    scene.add(gridMesh);

    const shadowTex = createContactShadowTexture();
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(140, 140).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      }),
    );
    shadowPlane.position.y = 0.02;
    scene.add(shadowPlane);

    // Axes triad in bottom-left origin
    const axes = new THREE.AxesHelper(28);
    axes.position.set(-105, 0.2, 105);
    scene.add(axes);

    // CAD Geometry Root (rotated -90° around X so CadQuery Z-up aligns with Three.js Y-up)
    const cadRoot = new THREE.Group();
    cadRoot.rotation.x = -Math.PI / 2;
    scene.add(cadRoot);

    const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 500);

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    }

    function requestRender() {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((now) => {
        renderDirty = false;
        const delta = Math.min(0.1, (now - lastTime) / 1000);
        lastTime = now;
        const ctx = sceneRef.current;
        if (ctx) {
          if (ctx.transitionActive) {
            const cam = ctx.activeCam;
            const lambda = 10;
            cam.position.x = THREE.MathUtils.damp(cam.position.x, _targetCamPos.x, lambda, delta);
            cam.position.y = THREE.MathUtils.damp(cam.position.y, _targetCamPos.y, lambda, delta);
            cam.position.z = THREE.MathUtils.damp(cam.position.z, _targetCamPos.z, lambda, delta);
            ctx.controls.target.x = THREE.MathUtils.damp(ctx.controls.target.x, _targetCtrl.x, lambda, delta);
            ctx.controls.target.y = THREE.MathUtils.damp(ctx.controls.target.y, _targetCtrl.y, lambda, delta);
            ctx.controls.target.z = THREE.MathUtils.damp(ctx.controls.target.z, _targetCtrl.z, lambda, delta);

            if (
              cam.position.distanceTo(_targetCamPos) < 0.25 &&
              ctx.controls.target.distanceTo(_targetCtrl) < 0.25
            ) {
              cam.position.copy(_targetCamPos);
              ctx.controls.target.copy(_targetCtrl);
              ctx.transitionActive = false;
            } else {
              renderDirty = true;
            }
          }
          ctx.controls.update();
          renderer.render(scene, ctx.activeCam);
        }

        const done = () => {
          renderBusy = false;
          if (renderDirty) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    sceneRef.current = {
      scene,
      renderer,
      perspCam,
      orthoCam,
      activeCam: perspCam,
      controls,
      cadRoot,
      gridMesh,
      shadowPlane,
      bboxHelper: null,
      clipPlane,
      requestRender,
      transitionActive: false,
      modelCenterY: 20,
      modelRadius: 65,
      partMinZ: 0,
      partMaxZ: 50,
    };

    const onControlChange = () => requestRender();
    const onControlStart = () => {
      if (sceneRef.current) sceneRef.current.transitionActive = false;
    };
    controls.addEventListener('change', onControlChange);
    controls.addEventListener('start', onControlStart);

    const canvasEl = renderer.domElement;
    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
      requestRender();
    };
    canvasEl.addEventListener('webglcontextlost', onContextLost);
    canvasEl.addEventListener('webglcontextrestored', onContextRestored);

    const resizeObserver = new ResizeObserver(() => {
      const ctx = sceneRef.current;
      if (!ctx || !container) return;
      const w = Math.max(320, container.clientWidth);
      const h = Math.max(240, container.clientHeight);
      const asp = w / h;
      ctx.perspCam.aspect = asp;
      ctx.perspCam.updateProjectionMatrix();

      const f = ctx.modelRadius * 2.4;
      ctx.orthoCam.left = (-f * asp) / 2;
      ctx.orthoCam.right = (f * asp) / 2;
      ctx.orthoCam.top = f / 2;
      ctx.orthoCam.bottom = -f / 2;
      ctx.orthoCam.updateProjectionMatrix();

      ctx.renderer.setSize(w, h);
      ctx.requestRender();
    });
    resizeObserver.observe(container);

    if (!isSoftwareGl) {
      renderer.compile(scene, perspCam);
    }
    requestRender();

    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('change', onControlChange);
      controls.removeEventListener('start', onControlStart);
      canvasEl.removeEventListener('webglcontextlost', onContextLost);
      canvasEl.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      plateTex.dispose();
      shadowTex.dispose();
      gridGeo.dispose();
      gridMat.dispose();
      renderer.dispose();
      if (canvasEl.parentNode === container) {
        container.removeChild(canvasEl);
      }
      sceneRef.current = null;
    };
  }, []);

  // Rebuild 3D Meshes when Geometry, Material, RenderMode, Edges, Grid, or Section changes
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    // Dispose old CAD children
    while (ctx.cadRoot.children.length > 0) {
      const child = ctx.cadRoot.children[0];
      ctx.cadRoot.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
    }
    if (ctx.bboxHelper) {
      ctx.scene.remove(ctx.bboxHelper);
      ctx.bboxHelper.dispose();
      ctx.bboxHelper = null;
    }

    ctx.gridMesh.visible = showGrid;
    ctx.shadowPlane.visible = showGrid;

    if (!evalResult.geometry) {
      ctx.requestRender();
      return;
    }

    const srcGeom = evalResult.geometry;
    srcGeom.computeBoundingBox();
    const bb = srcGeom.boundingBox!;
    const minZ = bb.min.z;
    const maxZ = bb.max.z;
    const heightZ = Math.max(1, maxZ - minZ);
    const size = new THREE.Vector3();
    bb.getSize(size);
    const center = new THREE.Vector3();
    bb.getCenter(center);

    // Ground the part on build plate (y = 0 in Three.js world) by shifting cadRoot Y = -minZ
    ctx.cadRoot.position.y = -minZ;
    ctx.partMinZ = 0;
    ctx.partMaxZ = heightZ;
    ctx.modelCenterY = heightZ / 2;
    ctx.modelRadius = Math.max(30, size.length() * 0.65);

    // Update clipping plane height
    const cutY = sectionPercent >= 99.5 ? 500 : (sectionPercent / 100) * heightZ + 0.05;
    ctx.clipPlane.set(new THREE.Vector3(0, -1, 0), cutY);

    let displayGeom: THREE.BufferGeometry;
    let meshMat: THREE.Material;

    if (renderMode === 'overhang' || renderMode === 'cnc') {
      displayGeom = buildVertexColoredAnalysisGeometry(srcGeom, renderMode, minZ);
      meshMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.45,
        metalness: 0.15,
        side: THREE.DoubleSide,
        clippingPlanes: [ctx.clipPlane],
        clipShadows: true,
      });
    } else if (renderMode === 'wireframe') {
      displayGeom = srcGeom.clone();
      meshMat = new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        wireframe: true,
        transparent: true,
        opacity: 0.35,
        clippingPlanes: [ctx.clipPlane],
      });
    } else {
      displayGeom = srcGeom.clone();
      meshMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(material.colorHex),
        metalness: material.metalness,
        roughness: material.roughness,
        clearcoat: material.category === 'polymer' ? 0.28 : 0.05,
        clearcoatRoughness: 0.35,
        anisotropy: material.category === 'metal' ? 0.65 : 0,
        side: THREE.DoubleSide,
        clippingPlanes: [ctx.clipPlane],
        clipShadows: true,
      });
    }

    const solidMesh = new THREE.Mesh(displayGeom, meshMat);
    solidMesh.castShadow = true;
    solidMesh.receiveShadow = true;
    ctx.cadRoot.add(solidMesh);

    if (showEdges || renderMode === 'wireframe') {
      const edgesGeom = new THREE.EdgesGeometry(srcGeom, 18);
      const edgesMat = new THREE.LineBasicMaterial({
        color: renderMode === 'wireframe' ? '#f59e0b' : '#0f172a',
        transparent: true,
        opacity: renderMode === 'wireframe' ? 0.9 : 0.55,
        clippingPlanes: [ctx.clipPlane],
      });
      const edgesLine = new THREE.LineSegments(edgesGeom, edgesMat);
      ctx.cadRoot.add(edgesLine);
    }

    // Contact shadow scale
    const footprint = Math.max(40, Math.max(size.x, size.y) * 1.45);
    ctx.shadowPlane.scale.set(footprint / 140, 1, footprint / 140);

    // Optional Bounding Box helper in world space
    if (showBbox) {
      const worldBox = new THREE.Box3(
        new THREE.Vector3(bb.min.x, 0, -bb.max.y),
        new THREE.Vector3(bb.max.x, heightZ, -bb.min.y),
      );
      const helper = new THREE.Box3Helper(worldBox, new THREE.Color('#f59e0b'));
      ctx.scene.add(helper);
      ctx.bboxHelper = helper;
    }

    ctx.requestRender();
  }, [evalResult, material, renderMode, showEdges, showGrid, showBbox, sectionPercent]);

  // Camera Orthographic / Perspective switch
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const prevCam = ctx.activeCam;
    const nextCam = isOrtho ? ctx.orthoCam : ctx.perspCam;
    nextCam.position.copy(prevCam.position);
    if (nextCam instanceof THREE.OrthographicCamera) {
      const w = ctx.renderer.domElement.clientWidth || 800;
      const h = ctx.renderer.domElement.clientHeight || 600;
      const asp = w / h;
      const dist = prevCam.position.distanceTo(ctx.controls.target);
      const f = Math.max(40, dist * 0.8);
      nextCam.left = (-f * asp) / 2;
      nextCam.right = (f * asp) / 2;
      nextCam.top = f / 2;
      nextCam.bottom = -f / 2;
      nextCam.updateProjectionMatrix();
    }
    ctx.activeCam = nextCam;
    ctx.controls.object = nextCam;
    ctx.controls.update();
    ctx.requestRender();
  }, [isOrtho]);

  const applyCameraPreset = (preset: CameraPreset) => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const d = Math.max(95, ctx.modelRadius * 2.5);
    const cy = ctx.modelCenterY;
    _targetCtrl.set(0, cy, 0);

    if (preset === 'top') {
      _targetCamPos.set(0, cy + d * 1.15, 0.01);
    } else if (preset === 'front') {
      _targetCamPos.set(0, cy, d * 1.15);
    } else if (preset === 'right') {
      _targetCamPos.set(d * 1.15, cy, 0);
    } else {
      _targetCamPos.set(d * 0.78, cy + d * 0.62, d * 0.82);
    }
    ctx.transitionActive = true;
    ctx.requestRender();
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0B0F14] select-none">
      {/* Dedicated isolated WebGL canvas container */}
      <div ref={mountRef} className="w-full h-full" />

      {/* Top-left subtle orientation / legend overlay */}
      <div className="pointer-events-none absolute top-3 left-3 flex flex-col gap-1.5 z-10">
        <div className="bg-[#131922]/90 border border-[#222B38] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-300 flex items-center gap-2">
          <span>{evalResult.metrics.boundingBoxMm.join(' × ')} mm</span>
          <span className="text-slate-600">·</span>
          <span>{evalResult.metrics.triangleCount.toLocaleString()} tris</span>
        </div>

        {(renderMode === 'overhang' || renderMode === 'cnc') && (
          <div className="bg-[#131922]/90 border border-[#222B38] rounded-md px-2.5 py-1.5 text-[11px] text-slate-300 flex items-center gap-3">
            {renderMode === 'overhang' ? (
              <>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" />
                  0–30°
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" />
                  30–45°
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-red-500 inline-block" />
                  &gt;45° Support
                </span>
              </>
            ) : (
              <>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-sky-400 inline-block" />
                  3-Axis Top
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-slate-400 inline-block" />
                  Vertical Wall
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" />
                  Undercut / Side
                </span>
              </>
            )}
          </div>
        )}
      </div>

      {/* WebGL fallback notice if context lost */}
      {contextLost && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0B0F14]/95 text-slate-300 text-sm">
          WebGL rendering context paused — restoring viewport...
        </div>
      )}

      {/* Collapsible Unified Bottom Control Dock */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center max-w-[96%]">
        <button
          type="button"
          onClick={() => setDockCollapsed((v) => !v)}
          className="mb-1.5 flex items-center gap-1.5 px-3 py-1 rounded-t-md bg-[#131922] border border-[#222B38] text-[11px] font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
        >
          {dockCollapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          <span>{dockCollapsed ? t.showControls : t.hideControls}</span>
        </button>

        {!dockCollapsed && (
          <div className="bg-[#131922]/95 border border-[#222B38] rounded-lg px-3 py-2 shadow-xl flex flex-wrap items-center justify-center gap-3">
            {/* Render Mode Switcher */}
            <div className="flex items-center gap-1 bg-[#0B0F14] p-0.5 rounded-md border border-[#222B38]">
              {(
                [
                  { id: 'pbr', label: t.modePbr },
                  { id: 'wireframe', label: t.modeWire },
                  { id: 'overhang', label: t.modeOverhang },
                  { id: 'cnc', label: t.modeCnc },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onRenderModeChange(m.id)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                    renderMode === m.id
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="h-4 w-px bg-[#222B38]" />

            {/* Camera Presets */}
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'iso', label: t.camIso },
                  { id: 'top', label: t.camTop },
                  { id: 'front', label: t.camFront },
                  { id: 'right', label: t.camRight },
                ] as const
              ).map((cam) => (
                <button
                  key={cam.id}
                  type="button"
                  onClick={() => applyCameraPreset(cam.id)}
                  className="px-2 py-1 text-[11px] font-medium text-slate-300 hover:text-white hover:bg-[#1E2734] rounded-sm transition-colors whitespace-nowrap shrink-0"
                >
                  {cam.label}
                </button>
              ))}
            </div>

            <div className="h-4 w-px bg-[#222B38]" />

            {/* Section Plane Z Slider */}
            <label className="flex items-center gap-2 text-[11px] text-slate-300 whitespace-nowrap shrink-0">
              <Scissors className="w-3.5 h-3.5 text-amber-400" />
              <span>{t.sectionCut}</span>
              <input
                type="range"
                min={10}
                max={100}
                value={sectionPercent}
                onChange={(e) => setSectionPercent(Number(e.target.value))}
                className="w-20 accent-amber-500 cursor-pointer"
              />
              <span className="font-mono tabular-nums w-8 text-right text-slate-400">
                {sectionPercent}%
              </span>
            </label>

            <div className="h-4 w-px bg-[#222B38]" />

            {/* Viewport Visual Toggles */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowEdges((v) => !v)}
                className={`flex items-center gap-1 px-2 py-1 text-[11px] rounded-sm border transition-colors whitespace-nowrap shrink-0 ${
                  showEdges
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Layers className="w-3 h-3" />
                <span>{t.edgesToggle}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowGrid((v) => !v)}
                className={`flex items-center gap-1 px-2 py-1 text-[11px] rounded-sm border transition-colors whitespace-nowrap shrink-0 ${
                  showGrid
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Grid className="w-3 h-3" />
                <span>{t.gridToggle}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowBbox((v) => !v)}
                className={`flex items-center gap-1 px-2 py-1 text-[11px] rounded-sm border transition-colors whitespace-nowrap shrink-0 ${
                  showBbox
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Box className="w-3 h-3" />
                <span>{t.bboxToggle}</span>
              </button>
              <button
                type="button"
                onClick={() => setIsOrtho((v) => !v)}
                className={`flex items-center gap-1 px-2 py-1 text-[11px] rounded-sm border transition-colors whitespace-nowrap shrink-0 ${
                  isOrtho
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Eye className="w-3 h-3" />
                <span>{t.orthoToggle}</span>
              </button>
              <button
                type="button"
                onClick={() => applyCameraPreset('iso')}
                title="Reset View"
                className="p-1 text-slate-400 hover:text-white rounded-sm hover:bg-[#1E2734] transition-colors"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

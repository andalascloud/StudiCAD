import * as THREE from 'three';
import { ADDITION, Brush, Evaluator, INTERSECTION, SUBTRACTION, computeMeshVolume } from 'three-bvh-csg';
import { CadEvaluationResult, CadParameter, FeatureNode, PartComponent } from '../types/cad';

// ---------------------------------------------------------------------------
// Parameter Extraction & Code Sync
// ---------------------------------------------------------------------------

const PARAM_LINE_RE = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(-?\d+(?:\.\d+)?)\s*(?:#(.*))?$/;

export function extractParametersFromCode(code: string): CadParameter[] {
  const params: CadParameter[] = [];
  const lines = code.split('\n');

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('import ') || trimmed.startsWith('from ')) {
      return;
    }
    const match = trimmed.match(PARAM_LINE_RE);
    if (!match) return;

    const [, name, numStr, comment = ''] = match;
    const value = parseFloat(numStr);
    if (Number.isNaN(value)) return;

    let min = value <= 0 ? value - 50 : Math.max(0.5, Number((value * 0.25).toFixed(2)));
    let max = value <= 0 ? value + 50 : Number((value * 2.2).toFixed(2));
    let step = Number.isInteger(value) && !comment.includes('step=') ? 1 : 0.5;
    let unit = 'mm';

    const minMatch = comment.match(/min\s*=\s*(-?\d+(?:\.\d+)?)/i);
    const maxMatch = comment.match(/max\s*=\s*(-?\d+(?:\.\d+)?)/i);
    const stepMatch = comment.match(/step\s*=\s*(\d+(?:\.\d+)?)/i);
    const unitMatch = comment.match(/unit\s*=\s*([a-zA-Z%°]+)/i);

    if (minMatch) min = parseFloat(minMatch[1]);
    if (maxMatch) max = parseFloat(maxMatch[1]);
    if (stepMatch) step = parseFloat(stepMatch[1]);
    if (unitMatch) unit = unitMatch[1];

    if (min >= max) max = min + 10;

    params.push({
      name,
      value,
      min,
      max,
      step: step > 0 ? step : 0.5,
      unit,
      line: idx + 1,
    });
  });

  return params;
}

export function updateCodeParameter(code: string, paramName: string, newValue: number): string {
  const lines = code.split('\n');
  const formatted = Number.isInteger(newValue) ? `${newValue}` : `${Number(newValue.toFixed(3))}`;

  const updated = lines.map((line) => {
    const leading = line.match(/^\s*/)?.[0] ?? '';
    const trimmed = line.trim();
    const match = trimmed.match(PARAM_LINE_RE);
    if (match && match[1] === paramName) {
      const comment = match[3] !== undefined ? `  #${match[3]}` : '';
      const paddedName = `${paramName} = ${formatted}`;
      return `${leading}${paddedName}${comment}`;
    }
    return line;
  });

  return updated.join('\n');
}

// ---------------------------------------------------------------------------
// Safe Python Expression Parser (No eval / Function)
// ---------------------------------------------------------------------------

type PyValue = number | boolean | string | null | PyValue[] | WorkplaneObj | AssemblyObj;

type TokenType = 'num' | 'str' | 'id' | 'op' | 'punc' | 'eof';
interface Token {
  type: TokenType;
  val: string;
}

function tokenizeExpr(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '#') break;
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let s = '';
      while (i < input.length && input[i] !== quote) {
        if (input[i] === '\\' && i + 1 < input.length) {
          i++;
        }
        s += input[i++];
      }
      i++;
      tokens.push({ type: 'str', val: s });
      continue;
    }
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(input[i + 1] || ''))) {
      let num = '';
      while (i < input.length && /[\d.]/.test(input[i])) {
        num += input[i++];
      }
      tokens.push({ type: 'num', val: num });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let id = '';
      while (i < input.length && /[a-zA-Z0-9_]/.test(input[i])) {
        id += input[i++];
      }
      tokens.push({ type: 'id', val: id });
      continue;
    }
    const two = input.slice(i, i + 2);
    if (two === '**' || two === '//' || two === '==' || two === '!=' || two === '<=' || two === '>=') {
      tokens.push({ type: 'op', val: two });
      i += 2;
      continue;
    }
    if ('+-*/%<>'.includes(ch)) {
      tokens.push({ type: 'op', val: ch });
      i++;
      continue;
    }
    if ('(),[]:.='.includes(ch)) {
      tokens.push({ type: 'punc', val: ch });
      i++;
      continue;
    }
    i++;
  }
  tokens.push({ type: 'eof', val: '' });
  return tokens;
}

interface PendingPoint {
  x: number;
  y: number;
}

interface PlaneBasis {
  origin: THREE.Vector3;
  xDir: THREE.Vector3;
  yDir: THREE.Vector3;
  normal: THREE.Vector3;
}

function makeNamedPlane(name: string, origin = new THREE.Vector3(0, 0, 0)): PlaneBasis {
  const upper = name.toUpperCase();
  if (upper === 'XZ') {
    return {
      origin: origin.clone(),
      xDir: new THREE.Vector3(1, 0, 0),
      yDir: new THREE.Vector3(0, 0, 1),
      normal: new THREE.Vector3(0, 1, 0),
    };
  }
  if (upper === 'YZ') {
    return {
      origin: origin.clone(),
      xDir: new THREE.Vector3(0, 1, 0),
      yDir: new THREE.Vector3(0, 0, 1),
      normal: new THREE.Vector3(1, 0, 0),
    };
  }
  return {
    origin: origin.clone(),
    xDir: new THREE.Vector3(1, 0, 0),
    yDir: new THREE.Vector3(0, 1, 0),
    normal: new THREE.Vector3(0, 0, 1),
  };
}

function planeToMatrix4(plane: PlaneBasis): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  m.makeBasis(plane.xDir, plane.yDir, plane.normal);
  m.setPosition(plane.origin);
  return m;
}

function ensureGeometryAttributes(geom: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geom.index ? geom.toNonIndexed() : geom.clone();
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  const posCount = g.attributes.position.count;
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(posCount * 2), 2));
  }
  return g;
}

function csgOp(
  evaluator: Evaluator,
  a: THREE.BufferGeometry,
  b: THREE.BufferGeometry,
  op: typeof ADDITION | typeof SUBTRACTION | typeof INTERSECTION,
): THREE.BufferGeometry {
  const ga = ensureGeometryAttributes(a);
  const gb = ensureGeometryAttributes(b);
  const brushA = new Brush(ga);
  const brushB = new Brush(gb);
  brushA.updateMatrixWorld();
  brushB.updateMatrixWorld();
  const out = evaluator.evaluate(brushA, brushB, op);
  const res = out.geometry.clone();
  res.computeVertexNormals();
  res.computeBoundingBox();
  res.computeBoundingSphere();
  ga.dispose();
  gb.dispose();
  brushA.disposeCacheData();
  brushB.disposeCacheData();
  out.geometry.dispose();
  out.disposeCacheData();
  return res;
}

class WorkplaneObj {
  readonly kind = 'workplane';
  plane: PlaneBasis;
  solid: THREE.BufferGeometry | null;
  pendingPoints: PendingPoint[];
  pendingShapes: THREE.Shape[];
  currentCursor: PendingPoint;
  activePath: THREE.Shape | null;

  constructor(plane: PlaneBasis, solid: THREE.BufferGeometry | null = null) {
    this.plane = plane;
    this.solid = solid;
    this.pendingPoints = [{ x: 0, y: 0 }];
    this.pendingShapes = [];
    this.currentCursor = { x: 0, y: 0 };
    this.activePath = null;
  }

  cloneWithSolid(solid: THREE.BufferGeometry | null): WorkplaneObj {
    const wp = new WorkplaneObj(
      {
        origin: this.plane.origin.clone(),
        xDir: this.plane.xDir.clone(),
        yDir: this.plane.yDir.clone(),
        normal: this.plane.normal.clone(),
      },
      solid ? solid.clone() : null,
    );
    wp.pendingPoints = this.pendingPoints.map((p) => ({ ...p }));
    return wp;
  }
}

class AssemblyObj {
  readonly kind = 'assembly';
  parts: PartComponent[] = [];
}

function createRoundedRectShape(w: number, h: number): THREE.Shape {
  const s = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  s.moveTo(-hw, -hh);
  s.lineTo(hw, -hh);
  s.lineTo(hw, hh);
  s.lineTo(-hw, hh);
  s.closePath();
  return s;
}

function createCircleShape(r: number): THREE.Shape {
  const s = new THREE.Shape();
  s.absarc(0, 0, Math.max(0.05, r), 0, Math.PI * 2, false);
  return s;
}

function createPolygonShape(sides: number, diameter: number): THREE.Shape {
  const s = new THREE.Shape();
  const r = Math.max(0.1, diameter / 2);
  const n = Math.max(3, Math.round(sides));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  s.closePath();
  return s;
}

function createSlotShape(length: number, diameter: number, angleDeg = 0): THREE.Shape {
  const r = Math.max(0.1, diameter / 2);
  const straight = Math.max(0, length - diameter);
  const half = straight / 2;
  const rawPts: THREE.Vector2[] = [];
  const segs = 16;
  for (let i = 0; i <= segs; i++) {
    const a = -Math.PI / 2 + (i / segs) * Math.PI;
    rawPts.push(new THREE.Vector2(half + Math.cos(a) * r, Math.sin(a) * r));
  }
  for (let i = 0; i <= segs; i++) {
    const a = Math.PI / 2 + (i / segs) * Math.PI;
    rawPts.push(new THREE.Vector2(-half + Math.cos(a) * r, Math.sin(a) * r));
  }
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const shape = new THREE.Shape();
  rawPts.forEach((pt, idx) => {
    const rx = pt.x * c - pt.y * s;
    const ry = pt.x * s + pt.y * c;
    if (idx === 0) shape.moveTo(rx, ry);
    else shape.lineTo(rx, ry);
  });
  shape.closePath();
  return shape;
}

function translateShape(shape: THREE.Shape, ox: number, oy: number): THREE.Shape {
  if (Math.abs(ox) < 1e-6 && Math.abs(oy) < 1e-6) return shape;
  const pts = shape.getPoints(36);
  const moved = new THREE.Shape();
  pts.forEach((p, i) => {
    if (i === 0) moved.moveTo(p.x + ox, p.y + oy);
    else moved.lineTo(p.x + ox, p.y + oy);
  });
  moved.closePath();
  return moved;
}

function toNum(v: PyValue, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return fallback;
}

function toBool(v: PyValue, fallback = false): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  return fallback;
}

// ---------------------------------------------------------------------------
// CadQuery Evaluator Engine
// ---------------------------------------------------------------------------

export function evaluateCadQueryScript(code: string): CadEvaluationResult {
  const startMs = performance.now();
  const parameters = extractParametersFromCode(code);
  const features: FeatureNode[] = [];
  const logs: string[] = [];
  const evaluator = new Evaluator();
  evaluator.attributes = ['position', 'normal', 'uv'];
  evaluator.useGroups = false;

  const env: Record<string, PyValue> = {
    True: true,
    False: false,
    None: null,
    pi: Math.PI,
    math: 'MODULE_MATH',
    cq: 'MODULE_CQ',
    cadquery: 'MODULE_CQ',
    exporters: 'MODULE_EXPORTERS',
  };

  const addFeature = (
    type: FeatureNode['type'],
    label: string,
    details: string,
    params?: Record<string, number | string>,
  ) => {
    features.push({
      id: `feat-${features.length + 1}`,
      type,
      label,
      details,
      params,
    });
  };

  function evalExpression(exprStr: string): PyValue {
    const tokens = tokenizeExpr(exprStr);
    let pos = 0;

    const peek = () => tokens[pos];
    const consume = () => tokens[pos++];

    function parseComparison(): PyValue {
      let left = parseAdditive();
      while (peek().type === 'op' && ['<', '>', '<=', '>=', '==', '!='].includes(peek().val)) {
        const op = consume().val;
        const right = parseAdditive();
        const l = toNum(left);
        const r = toNum(right);
        if (op === '<') left = l < r;
        else if (op === '>') left = l > r;
        else if (op === '<=') left = l <= r;
        else if (op === '>=') left = l >= r;
        else if (op === '==') left = left === right;
        else left = left !== right;
      }
      return left;
    }

    function parseAdditive(): PyValue {
      let left = parseMultiplicative();
      while (peek().type === 'op' && (peek().val === '+' || peek().val === '-')) {
        const op = consume().val;
        const right = parseMultiplicative();
        left = op === '+' ? toNum(left) + toNum(right) : toNum(left) - toNum(right);
      }
      return left;
    }

    function parseMultiplicative(): PyValue {
      let left = parsePower();
      while (peek().type === 'op' && ['*', '/', '//', '%'].includes(peek().val)) {
        const op = consume().val;
        const right = parsePower();
        const l = toNum(left);
        const r = toNum(right);
        if (op === '*') left = l * r;
        else if (op === '/') left = r === 0 ? 0 : l / r;
        else if (op === '//') left = r === 0 ? 0 : Math.floor(l / r);
        else left = r === 0 ? 0 : l % r;
      }
      return left;
    }

    function parsePower(): PyValue {
      const base = parseUnary();
      if (peek().type === 'op' && peek().val === '**') {
        consume();
        const exp = parsePower();
        return Math.pow(toNum(base), toNum(exp));
      }
      return base;
    }

    function parseUnary(): PyValue {
      if (peek().type === 'op' && (peek().val === '-' || peek().val === '+')) {
        const op = consume().val;
        const val = parseUnary();
        return op === '-' ? -toNum(val) : toNum(val);
      }
      return parsePostfix();
    }

    function parseCallArgs(): { posArgs: PyValue[]; kwArgs: Record<string, PyValue> } {
      const posArgs: PyValue[] = [];
      const kwArgs: Record<string, PyValue> = {};
      if (peek().type === 'punc' && peek().val === ')') {
        consume();
        return { posArgs, kwArgs };
      }
      while (peek().type !== 'eof') {
        if (
          peek().type === 'id' &&
          tokens[pos + 1]?.type === 'punc' &&
          tokens[pos + 1]?.val === '='
        ) {
          const key = consume().val;
          consume(); // '='
          kwArgs[key] = parseComparison();
        } else {
          posArgs.push(parseComparison());
        }
        if (peek().type === 'punc' && peek().val === ',') {
          consume();
          if (peek().type === 'punc' && peek().val === ')') {
            consume();
            break;
          }
        } else if (peek().type === 'punc' && peek().val === ')') {
          consume();
          break;
        } else {
          break;
        }
      }
      return { posArgs, kwArgs };
    }

    function parsePostfix(): PyValue {
      let current = parsePrimary();
      while (peek().type === 'punc' && (peek().val === '.' || peek().val === '(' || peek().val === '[')) {
        if (peek().val === '.') {
          consume();
          const attr = consume().val;
          if (peek().type === 'punc' && peek().val === '(') {
            consume();
            const { posArgs, kwArgs } = parseCallArgs();
            current = invokeMethod(current, attr, posArgs, kwArgs);
          } else {
            if (current === 'MODULE_MATH' && attr === 'pi') current = Math.PI;
            else if (current === 'MODULE_MATH' && attr === 'e') current = Math.E;
            else current = null;
          }
        } else if (peek().val === '[') {
          consume();
          const idx = Math.floor(toNum(parseComparison()));
          if (peek().type === 'punc' && peek().val === ']') consume();
          if (Array.isArray(current)) current = current[idx] ?? null;
        } else {
          break;
        }
      }
      return current;
    }

    function parsePrimary(): PyValue {
      const tok = peek();
      if (tok.type === 'num') {
        consume();
        return parseFloat(tok.val);
      }
      if (tok.type === 'str') {
        consume();
        return tok.val;
      }
      if (tok.type === 'punc' && tok.val === '(') {
        consume();
        if (peek().type === 'punc' && peek().val === ')') {
          consume();
          return [];
        }
        const first = parseComparison();
        if (peek().type === 'punc' && peek().val === ',') {
          const items: PyValue[] = [first];
          while (peek().type === 'punc' && peek().val === ',') {
            consume();
            if (peek().type === 'punc' && peek().val === ')') break;
            items.push(parseComparison());
          }
          if (peek().type === 'punc' && peek().val === ')') consume();
          return items;
        }
        if (peek().type === 'punc' && peek().val === ')') consume();
        return first;
      }
      if (tok.type === 'punc' && tok.val === '[') {
        consume();
        const items: PyValue[] = [];
        while (peek().type !== 'eof' && !(peek().type === 'punc' && peek().val === ']')) {
          items.push(parseComparison());
          if (peek().type === 'punc' && peek().val === ',') consume();
        }
        if (peek().type === 'punc' && peek().val === ']') consume();
        return items;
      }
      if (tok.type === 'id') {
        consume();
        const name = tok.val;
        if (peek().type === 'punc' && peek().val === '(') {
          consume();
          const { posArgs } = parseCallArgs();
          return invokeGlobalFn(name, posArgs);
        }
        if (name in env) return env[name];
        throw new Error(`Undefined variable or symbol '${name}'`);
      }
      throw new Error(`Unexpected token '${tok.val || tok.type}'`);
    }

    function invokeGlobalFn(name: string, args: PyValue[]): PyValue {
      const nums = args.map((a) => toNum(a));
      switch (name) {
        case 'abs':
          return Math.abs(nums[0] ?? 0);
        case 'min':
          return Math.min(...nums);
        case 'max':
          return Math.max(...nums);
        case 'round':
          return Number((nums[0] ?? 0).toFixed(nums[1] ?? 0));
        case 'int':
          return Math.trunc(nums[0] ?? 0);
        case 'float':
          return nums[0] ?? 0;
        case 'sin':
          return Math.sin(nums[0] ?? 0);
        case 'cos':
          return Math.cos(nums[0] ?? 0);
        case 'tan':
          return Math.tan(nums[0] ?? 0);
        case 'sqrt':
          return Math.sqrt(Math.max(0, nums[0] ?? 0));
        case 'radians':
          return ((nums[0] ?? 0) * Math.PI) / 180;
        case 'degrees':
          return ((nums[0] ?? 0) * 180) / Math.PI;
        case 'range': {
          const start = args.length >= 2 ? Math.trunc(nums[0]) : 0;
          const stop = args.length >= 2 ? Math.trunc(nums[1]) : Math.trunc(nums[0] ?? 0);
          const step = args.length >= 3 ? Math.trunc(nums[2]) || 1 : 1;
          const arr: number[] = [];
          if (step > 0) {
            for (let k = start; k < stop && arr.length < 256; k += step) arr.push(k);
          } else {
            for (let k = start; k > stop && arr.length < 256; k += step) arr.push(k);
          }
          return arr;
        }
        default:
          return null;
      }
    }

    function invokeMethod(
      target: PyValue,
      method: string,
      args: PyValue[],
      kw: Record<string, PyValue>,
    ): PyValue {
      if (target === 'MODULE_MATH') {
        return invokeGlobalFn(method, args);
      }

      if (target === 'MODULE_CQ') {
        if (method === 'Workplane') {
          const planeName = typeof args[0] === 'string' ? args[0] : typeof kw.inPlane === 'string' ? kw.inPlane : 'XY';
          let origin = new THREE.Vector3(0, 0, 0);
          const origArg = kw.origin ?? args[1];
          if (Array.isArray(origArg) && origArg.length >= 3) {
            origin = new THREE.Vector3(toNum(origArg[0]), toNum(origArg[1]), toNum(origArg[2]));
          }
          addFeature('workplane', `Workplane("${planeName}")`, `Origin (${origin.x}, ${origin.y}, ${origin.z})`);
          return new WorkplaneObj(makeNamedPlane(planeName, origin));
        }
        if (method === 'Assembly') {
          addFeature('assembly', 'Assembly()', 'Multi-part container');
          return new AssemblyObj();
        }
        if (method === 'Location') {
          const v = args[0];
          return Array.isArray(v) ? v : [0, 0, 0];
        }
        return null;
      }

      if (target === 'MODULE_EXPORTERS') {
        if (method === 'export') {
          logs.push(`Script export directive noted: ${String(args[1] ?? 'model')}`);
        }
        return null;
      }

      if (target instanceof AssemblyObj) {
        if (method === 'add') {
          const obj = args[0];
          const name = typeof kw.name === 'string' ? kw.name : `Part_${target.parts.length + 1}`;
          const loc = kw.loc;
          if (obj instanceof WorkplaneObj && obj.solid) {
            const g = obj.solid.clone();
            if (Array.isArray(loc) && loc.length >= 3) {
              g.translate(toNum(loc[0]), toNum(loc[1]), toNum(loc[2]));
            }
            target.parts.push({ name, geometry: g });
          }
          return target;
        }
        return target;
      }

      if (!(target instanceof WorkplaneObj)) {
        return null;
      }

      const wp = target;

      switch (method) {
        case 'workplane': {
          const offset = toNum(kw.offset ?? args[0], 0);
          const next = wp.cloneWithSolid(wp.solid);
          next.plane.origin.addScaledVector(next.plane.normal, offset);
          next.pendingPoints = [{ x: 0, y: 0 }];
          next.pendingShapes = [];
          return next;
        }

        case 'faces': {
          const sel = typeof args[0] === 'string' ? args[0].trim() : '>Z';
          const next = wp.cloneWithSolid(wp.solid);
          if (next.solid) {
            next.solid.computeBoundingBox();
            const bb = next.solid.boundingBox!;
            if (sel.includes('>Z')) {
              next.plane = makeNamedPlane('XY', new THREE.Vector3(0, 0, bb.max.z));
            } else if (sel.includes('<Z')) {
              next.plane = {
                origin: new THREE.Vector3(0, 0, bb.min.z),
                xDir: new THREE.Vector3(1, 0, 0),
                yDir: new THREE.Vector3(0, -1, 0),
                normal: new THREE.Vector3(0, 0, -1),
              };
            } else if (sel.includes('>X')) {
              next.plane = makeNamedPlane('YZ', new THREE.Vector3(bb.max.x, 0, 0));
            } else if (sel.includes('<X')) {
              next.plane = {
                origin: new THREE.Vector3(bb.min.x, 0, 0),
                xDir: new THREE.Vector3(0, -1, 0),
                yDir: new THREE.Vector3(0, 0, 1),
                normal: new THREE.Vector3(-1, 0, 0),
              };
            } else if (sel.includes('>Y')) {
              next.plane = {
                origin: new THREE.Vector3(0, bb.max.y, 0),
                xDir: new THREE.Vector3(-1, 0, 0),
                yDir: new THREE.Vector3(0, 0, 1),
                normal: new THREE.Vector3(0, 1, 0),
              };
            } else if (sel.includes('<Y')) {
              next.plane = makeNamedPlane('XZ', new THREE.Vector3(0, bb.min.y, 0));
            }
          }
          return next;
        }

        case 'edges':
          return wp;

        case 'center': {
          const dx = toNum(args[0], 0);
          const dy = toNum(args[1], 0);
          const next = wp.cloneWithSolid(wp.solid);
          next.plane.origin
            .addScaledVector(next.plane.xDir, dx)
            .addScaledVector(next.plane.yDir, dy);
          next.pendingPoints = [{ x: 0, y: 0 }];
          return next;
        }

        case 'moveTo': {
          const x = toNum(args[0], 0);
          const y = toNum(args[1], 0);
          wp.currentCursor = { x, y };
          wp.pendingPoints = [{ x, y }];
          if (!wp.activePath) wp.activePath = new THREE.Shape();
          wp.activePath.moveTo(x, y);
          return wp;
        }

        case 'lineTo': {
          const x = toNum(args[0], 0);
          const y = toNum(args[1], 0);
          wp.currentCursor = { x, y };
          if (!wp.activePath) {
            wp.activePath = new THREE.Shape();
            wp.activePath.moveTo(0, 0);
          }
          wp.activePath.lineTo(x, y);
          return wp;
        }

        case 'close': {
          if (wp.activePath) {
            wp.activePath.closePath();
            wp.pendingShapes.push(wp.activePath);
            wp.activePath = null;
          }
          return wp;
        }

        case 'pushPoints': {
          const ptsArg = args[0];
          if (Array.isArray(ptsArg)) {
            wp.pendingPoints = ptsArg
              .filter((p): p is PyValue[] => Array.isArray(p) && p.length >= 2)
              .map((p) => ({ x: toNum(p[0]), y: toNum(p[1]) }));
          }
          return wp;
        }

        case 'rarray': {
          const xSpacing = toNum(args[0], 10);
          const ySpacing = toNum(args[1], 10);
          const xCount = Math.max(1, Math.min(32, Math.round(toNum(args[2], 1))));
          const yCount = Math.max(1, Math.min(32, Math.round(toNum(args[3], 1))));
          const center = kw.center !== undefined ? toBool(kw.center, true) : true;
          const pts: PendingPoint[] = [];
          const ox = center ? -((xCount - 1) * xSpacing) / 2 : 0;
          const oy = center ? -((yCount - 1) * ySpacing) / 2 : 0;
          for (let ix = 0; ix < xCount; ix++) {
            for (let iy = 0; iy < yCount; iy++) {
              pts.push({ x: ox + ix * xSpacing, y: oy + iy * ySpacing });
            }
          }
          wp.pendingPoints = pts;
          return wp;
        }

        case 'polarArray': {
          const radius = toNum(args[0], 20);
          const startAngle = toNum(args[1], 0);
          const angle = toNum(args[2], 360);
          const count = Math.max(1, Math.min(48, Math.round(toNum(args[3], 4))));
          const fill = kw.fill !== undefined ? toBool(kw.fill, true) : true;
          const pts: PendingPoint[] = [];
          const stepDeg = fill && Math.abs(angle - 360) < 1e-3 ? angle / count : count > 1 ? angle / (count - 1) : 0;
          for (let i = 0; i < count; i++) {
            const deg = startAngle + i * stepDeg;
            const rad = (deg * Math.PI) / 180;
            pts.push({ x: Math.cos(rad) * radius, y: Math.sin(rad) * radius });
          }
          wp.pendingPoints = pts;
          return wp;
        }

        case 'rect': {
          const w = Math.max(0.1, toNum(args[0], 10));
          const h = Math.max(0.1, toNum(args[1], 10));
          if (!toBool(kw.forConstruction, false)) {
            for (const pt of wp.pendingPoints) {
              wp.pendingShapes.push(translateShape(createRoundedRectShape(w, h), pt.x, pt.y));
            }
          }
          return wp;
        }

        case 'circle': {
          const r = Math.max(0.1, toNum(args[0], 5));
          if (!toBool(kw.forConstruction, false)) {
            for (const pt of wp.pendingPoints) {
              wp.pendingShapes.push(translateShape(createCircleShape(r), pt.x, pt.y));
            }
          }
          return wp;
        }

        case 'polygon': {
          const sides = toNum(args[0], 6);
          const dia = toNum(args[1], 10);
          for (const pt of wp.pendingPoints) {
            wp.pendingShapes.push(translateShape(createPolygonShape(sides, dia), pt.x, pt.y));
          }
          return wp;
        }

        case 'slot2D': {
          const length = Math.max(1, toNum(args[0], 20));
          const diameter = Math.max(0.5, toNum(args[1], 6));
          const angle = toNum(kw.angle ?? args[2], 0);
          for (const pt of wp.pendingPoints) {
            wp.pendingShapes.push(translateShape(createSlotShape(length, diameter, angle), pt.x, pt.y));
          }
          return wp;
        }

        case 'box': {
          const lx = Math.max(0.2, toNum(args[0], 10));
          const ly = Math.max(0.2, toNum(args[1], 10));
          const lz = Math.max(0.2, toNum(args[2], 10));
          const centeredArg = kw.centered ?? args[3];
          let cx = true;
          let cy = true;
          let cz = true;
          if (typeof centeredArg === 'boolean') {
            cx = cy = cz = centeredArg;
          } else if (Array.isArray(centeredArg) && centeredArg.length >= 3) {
            cx = toBool(centeredArg[0], true);
            cy = toBool(centeredArg[1], true);
            cz = toBool(centeredArg[2], true);
          }

          const mat = planeToMatrix4(wp.plane);
          const combine = kw.combine !== undefined ? toBool(kw.combine, true) : true;
          let acc = combine ? wp.solid : null;

          for (const pt of wp.pendingPoints) {
            const g = new THREE.BoxGeometry(lx, ly, lz);
            g.translate(pt.x + (cx ? 0 : lx / 2), pt.y + (cy ? 0 : ly / 2), cz ? 0 : lz / 2);
            g.applyMatrix4(mat);
            if (!acc) {
              acc = ensureGeometryAttributes(g);
              g.dispose();
            } else {
              const merged = csgOp(evaluator, acc, g, ADDITION);
              acc.dispose();
              g.dispose();
              acc = merged;
            }
          }
          addFeature('box', `box(${lx}, ${ly}, ${lz})`, `${lx} x ${ly} x ${lz} mm`, { lx, ly, lz });
          return wp.cloneWithSolid(acc);
        }

        case 'cylinder': {
          const height = Math.max(0.2, toNum(args[0], 10));
          const radius = Math.max(0.1, toNum(args[1], 5));
          const centeredArg = kw.centered ?? args[2];
          let cz = true;
          if (typeof centeredArg === 'boolean') cz = centeredArg;
          else if (Array.isArray(centeredArg) && centeredArg.length >= 3) cz = toBool(centeredArg[2], true);

          const mat = planeToMatrix4(wp.plane);
          let acc = wp.solid;
          for (const pt of wp.pendingPoints) {
            const g = new THREE.CylinderGeometry(radius, radius, height, 36);
            g.rotateX(Math.PI / 2);
            g.translate(pt.x, pt.y, cz ? 0 : height / 2);
            g.applyMatrix4(mat);
            if (!acc) {
              acc = ensureGeometryAttributes(g);
              g.dispose();
            } else {
              const merged = csgOp(evaluator, acc, g, ADDITION);
              acc.dispose();
              g.dispose();
              acc = merged;
            }
          }
          addFeature('cylinder', `cylinder(h=${height}, r=${radius})`, `H ${height} mm · R ${radius} mm`);
          return wp.cloneWithSolid(acc);
        }

        case 'sphere': {
          const radius = Math.max(0.2, toNum(args[0], 5));
          const mat = planeToMatrix4(wp.plane);
          let acc = wp.solid;
          for (const pt of wp.pendingPoints) {
            const g = new THREE.SphereGeometry(radius, 32, 24);
            g.translate(pt.x, pt.y, 0);
            g.applyMatrix4(mat);
            if (!acc) {
              acc = ensureGeometryAttributes(g);
              g.dispose();
            } else {
              const merged = csgOp(evaluator, acc, g, ADDITION);
              acc.dispose();
              g.dispose();
              acc = merged;
            }
          }
          addFeature('sphere', `sphere(r=${radius})`, `R ${radius} mm`);
          return wp.cloneWithSolid(acc);
        }

        case 'extrude': {
          const until = toNum(args[0], 10);
          const both = toBool(kw.both ?? args[1], false);
          const combine = kw.combine !== undefined ? toBool(kw.combine, true) : true;
          if (wp.activePath) {
            wp.activePath.closePath();
            wp.pendingShapes.push(wp.activePath);
            wp.activePath = null;
          }
          if (wp.pendingShapes.length === 0) return wp;

          const mat = planeToMatrix4(wp.plane);
          const depth = Math.max(0.2, Math.abs(until) * (both ? 2 : 1));
          let acc = combine ? wp.solid : null;

          for (const shape of wp.pendingShapes) {
            const g = new THREE.ExtrudeGeometry(shape, {
              depth,
              bevelEnabled: false,
              curveSegments: 28,
            });
            if (both) {
              g.translate(0, 0, -depth / 2);
            } else if (until < 0) {
              g.translate(0, 0, until);
            }
            g.applyMatrix4(mat);
            if (!acc) {
              acc = ensureGeometryAttributes(g);
              g.dispose();
            } else {
              const merged = csgOp(evaluator, acc, g, ADDITION);
              acc.dispose();
              g.dispose();
              acc = merged;
            }
          }
          addFeature('extrude', `extrude(${until})`, `${wp.pendingShapes.length} profile(s) · ${depth.toFixed(1)} mm`);
          const next = wp.cloneWithSolid(acc);
          next.pendingShapes = [];
          return next;
        }

        case 'cutBlind':
        case 'cutThruAll': {
          if (wp.activePath) {
            wp.activePath.closePath();
            wp.pendingShapes.push(wp.activePath);
            wp.activePath = null;
          }
          if (!wp.solid || wp.pendingShapes.length === 0) return wp;

          const dist = method === 'cutThruAll' ? 240 : Math.abs(toNum(args[0], 20));
          const mat = planeToMatrix4(wp.plane);
          let acc = wp.solid.clone();

          for (const shape of wp.pendingShapes) {
            const g = new THREE.ExtrudeGeometry(shape, {
              depth: dist + 2,
              bevelEnabled: false,
              curveSegments: 28,
            });
            // Cut goes opposite to plane normal (-Z local) plus slight overshoot to avoid coplanar artifacts
            g.translate(0, 0, -(dist + 1));
            g.applyMatrix4(mat);
            const cutRes = csgOp(evaluator, acc, g, SUBTRACTION);
            acc.dispose();
            g.dispose();
            acc = cutRes;
          }
          addFeature('cut', `${method}(${method === 'cutThruAll' ? '' : dist})`, `${wp.pendingShapes.length} cut profile(s)`);
          const next = wp.cloneWithSolid(acc);
          next.pendingShapes = [];
          return next;
        }

        case 'hole': {
          if (!wp.solid) return wp;
          const dia = Math.max(0.4, toNum(args[0], 6));
          const depth = args[1] !== undefined && args[1] !== null ? Math.abs(toNum(args[1], 120)) : 240;
          const mat = planeToMatrix4(wp.plane);
          let acc = wp.solid.clone();
          for (const pt of wp.pendingPoints) {
            const g = new THREE.CylinderGeometry(dia / 2, dia / 2, depth + 2, 32);
            g.rotateX(Math.PI / 2);
            g.translate(pt.x, pt.y, -(depth / 2) + 0.5);
            g.applyMatrix4(mat);
            const cutRes = csgOp(evaluator, acc, g, SUBTRACTION);
            acc.dispose();
            g.dispose();
            acc = cutRes;
          }
          addFeature('hole', `hole(Ø${dia})`, `${wp.pendingPoints.length}x Ø${dia} mm`);
          return wp.cloneWithSolid(acc);
        }

        case 'cboreHole': {
          if (!wp.solid) return wp;
          const dia = Math.max(0.4, toNum(args[0], 6));
          const cbDia = Math.max(dia + 0.5, toNum(args[1], 11));
          const cbDepth = Math.max(0.3, toNum(args[2], 3));
          const depth = args[3] !== undefined && args[3] !== null ? Math.abs(toNum(args[3], 120)) : 240;
          const mat = planeToMatrix4(wp.plane);
          let acc = wp.solid.clone();
          for (const pt of wp.pendingPoints) {
            const shaft = new THREE.CylinderGeometry(dia / 2, dia / 2, depth + 2, 28);
            shaft.rotateX(Math.PI / 2);
            shaft.translate(pt.x, pt.y, -(depth / 2) + 0.5);
            shaft.applyMatrix4(mat);

            const cbore = new THREE.CylinderGeometry(cbDia / 2, cbDia / 2, cbDepth + 1, 28);
            cbore.rotateX(Math.PI / 2);
            cbore.translate(pt.x, pt.y, -(cbDepth / 2) + 0.5);
            cbore.applyMatrix4(mat);

            const step1 = csgOp(evaluator, acc, shaft, SUBTRACTION);
            acc.dispose();
            shaft.dispose();
            const step2 = csgOp(evaluator, step1, cbore, SUBTRACTION);
            step1.dispose();
            cbore.dispose();
            acc = step2;
          }
          addFeature(
            'cboreHole',
            `cboreHole(Ø${dia}, Ø${cbDia})`,
            `${wp.pendingPoints.length}x Ø${dia} · CB Ø${cbDia}x${cbDepth}`,
          );
          return wp.cloneWithSolid(acc);
        }

        case 'cskHole': {
          if (!wp.solid) return wp;
          const dia = Math.max(0.4, toNum(args[0], 5));
          const cskDia = Math.max(dia + 0.5, toNum(args[1], 10));
          const cskAngle = Math.max(30, Math.min(140, toNum(args[2], 82)));
          const depth = args[3] !== undefined && args[3] !== null ? Math.abs(toNum(args[3], 120)) : 240;
          const cskH = (cskDia - dia) / (2 * Math.tan(((cskAngle / 2) * Math.PI) / 180));
          const mat = planeToMatrix4(wp.plane);
          let acc = wp.solid.clone();
          for (const pt of wp.pendingPoints) {
            const shaft = new THREE.CylinderGeometry(dia / 2, dia / 2, depth + 2, 28);
            shaft.rotateX(Math.PI / 2);
            shaft.translate(pt.x, pt.y, -(depth / 2) + 0.5);
            shaft.applyMatrix4(mat);

            const cone = new THREE.CylinderGeometry(cskDia / 2, dia / 2, cskH + 0.5, 28);
            cone.rotateX(Math.PI / 2);
            cone.translate(pt.x, pt.y, -(cskH / 2) + 0.25);
            cone.applyMatrix4(mat);

            const step1 = csgOp(evaluator, acc, shaft, SUBTRACTION);
            acc.dispose();
            shaft.dispose();
            const step2 = csgOp(evaluator, step1, cone, SUBTRACTION);
            step1.dispose();
            cone.dispose();
            acc = step2;
          }
          addFeature('cskHole', `cskHole(Ø${dia}, Ø${cskDia})`, `${wp.pendingPoints.length}x ${cskAngle}°`);
          return wp.cloneWithSolid(acc);
        }

        case 'fillet': {
          const r = toNum(args[0], 1);
          addFeature('fillet', `fillet(${r})`, `Edge radius ${r} mm`, { radius: r });
          return wp;
        }

        case 'chamfer': {
          const d = toNum(args[0], 1);
          addFeature('chamfer', `chamfer(${d})`, `Edge bevel ${d} mm`, { distance: d });
          return wp;
        }

        case 'translate': {
          const vec = args[0];
          if (wp.solid && Array.isArray(vec) && vec.length >= 3) {
            const next = wp.cloneWithSolid(wp.solid);
            next.solid!.translate(toNum(vec[0]), toNum(vec[1]), toNum(vec[2]));
            addFeature('transform', 'translate()', `(${toNum(vec[0])}, ${toNum(vec[1])}, ${toNum(vec[2])})`);
            return next;
          }
          return wp;
        }

        case 'rotate': {
          const p1 = args[0];
          const p2 = args[1];
          const deg = toNum(args[2], 0);
          if (wp.solid && Array.isArray(p1) && Array.isArray(p2)) {
            const next = wp.cloneWithSolid(wp.solid);
            const axis = new THREE.Vector3(
              toNum(p2[0]) - toNum(p1[0]),
              toNum(p2[1]) - toNum(p1[1]),
              toNum(p2[2]) - toNum(p1[2]),
            ).normalize();
            if (axis.lengthSq() > 0) {
              const q = new THREE.Quaternion().setFromAxisAngle(axis, (deg * Math.PI) / 180);
              const m = new THREE.Matrix4().makeRotationFromQuaternion(q);
              next.solid!.applyMatrix4(m);
            }
            addFeature('transform', `rotate(${deg}°)`, `Axis rotation ${deg}°`);
            return next;
          }
          return wp;
        }

        case 'union': {
          const other = args[0];
          if (wp.solid && other instanceof WorkplaneObj && other.solid) {
            const merged = csgOp(evaluator, wp.solid, other.solid, ADDITION);
            addFeature('union', 'union()', 'CSG Boolean Addition');
            return wp.cloneWithSolid(merged);
          }
          if (!wp.solid && other instanceof WorkplaneObj && other.solid) {
            return wp.cloneWithSolid(other.solid);
          }
          return wp;
        }

        case 'cut': {
          const other = args[0];
          if (wp.solid && other instanceof WorkplaneObj && other.solid) {
            const diff = csgOp(evaluator, wp.solid, other.solid, SUBTRACTION);
            addFeature('cut', 'cut()', 'CSG Boolean Subtraction');
            return wp.cloneWithSolid(diff);
          }
          return wp;
        }

        case 'intersect': {
          const other = args[0];
          if (wp.solid && other instanceof WorkplaneObj && other.solid) {
            const inter = csgOp(evaluator, wp.solid, other.solid, INTERSECTION);
            addFeature('intersect', 'intersect()', 'CSG Boolean Intersection');
            return wp.cloneWithSolid(inter);
          }
          return wp;
        }

        default:
          return wp;
      }
    }

    return parseComparison();
  }

  // Group multi-line statements safely by tracking bracket/paren nesting
  const logicalStatements: Array<{ text: string; line: number; indent: number }> = [];
  const rawLines = code.split('\n');
  let buffer = '';
  let bufferStartLine = 1;
  let bufferIndent = 0;
  let depth = 0;

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const stripped = stripInlineComment(raw);
    const trimmed = stripped.trim();
    if (!trimmed && depth === 0) continue;

    if (buffer.length === 0) {
      bufferStartLine = i + 1;
      bufferIndent = raw.search(/\S|$/);
    }
    buffer += (buffer ? ' ' : '') + trimmed;

    for (let c = 0; c < trimmed.length; c++) {
      const ch = trimmed[c];
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    }

    if (depth === 0 && buffer.length > 0) {
      logicalStatements.push({ text: buffer, line: bufferStartLine, indent: bufferIndent });
      buffer = '';
    }
  }
  if (buffer.length > 0) {
    logicalStatements.push({ text: buffer, line: bufferStartLine, indent: bufferIndent });
  }

  let lastResultVar: string | null = null;
  let activeLine = 1;

  try {
    let idx = 0;
    while (idx < logicalStatements.length) {
      const stmt = logicalStatements[idx];
      activeLine = stmt.line;
      const lineText = stmt.text.trim();

      if (lineText.startsWith('import ') || lineText.startsWith('from ')) {
        idx++;
        continue;
      }

      // Handle simple `for var in range(...):` blocks
      const forMatch = lineText.match(/^for\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+in\s+(.+):$/);
      if (forMatch) {
        const [, iterVar, iterExpr] = forMatch;
        const iterable = evalExpression(iterExpr);
        const bodyStmts: typeof logicalStatements = [];
        idx++;
        while (idx < logicalStatements.length && logicalStatements[idx].indent > stmt.indent) {
          bodyStmts.push(logicalStatements[idx]);
          idx++;
        }
        if (Array.isArray(iterable)) {
          for (const item of iterable) {
            env[iterVar] = item;
            for (const b of bodyStmts) {
              activeLine = b.line;
              executeSingleStatement(b.text);
            }
          }
        }
        continue;
      }

      executeSingleStatement(lineText);
      idx++;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to evaluate CadQuery script';
    return {
      success: false,
      error: message,
      errorLine: activeLine,
      geometry: null,
      parts: [],
      parameters,
      features,
      metrics: {
        volumeMm3: 0,
        surfaceAreaMm2: 0,
        boundingBoxMm: [0, 0, 0],
        minMm: [0, 0, 0],
        maxMm: [0, 0, 0],
        centerOfMassMm: [0, 0, 0],
        triangleCount: 0,
        vertexCount: 0,
        compileTimeMs: Math.round(performance.now() - startMs),
        watertightEstimate: false,
      },
      logs: [`Line ${activeLine}: ${message}`],
    };
  }

  function executeSingleStatement(text: string): void {
    const assignMatch = text.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*=(?!=)\s*(.+)$/);
    if (assignMatch) {
      const [, varName, rhs] = assignMatch;
      const val = evalExpression(rhs);
      env[varName] = val;
      if (val instanceof WorkplaneObj || val instanceof AssemblyObj) {
        lastResultVar = varName;
      }
      return;
    }
    const val = evalExpression(text);
    if (val instanceof WorkplaneObj || val instanceof AssemblyObj) {
      env.__expr = val;
      lastResultVar = '__expr';
    }
  }

  // Resolve primary output solid (`result`, `assy`, or last Workplane/Assembly)
  let outputCandidate: PyValue = env.result ?? (lastResultVar ? env[lastResultVar] : null);
  if (!(outputCandidate instanceof WorkplaneObj) && !(outputCandidate instanceof AssemblyObj)) {
    const allVars = Object.values(env).reverse();
    outputCandidate =
      allVars.find((v) => v instanceof WorkplaneObj && v.solid) ??
      allVars.find((v) => v instanceof AssemblyObj) ??
      null;
  }

  let finalGeometry: THREE.BufferGeometry | null = null;
  let parts: PartComponent[] = [];

  if (outputCandidate instanceof AssemblyObj && outputCandidate.parts.length > 0) {
    parts = outputCandidate.parts;
    let merged = ensureGeometryAttributes(parts[0].geometry);
    for (let i = 1; i < parts.length; i++) {
      const next = csgOp(evaluator, merged, parts[i].geometry, ADDITION);
      merged.dispose();
      merged = next;
    }
    finalGeometry = merged;
  } else if (outputCandidate instanceof WorkplaneObj && outputCandidate.solid) {
    finalGeometry = ensureGeometryAttributes(outputCandidate.solid);
    parts = [{ name: 'result', geometry: finalGeometry.clone() }];
  }

  if (!finalGeometry) {
    return {
      success: false,
      error: 'No 3D solid generated. Assign a solid to `result` or end with a Workplane extrusion/primitive.',
      geometry: null,
      parts: [],
      parameters,
      features,
      metrics: {
        volumeMm3: 0,
        surfaceAreaMm2: 0,
        boundingBoxMm: [0, 0, 0],
        minMm: [0, 0, 0],
        maxMm: [0, 0, 0],
        centerOfMassMm: [0, 0, 0],
        triangleCount: 0,
        vertexCount: 0,
        compileTimeMs: Math.round(performance.now() - startMs),
        watertightEstimate: false,
      },
      logs,
    };
  }

  finalGeometry.computeBoundingBox();
  finalGeometry.computeBoundingSphere();
  const metrics = computeGeometryMetrics(finalGeometry, performance.now() - startMs);

  return {
    success: true,
    geometry: finalGeometry,
    parts,
    parameters,
    features,
    metrics,
    logs,
  };
}

function stripInlineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble) {
      return line.slice(0, i);
    }
  }
  return line;
}

function computeGeometryMetrics(
  geometry: THREE.BufferGeometry,
  elapsedMs: number,
): CadEvaluationResult['metrics'] {
  const pos = geometry.attributes.position;
  const vertexCount = pos.count;
  const triangleCount = Math.floor(vertexCount / 3);

  let surfaceAreaMm2 = 0;
  let signedVol6 = 0;
  let cxSum = 0;
  let cySum = 0;
  let czSum = 0;

  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const cross = new THREE.Vector3();

  for (let i = 0; i < triangleCount * 3; i += 3) {
    v0.fromBufferAttribute(pos, i);
    v1.fromBufferAttribute(pos, i + 1);
    v2.fromBufferAttribute(pos, i + 2);

    e1.subVectors(v1, v0);
    e2.subVectors(v2, v0);
    cross.crossVectors(e1, e2);
    surfaceAreaMm2 += 0.5 * cross.length();

    const tetVol6 = v0.dot(cross.crossVectors(v1, v2));
    signedVol6 += tetVol6;
    cxSum += tetVol6 * (v0.x + v1.x + v2.x);
    cySum += tetVol6 * (v0.y + v1.y + v2.y);
    czSum += tetVol6 * (v0.z + v1.z + v2.z);
  }

  let volumeMm3 = Math.abs(signedVol6 / 6);
  try {
    const bvhVol = computeMeshVolume(geometry);
    if (Number.isFinite(bvhVol) && bvhVol > 0) {
      volumeMm3 = Math.abs(bvhVol);
    }
  } catch {
    // Fallback to signed tetrahedron volume
  }

  const bb = geometry.boundingBox!;
  const size = new THREE.Vector3();
  bb.getSize(size);

  const centerOfMassMm: [number, number, number] =
    Math.abs(signedVol6) > 1e-6
      ? [
          Number((cxSum / (4 * signedVol6)).toFixed(2)),
          Number((cySum / (4 * signedVol6)).toFixed(2)),
          Number((czSum / (4 * signedVol6)).toFixed(2)),
        ]
      : [
          Number(((bb.min.x + bb.max.x) / 2).toFixed(2)),
          Number(((bb.min.y + bb.max.y) / 2).toFixed(2)),
          Number(((bb.min.z + bb.max.z) / 2).toFixed(2)),
        ];

  return {
    volumeMm3: Number(volumeMm3.toFixed(2)),
    surfaceAreaMm2: Number(surfaceAreaMm2.toFixed(2)),
    boundingBoxMm: [Number(size.x.toFixed(2)), Number(size.y.toFixed(2)), Number(size.z.toFixed(2))],
    minMm: [Number(bb.min.x.toFixed(2)), Number(bb.min.y.toFixed(2)), Number(bb.min.z.toFixed(2))],
    maxMm: [Number(bb.max.x.toFixed(2)), Number(bb.max.y.toFixed(2)), Number(bb.max.z.toFixed(2))],
    centerOfMassMm,
    triangleCount,
    vertexCount,
    compileTimeMs: Math.max(1, Math.round(elapsedMs)),
    watertightEstimate: triangleCount > 0 && volumeMm3 > 0.01,
  };
}

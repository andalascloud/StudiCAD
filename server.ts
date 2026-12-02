import crypto from 'crypto';
import dns from 'dns/promises';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const VAULT_FILE = path.resolve(DATA_DIR, 'vault-relay.json');

// Session signing secret: reads from server env, falls back to ephemeral in-memory random key.
const SIGNING_SECRET =
  process.env.SYNC_SIGNING_SECRET && process.env.SYNC_SIGNING_SECRET.length >= 16
    ? process.env.SYNC_SIGNING_SECRET
    : crypto.randomBytes(32).toString('hex');

interface EncryptedEnvelope {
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

interface ExternalEvent {
  id: string;
  source: string;
  eventType: string;
  status: string;
  timestamp: string;
  note: string;
}

interface WebhookReceipt {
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

interface RoomState {
  roomId: string;
  envelopes: EncryptedEnvelope[];
  externalEvents: ExternalEvent[];
  webhookLogs: WebhookReceipt[];
  updatedAt: string;
}

interface StoreData {
  rooms: Record<string, RoomState>;
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadStore(): StoreData {
  ensureDataDir();
  if (!VAULT_FILE.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid vault file path');
  }
  if (!fs.existsSync(VAULT_FILE)) {
    return { rooms: {} };
  }
  try {
    const raw = fs.readFileSync(VAULT_FILE, 'utf8');
    const parsed = JSON.parse(raw) as StoreData;
    return parsed && typeof parsed.rooms === 'object' ? parsed : { rooms: {} };
  } catch {
    return { rooms: {} };
  }
}

function saveStore(store: StoreData): void {
  ensureDataDir();
  if (!VAULT_FILE.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid vault file path');
  }
  fs.writeFileSync(VAULT_FILE, JSON.stringify(store, null, 2), 'utf8');
}

const store: StoreData = loadStore();

function getOrCreateRoom(roomId: string): RoomState {
  if (!store.rooms[roomId]) {
    store.rooms[roomId] = {
      roomId,
      envelopes: [],
      externalEvents: [],
      webhookLogs: [],
      updatedAt: new Date().toISOString(),
    };
  }
  return store.rooms[roomId];
}

function sanitizeRoomId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^[a-zA-Z0-9_-]{3,48}$/.test(trimmed)) return null;
  return trimmed;
}

function signRoomToken(roomId: string, memberName: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      roomId,
      memberName,
      iat: Date.now(),
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    }),
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SIGNING_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

interface VerifiedToken {
  roomId: string;
  memberName: string;
}

function verifyRoomToken(token: string, expectedRoomId?: string): VerifiedToken | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      roomId?: string;
      memberName?: string;
      exp?: number;
    };
    if (!decoded.roomId || !decoded.exp || Date.now() > decoded.exp) {
      return null;
    }
    if (expectedRoomId && decoded.roomId !== expectedRoomId) {
      return null;
    }
    return {
      roomId: decoded.roomId,
      memberName: decoded.memberName || 'Engineer',
    };
  } catch {
    return null;
  }
}

interface AuthenticatedRequest extends Request {
  auth?: VerifiedToken;
}

function requireRoomAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing Bearer token' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const paramRoomId = req.params.roomId ? sanitizeRoomId(req.params.roomId) : undefined;
  if (req.params.roomId && !paramRoomId) {
    res.status(400).json({ error: 'Invalid roomId format' });
    return;
  }
  const verified = verifyRoomToken(token, paramRoomId || undefined);
  if (!verified) {
    res.status(403).json({ error: 'Invalid or expired room token' });
    return;
  }
  req.auth = verified;
  next();
}

function isPrivateOrBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const octets = ip.split('.').map(Number);
    if (octets.length !== 4 || octets.some((n) => Number.isNaN(n))) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fe80:') ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('::ffff:127.') ||
      normalized.startsWith('::ffff:10.') ||
      normalized.startsWith('::ffff:192.168.') ||
      normalized.startsWith('::ffff:169.254.')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

async function validateWebhookTarget(rawUrl: string): Promise<{ url: URL } | { error: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { error: 'Malformed URL' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { error: 'Only http: and https: protocols are allowed' };
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return { error: 'Loopback and internal hostnames are blocked' };
  }
  if (net.isIP(hostname)) {
    if (isPrivateOrBlockedIp(hostname)) {
      return { error: 'Private or loopback IP targets are blocked' };
    }
    return { url: parsed };
  }
  try {
    const records = await dns.lookup(hostname, { all: true });
    if (records.length === 0) {
      return { error: 'Target hostname could not be resolved' };
    }
    for (const rec of records) {
      if (isPrivateOrBlockedIp(rec.address)) {
        return { error: 'Target resolves to a private or loopback IP address' };
      }
    }
  } catch {
    return { error: 'DNS resolution failed for target hostname' };
  }
  return { url: parsed };
}

let cachedNativeCadQuery: { checked: boolean; available: boolean; version: string | null } = {
  checked: false,
  available: false,
  version: null,
};

async function probeNativeCadQuery(): Promise<{ available: boolean; version: string | null }> {
  if (cachedNativeCadQuery.checked) {
    return {
      available: cachedNativeCadQuery.available,
      version: cachedNativeCadQuery.version,
    };
  }
  try {
    const { stdout } = await execFileAsync(
      'python3',
      ['-c', 'import cadquery; print(getattr(cadquery, "__version__", "installed"))'],
      { timeout: 2500 },
    );
    cachedNativeCadQuery = {
      checked: true,
      available: true,
      version: stdout.trim() || 'installed',
    };
  } catch {
    cachedNativeCadQuery = {
      checked: true,
      available: false,
      version: null,
    };
  }
  return {
    available: cachedNativeCadQuery.available,
    version: cachedNativeCadQuery.version,
  };
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  const httpServer = http.createServer(app);

  // WebSocket Room Presence & Encrypted Relay
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  const roomClients = new Map<
    string,
    Set<{ ws: WebSocket; memberName: string; clientId: string }>
  >();

  function broadcastPresence(roomId: string): void {
    const peers = roomClients.get(roomId);
    if (!peers) return;
    const members = Array.from(peers).map((p) => ({
      clientId: p.clientId,
      name: p.memberName,
    }));
    const payload = JSON.stringify({ type: 'presence:update', roomId, members });
    for (const peer of peers) {
      if (peer.ws.readyState === WebSocket.OPEN) {
        peer.ws.send(payload);
      }
    }
  }

  wss.on('connection', (ws, req) => {
    const reqUrl = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
    const roomId = sanitizeRoomId(reqUrl.searchParams.get('roomId'));
    const token = reqUrl.searchParams.get('token') || '';
    const clientId = reqUrl.searchParams.get('clientId') || crypto.randomUUID().slice(0, 8);
    const verified = roomId ? verifyRoomToken(token, roomId) : null;

    if (!roomId || !verified) {
      ws.close(1008, 'Unauthorized room connection');
      return;
    }

    const entry = { ws, memberName: verified.memberName, clientId };
    if (!roomClients.has(roomId)) {
      roomClients.set(roomId, new Set());
    }
    const peers = roomClients.get(roomId)!;
    peers.add(entry);

    // Send initial encrypted room snapshot
    const room = getOrCreateRoom(roomId);
    ws.send(
      JSON.stringify({
        type: 'vault:init',
        roomId,
        envelopes: room.envelopes.slice(-40),
        externalEvents: room.externalEvents.slice(-20),
      }),
    );
    broadcastPresence(roomId);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          envelope?: EncryptedEnvelope;
        };
        if (msg.type === 'vault:push' && msg.envelope) {
          const env = msg.envelope;
          if (
            typeof env.commitId === 'string' &&
            typeof env.ciphertext === 'string' &&
            typeof env.iv === 'string' &&
            typeof env.salt === 'string'
          ) {
            const targetRoom = getOrCreateRoom(roomId);
            if (!targetRoom.envelopes.some((e) => e.commitId === env.commitId)) {
              targetRoom.envelopes.push(env);
              if (targetRoom.envelopes.length > 100) {
                targetRoom.envelopes = targetRoom.envelopes.slice(-100);
              }
              targetRoom.updatedAt = new Date().toISOString();
              saveStore(store);
            }
            const broadcastMsg = JSON.stringify({
              type: 'vault:sync',
              roomId,
              envelope: env,
              senderId: clientId,
            });
            for (const peer of peers) {
              if (peer.ws !== ws && peer.ws.readyState === WebSocket.OPEN) {
                peer.ws.send(broadcastMsg);
              }
            }
          }
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    ws.on('close', () => {
      peers.delete(entry);
      if (peers.size === 0) {
        roomClients.delete(roomId);
      } else {
        broadcastPresence(roomId);
      }
    });
  });

  // Capabilities endpoint
  app.get('/api/cad/capabilities', async (_req: Request, res: Response) => {
    const native = await probeNativeCadQuery();
    res.json({
      builtInKernel: 'StudioCAD Parametric AST + BVH-CSG Kernel',
      nativeCadQuery: native,
      supportedExports: ['STL', 'STEP', 'AMF', '3MF', 'JSON', 'CSV'],
      encryption: 'WebCrypto PBKDF2-SHA256 + AES-256-GCM (Client-Side E2EE)',
    });
  });

  // Room session token issuance
  app.post('/api/rooms/session', (req: Request, res: Response) => {
    const roomId = sanitizeRoomId(req.body?.roomId);
    const memberNameRaw = typeof req.body?.memberName === 'string' ? req.body.memberName.trim() : '';
    const memberName = memberNameRaw.slice(0, 40) || 'Lead Engineer';
    if (!roomId) {
      res.status(400).json({
        error: 'roomId must be 3-48 alphanumeric, dash, or underscore characters',
      });
      return;
    }
    getOrCreateRoom(roomId);
    saveStore(store);
    const token = signRoomToken(roomId, memberName);
    res.json({ roomId, memberName, token });
  });

  // Encrypted Vault Sync (GET)
  app.get('/api/sync/:roomId', requireRoomAuth, (req: AuthenticatedRequest, res: Response) => {
    const roomId = req.auth!.roomId;
    const room = getOrCreateRoom(roomId);
    res.json({
      roomId,
      envelopes: room.envelopes,
      externalEvents: room.externalEvents,
      updatedAt: room.updatedAt,
    });
  });

  // Encrypted Vault Sync (POST)
  app.post('/api/sync/:roomId', requireRoomAuth, (req: AuthenticatedRequest, res: Response) => {
    const roomId = req.auth!.roomId;
    const env = req.body?.envelope as EncryptedEnvelope | undefined;
    if (
      !env ||
      typeof env.commitId !== 'string' ||
      typeof env.ciphertext !== 'string' ||
      typeof env.iv !== 'string' ||
      typeof env.salt !== 'string' ||
      typeof env.keyFingerprint !== 'string'
    ) {
      res.status(400).json({ error: 'Invalid encrypted envelope payload' });
      return;
    }

    const room = getOrCreateRoom(roomId);
    const exists = room.envelopes.some((e) => e.commitId === env.commitId);
    if (!exists) {
      room.envelopes.push(env);
      if (room.envelopes.length > 100) {
        room.envelopes = room.envelopes.slice(-100);
      }
      room.updatedAt = new Date().toISOString();
      saveStore(store);

      const peers = roomClients.get(roomId);
      if (peers) {
        const msg = JSON.stringify({ type: 'vault:sync', roomId, envelope: env });
        for (const peer of peers) {
          if (peer.ws.readyState === WebSocket.OPEN) {
            peer.ws.send(msg);
          }
        }
      }
    }

    res.status(201).json({ ok: true, commitId: env.commitId, count: room.envelopes.length });
  });

  // External Third-Party PLM/CAM/Slicer API: Read room project metadata & encrypted envelopes
  app.get(
    '/api/external/v1/projects/:roomId',
    requireRoomAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const roomId = req.auth!.roomId;
      const room = getOrCreateRoom(roomId);
      const latest = room.envelopes[room.envelopes.length - 1] || null;
      res.json({
        schema: 'studiocad.external.v1',
        roomId,
        totalRevisions: room.envelopes.length,
        latestRevision: latest
          ? {
              commitId: latest.commitId,
              branch: latest.branch,
              author: latest.author,
              timestamp: latest.timestamp,
              keyFingerprint: latest.keyFingerprint,
              summary: latest.summary || null,
              encryptedPayload: {
                salt: latest.salt,
                iv: latest.iv,
                ciphertext: latest.ciphertext,
              },
            }
          : null,
        externalEvents: room.externalEvents.slice(-10),
      });
    },
  );

  // External Third-Party API: Push external CAM/MES/Slicer status events into room
  app.post(
    '/api/external/v1/projects/:roomId/events',
    requireRoomAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const roomId = req.auth!.roomId;
      const source = typeof req.body?.source === 'string' ? req.body.source.trim().slice(0, 60) : '';
      const eventType =
        typeof req.body?.eventType === 'string' ? req.body.eventType.trim().slice(0, 60) : '';
      const status = typeof req.body?.status === 'string' ? req.body.status.trim().slice(0, 40) : '';
      const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 240) : '';

      if (!source || !eventType || !status) {
        res.status(400).json({ error: 'source, eventType, and status are required strings' });
        return;
      }

      const event: ExternalEvent = {
        id: crypto.randomUUID().slice(0, 12),
        source,
        eventType,
        status,
        note,
        timestamp: new Date().toISOString(),
      };
      const room = getOrCreateRoom(roomId);
      room.externalEvents.push(event);
      if (room.externalEvents.length > 50) {
        room.externalEvents = room.externalEvents.slice(-50);
      }
      room.updatedAt = new Date().toISOString();
      saveStore(store);

      const peers = roomClients.get(roomId);
      if (peers) {
        const msg = JSON.stringify({ type: 'external:event', roomId, event });
        for (const peer of peers) {
          if (peer.ws.readyState === WebSocket.OPEN) {
            peer.ws.send(msg);
          }
        }
      }

      res.status(201).json({ ok: true, event });
    },
  );

  // Outbound Webhook Dispatcher (SSRF-validated)
  app.post('/api/webhooks/dispatch', requireRoomAuth, async (req: AuthenticatedRequest, res: Response) => {
    const roomId = req.auth!.roomId;
    const targetUrl = typeof req.body?.targetUrl === 'string' ? req.body.targetUrl.trim() : '';
    const event = typeof req.body?.event === 'string' ? req.body.event.trim().slice(0, 60) : 'cad.revision.pushed';
    const webhookSecret =
      typeof req.body?.webhookSecret === 'string' ? req.body.webhookSecret : '';
    const payload = req.body?.payload && typeof req.body.payload === 'object' ? req.body.payload : {};

    const validation = await validateWebhookTarget(targetUrl);
    if ('error' in validation) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const bodyString = JSON.stringify({
      schema: 'studiocad.webhook.v1',
      event,
      roomId,
      dispatchedAt: new Date().toISOString(),
      payload,
    });

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'StudioCAD-Webhook-Relay/1.0',
    };
    if (webhookSecret.length > 0) {
      const hmac = crypto.createHmac('sha256', webhookSecret).update(bodyString).digest('hex');
      headers['X-StudioCAD-Signature'] = `sha256=${hmac}`;
    }

    const started = Date.now();
    let receipt: WebhookReceipt;
    try {
      const response = await fetch(validation.url.toString(), {
        method: 'POST',
        headers,
        body: bodyString,
        signal: AbortSignal.timeout(8000),
      });
      receipt = {
        id: crypto.randomUUID().slice(0, 10),
        roomId,
        targetHost: validation.url.host,
        event,
        statusCode: response.status,
        latencyMs: Date.now() - started,
        ok: response.ok,
        timestamp: new Date().toISOString(),
      };
    } catch (err) {
      receipt = {
        id: crypto.randomUUID().slice(0, 10),
        roomId,
        targetHost: validation.url.host,
        event,
        statusCode: null,
        latencyMs: Date.now() - started,
        ok: false,
        error: err instanceof Error ? err.message : 'Network dispatch failed',
        timestamp: new Date().toISOString(),
      };
    }

    const room = getOrCreateRoom(roomId);
    room.webhookLogs.push(receipt);
    if (room.webhookLogs.length > 30) {
      room.webhookLogs = room.webhookLogs.slice(-30);
    }
    saveStore(store);

    res.status(receipt.ok ? 200 : 502).json({ receipt });
  });

  app.get('/api/webhooks/logs/:roomId', requireRoomAuth, (req: AuthenticatedRequest, res: Response) => {
    const roomId = req.auth!.roomId;
    const room = getOrCreateRoom(roomId);
    res.json({ logs: room.webhookLogs.slice().reverse() });
  });

  // Vite or Static Hosting
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`StudioCAD server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

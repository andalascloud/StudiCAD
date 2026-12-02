import { CommitNode, EncryptedEnvelope } from '../types/cad';

const DB_NAME = 'studiocad_vault_db';
const DB_VERSION = 1;
const STORE_COMMITS = 'commits';
const STORE_META = 'meta';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function computeKeyFingerprint(passphrase: string): Promise<string> {
  const digest = await sha256Hex(`studiocad-fp:${passphrase}`);
  const upper = digest.slice(0, 16).toUpperCase();
  return `${upper.slice(0, 4)}-${upper.slice(4, 8)}-${upper.slice(8, 12)}-${upper.slice(12, 16)}`;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations: 210000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export interface DecryptedCommitPayload {
  message: string;
  code: string;
  materialId: string;
  volumeMm3: number;
  boundingBoxMm: [number, number, number];
}

export async function encryptCommitEnvelope(
  commit: CommitNode,
  passphrase: string,
  triangleCount: number,
): Promise<EncryptedEnvelope> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const keyFingerprint = await computeKeyFingerprint(passphrase);

  const payload: DecryptedCommitPayload = {
    message: commit.message,
    code: commit.code,
    materialId: commit.materialId,
    volumeMm3: commit.volumeMm3,
    boundingBoxMm: commit.boundingBoxMm,
  };

  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const encryptedBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    plaintext,
  );

  return {
    commitId: commit.commitId,
    parentId: commit.parentId,
    branch: commit.branch,
    author: commit.author,
    timestamp: commit.timestamp,
    keyFingerprint,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(encryptedBuf)),
    summary: {
      volumeMm3: commit.volumeMm3,
      boundingBoxMm: commit.boundingBoxMm,
      triangleCount,
    },
  };
}

export async function decryptCommitEnvelope(
  envelope: EncryptedEnvelope,
  passphrase: string,
): Promise<CommitNode> {
  const salt = fromBase64(envelope.salt);
  const iv = fromBase64(envelope.iv);
  const cipherBytes = fromBase64(envelope.ciphertext);
  const key = await deriveAesKey(passphrase, salt);

  const decryptedBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    cipherBytes.buffer as ArrayBuffer,
  );
  const parsed = JSON.parse(new TextDecoder().decode(decryptedBuf)) as DecryptedCommitPayload;

  return {
    commitId: envelope.commitId,
    parentId: envelope.parentId,
    branch: envelope.branch,
    author: envelope.author,
    timestamp: envelope.timestamp,
    message: parsed.message,
    code: parsed.code,
    materialId: parsed.materialId,
    volumeMm3: parsed.volumeMm3,
    boundingBoxMm: parsed.boundingBoxMm,
    encrypted: true,
  };
}

// ---------------------------------------------------------------------------
// IndexedDB Local-First Persistence
// ---------------------------------------------------------------------------

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_COMMITS)) {
        db.createObjectStore(STORE_COMMITS, { keyPath: 'commitId' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveEncryptedEnvelopeLocal(
  roomId: string,
  envelope: EncryptedEnvelope,
): Promise<void> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_COMMITS, 'readwrite');
    tx.objectStore(STORE_COMMITS).put({ ...envelope, roomId });
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function loadEncryptedEnvelopesLocal(
  roomId: string,
): Promise<EncryptedEnvelope[]> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_COMMITS, 'readonly');
    const req = tx.objectStore(STORE_COMMITS).getAll();
    req.onsuccess = () => {
      db.close();
      const rows = (req.result as Array<EncryptedEnvelope & { roomId?: string }>).filter(
        (r) => r.roomId === roomId,
      );
      rows.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
      resolve(rows);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function saveWorkspaceMeta(key: string, value: unknown): Promise<void> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({ key, value });
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function loadWorkspaceMeta<T>(key: string): Promise<T | null> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).get(key);
    req.onsuccess = () => {
      db.close();
      const row = req.result as { key: string; value: T } | undefined;
      resolve(row ? row.value : null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

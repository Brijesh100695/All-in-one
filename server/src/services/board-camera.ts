import crypto from 'node:crypto';

/**
 * Ephemeral WebRTC signalling state for Board live examinations.
 *
 * Media never passes through or is persisted by the API.  The server only
 * holds SDP offers/answers long enough for the student and authorised admin
 * browser to establish a direct peer connection.  Render deployments with
 * more than one instance should use sticky sessions or a shared signalling
 * store; this in-memory implementation is intentionally fail-closed and
 * expires abandoned sessions quickly.
 */
export type CameraSessionStatus = 'WAITING_FOR_ADMIN' | 'ANSWERED' | 'CONNECTED' | 'DISCONNECTED' | 'CLOSED';

export type BoardCameraSession = {
  id: string;
  board: 'UP_BOARD_CLASS_10' | 'CBSE_CLASS_10';
  paperId: string;
  attemptId: string;
  studentId: string;
  offer: string;
  answer: string | null;
  status: CameraSessionStatus;
  createdAt: string;
  lastSeenAt: string;
  closedAt: string | null;
  deviceType: 'MOBILE' | 'TABLET' | 'DESKTOP' | 'UNKNOWN';
};

const sessions = new Map<string, BoardCameraSession>();
const SESSION_TTL_MS = Math.max(60_000, Number(process.env.BOARD_CAMERA_SESSION_TTL_MS || 15 * 60_000));
const MAX_SDP_BYTES = Math.max(16_384, Number(process.env.BOARD_CAMERA_MAX_SDP_BYTES || 250_000));

/**
 * SDP is a line-oriented protocol. JSON preserves its bytes, but using trim()
 * or slice() on it can delete the terminal line boundary or cut an ICE line.
 * Normalize every accepted offer/answer to CRLF without changing its content.
 */
export function normalizeSdp(value: unknown, kind: 'offer' | 'answer') {
  if (typeof value !== 'string') throw new Error(`A WebRTC ${kind} SDP string is required.`);
  if (!value.length || Buffer.byteLength(value, 'utf8') > MAX_SDP_BYTES) throw new Error(`WebRTC ${kind} SDP is empty or exceeds the ${MAX_SDP_BYTES}-byte limit.`);
  const unixLines = value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const normalized = `${unixLines.endsWith('\n') ? unixLines : `${unixLines}\n`}`.replace(/\n/g, '\r\n');
  const lines = normalized.split('\r\n').filter(Boolean);
  if (lines[0] !== 'v=0' || !lines.some((line) => line.startsWith('o=')) || !lines.some((line) => line.startsWith('s=')) || !lines.some((line) => line.startsWith('t=')) || !lines.some((line) => line.startsWith('m=video'))) throw new Error(`WebRTC ${kind} SDP is malformed.`);
  return normalized;
}

function cleanup() {
  const now = Date.now();
  for (const [id, session] of sessions) {
    const last = new Date(session.lastSeenAt).getTime();
    if (session.closedAt || !Number.isFinite(last) || now - last > SESSION_TTL_MS) sessions.delete(id);
  }
}

function touch(session: BoardCameraSession) {
  session.lastSeenAt = new Date().toISOString();
  return session;
}

export function cameraIceServers(sessionTtlSeconds = Math.ceil(SESSION_TTL_MS / 1000)): Array<{ urls: string | string[]; username?: string; credential?: string }> {
  const stunUrls = String(process.env.BOARD_CAMERA_STUN_URLS || 'stun:stun.l.google.com:19302').split(',').map((url) => url.trim()).filter(Boolean);
  const turnUrls = String(process.env.BOARD_CAMERA_TURN_URLS || '').split(',').map((url) => url.trim()).filter(Boolean);
  const turnSecret = String(process.env.BOARD_CAMERA_TURN_SHARED_SECRET || '');
  // Coturn's REST API format: a temporary username is signed on every config
  // request. Long-lived TURN credentials are never returned to browsers.
  if (turnUrls.length && turnSecret) {
    const username = `${Math.floor(Date.now() / 1000) + Math.max(60, sessionTtlSeconds)}:board-camera`;
    const credential = crypto.createHmac('sha1', turnSecret).update(username).digest('base64');
    return [{ urls: stunUrls }, { urls: turnUrls, username, credential }];
  }
  return [{ urls: stunUrls }];
}

export function createCameraSession(input: { board: BoardCameraSession['board']; paperId: string; attemptId: string; studentId: string; offer: string; deviceType?: BoardCameraSession['deviceType'] }): BoardCameraSession {
  cleanup();
  for (const [id, existing] of sessions) {
    if (existing.attemptId === input.attemptId && !existing.closedAt) sessions.delete(id);
  }
  const now = new Date().toISOString();
  const session: BoardCameraSession = {
    id: crypto.randomUUID(), board: input.board, paperId: input.paperId, attemptId: input.attemptId,
    studentId: input.studentId, offer: input.offer, answer: null, status: 'WAITING_FOR_ADMIN',
    createdAt: now, lastSeenAt: now, closedAt: null,
    deviceType: input.deviceType || 'UNKNOWN',
  };
  sessions.set(session.id, session);
  return session;
}

export function findCameraSession(id: string) {
  cleanup();
  return sessions.get(id) || null;
}

export function listCameraSessions(paperId: string) {
  cleanup();
  return [...sessions.values()].filter((session) => session.paperId === paperId && !session.closedAt);
}

export function setCameraAnswer(id: string, answer: string) {
  const session = findCameraSession(id);
  if (!session) return null;
  session.answer = answer;
  session.status = 'ANSWERED';
  return touch(session);
}

export function updateCameraStatus(id: string, status: CameraSessionStatus) {
  const session = findCameraSession(id);
  if (!session) return null;
  if (status !== 'CLOSED') session.status = status;
  if (status === 'CLOSED') session.closedAt = new Date().toISOString();
  return touch(session);
}

export function closeCameraSession(id: string) {
  const session = findCameraSession(id);
  if (!session) return null;
  session.closedAt = new Date().toISOString();
  session.status = 'CLOSED';
  return session;
}

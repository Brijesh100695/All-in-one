import crypto from 'node:crypto';

/**
 * Ephemeral WebRTC signalling state for UP Board live examinations.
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
  board: 'UP_BOARD_CLASS_10';
  paperId: string;
  attemptId: string;
  studentId: string;
  offer: string;
  answer: string | null;
  status: CameraSessionStatus;
  createdAt: string;
  lastSeenAt: string;
  closedAt: string | null;
};

const sessions = new Map<string, BoardCameraSession>();
const SESSION_TTL_MS = Math.max(60_000, Number(process.env.BOARD_CAMERA_SESSION_TTL_MS || 15 * 60_000));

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

export function cameraIceServers(): Array<{ urls: string | string[]; username?: string; credential?: string }> {
  const configured = String(process.env.BOARD_CAMERA_ICE_SERVERS || '').trim();
  if (configured) {
    try {
      const parsed = JSON.parse(configured);
      if (Array.isArray(parsed) && parsed.length) return parsed.filter((item) => item && (item.urls || item.url));
    } catch {
      // Keep the safe public STUN fallback when an optional env value is bad.
    }
  }
  return [{ urls: 'stun:stun.l.google.com:19302' }];
}

export function createCameraSession(input: { paperId: string; attemptId: string; studentId: string; offer: string }): BoardCameraSession {
  cleanup();
  for (const [id, existing] of sessions) {
    if (existing.attemptId === input.attemptId && !existing.closedAt) sessions.delete(id);
  }
  const now = new Date().toISOString();
  const session: BoardCameraSession = {
    id: crypto.randomUUID(), board: 'UP_BOARD_CLASS_10', paperId: input.paperId, attemptId: input.attemptId,
    studentId: input.studentId, offer: input.offer, answer: null, status: 'WAITING_FOR_ADMIN',
    createdAt: now, lastSeenAt: now, closedAt: null,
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

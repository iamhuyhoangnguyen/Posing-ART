import { safeGetLocalStorage, safeSetLocalStorage } from "../utils/safeStorage";
import { CAPTURED_STORAGE_KEY, SHOTLIST_STORAGE_KEY } from "../utils/shotlistStorage";
import { getCurrentUser } from "../utils/userAuth";
import { getUserRecordsByType, syncRecord } from "./syncService";

export const SHOTLIST_SESSIONS_KEY = "posing_shotlist_sessions_v1";
export const ACTIVE_SHOTLIST_SESSION_KEY = "posing_active_shotlist_session_v1";
export const DEFAULT_SESSION_ID = "default-session";
export const DEFAULT_SESSION_NAME = "Buổi chụp hiện tại";

export interface ShotlistSession {
  id: string;
  name: string;
  shootDate?: string;
  itemKeys: string[];
  capturedKeys: string[];
  shareToken?: string;
  updatedAt: number;
}

function readLegacyKeyArray(storageKey: string): string[] {
  const raw = safeGetLocalStorage(storageKey);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((entry): entry is string => typeof entry === "string" && entry.length > 0))];
  } catch {
    return [];
  }
}

function sanitizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0))];
}

function sanitizeSession(raw: unknown): ShotlistSession | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const candidate = raw as Partial<ShotlistSession>;
  if (typeof candidate.id !== "string" || !candidate.id.trim()) return null;
  const name = typeof candidate.name === "string" && candidate.name.trim()
    ? candidate.name.trim().slice(0, 120)
    : DEFAULT_SESSION_NAME;
  const shootDate = typeof candidate.shootDate === "string" && candidate.shootDate.trim()
    ? candidate.shootDate.trim().slice(0, 40)
    : undefined;
  const shareToken = typeof candidate.shareToken === "string" && candidate.shareToken.trim()
    ? candidate.shareToken.trim()
    : undefined;
  const updatedAt = typeof candidate.updatedAt === "number" && Number.isFinite(candidate.updatedAt) && candidate.updatedAt > 0
    ? candidate.updatedAt
    : Date.now();
  return {
    id: candidate.id.trim(),
    name,
    ...(shootDate ? { shootDate } : {}),
    itemKeys: sanitizeStringList(candidate.itemKeys),
    capturedKeys: sanitizeStringList(candidate.capturedKeys),
    ...(shareToken ? { shareToken } : {}),
    updatedAt,
  };
}

function mirrorActiveSessionToLegacyKeys(session: ShotlistSession | undefined): void {
  if (!session) return;
  safeSetLocalStorage(SHOTLIST_STORAGE_KEY, JSON.stringify(session.itemKeys));
  safeSetLocalStorage(CAPTURED_STORAGE_KEY, JSON.stringify(session.capturedKeys));
}

function saveSessionsState(sessions: ShotlistSession[], activeId?: string): ShotlistSession[] {
  const safeList = sessions.length > 0
    ? sessions
    : [{
      id: DEFAULT_SESSION_ID,
      name: DEFAULT_SESSION_NAME,
      itemKeys: [],
      capturedKeys: [],
      updatedAt: Date.now(),
    }];
  safeSetLocalStorage(SHOTLIST_SESSIONS_KEY, JSON.stringify(safeList));
  const resolvedActiveId = activeId && safeList.some((s) => s.id === activeId)
    ? activeId
    : safeList[0].id;
  safeSetLocalStorage(ACTIVE_SHOTLIST_SESSION_KEY, resolvedActiveId);
  mirrorActiveSessionToLegacyKeys(safeList.find((s) => s.id === resolvedActiveId) || safeList[0]);
  return safeList;
}

/**
 * Loads all shotlist sessions. On first run (when `posing_shotlist_sessions_v1` does not exist),
 * migrates existing `posing_shotlist_v1` and `posing_captured_v1` into a default session with zero data loss.
 */
export function getShotlistSessions(): ShotlistSession[] {
  const raw = safeGetLocalStorage(SHOTLIST_SESSIONS_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const sanitized = parsed
          .map(sanitizeSession)
          .filter((item): item is ShotlistSession => item !== null);
        if (sanitized.length > 0) {
          return sanitized;
        }
      }
    } catch {
      // Fall through to migration/default creation
    }
  }

  // One-time auto-migration from legacy v1 keys
  const migratedSession: ShotlistSession = {
    id: DEFAULT_SESSION_ID,
    name: DEFAULT_SESSION_NAME,
    itemKeys: readLegacyKeyArray(SHOTLIST_STORAGE_KEY),
    capturedKeys: readLegacyKeyArray(CAPTURED_STORAGE_KEY),
    updatedAt: Date.now(),
  };
  return saveSessionsState([migratedSession], migratedSession.id);
}

export function getActiveSessionId(): string {
  const sessions = getShotlistSessions();
  const storedId = safeGetLocalStorage(ACTIVE_SHOTLIST_SESSION_KEY);
  if (storedId && sessions.some((s) => s.id === storedId)) {
    return storedId;
  }
  const fallbackId = sessions[0].id;
  safeSetLocalStorage(ACTIVE_SHOTLIST_SESSION_KEY, fallbackId);
  mirrorActiveSessionToLegacyKeys(sessions[0]);
  return fallbackId;
}

export function getActiveShotlistSession(): ShotlistSession {
  const sessions = getShotlistSessions();
  const activeId = getActiveSessionId();
  return sessions.find((s) => s.id === activeId) || sessions[0];
}

export function setActiveSessionId(id: string): ShotlistSession | null {
  const sessions = getShotlistSessions();
  const target = sessions.find((s) => s.id === id);
  if (!target) return null;
  safeSetLocalStorage(ACTIVE_SHOTLIST_SESSION_KEY, target.id);
  mirrorActiveSessionToLegacyKeys(target);
  return target;
}

export function createShotlistSession(name: string, shootDate?: string): ShotlistSession {
  const sessions = getShotlistSessions();
  const trimmedName = name.trim().slice(0, 120) || `Buổi chụp ${sessions.length + 1}`;
  const trimmedDate = shootDate?.trim().slice(0, 40) || undefined;
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? `session-${crypto.randomUUID()}`
    : `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const created: ShotlistSession = {
    id,
    name: trimmedName,
    ...(trimmedDate ? { shootDate: trimmedDate } : {}),
    itemKeys: [],
    capturedKeys: [],
    updatedAt: Date.now(),
  };

  saveSessionsState([...sessions, created], created.id);
  void syncShotlistSessionToCloud(created);
  return created;
}

export function renameShotlistSession(
  id: string,
  name: string,
  shootDate?: string,
): ShotlistSession | null {
  const sessions = getShotlistSessions();
  const index = sessions.findIndex((s) => s.id === id);
  if (index < 0) return null;

  const trimmedName = name.trim().slice(0, 120);
  if (!trimmedName) return null;

  const trimmedDate = shootDate !== undefined ? shootDate.trim().slice(0, 40) || undefined : sessions[index].shootDate;
  const updated: ShotlistSession = {
    ...sessions[index],
    name: trimmedName,
    ...(trimmedDate ? { shootDate: trimmedDate } : {}),
    updatedAt: Date.now(),
  };
  if (!trimmedDate) delete updated.shootDate;

  const next = [...sessions];
  next[index] = updated;
  saveSessionsState(next, getActiveSessionId());
  void syncShotlistSessionToCloud(updated);
  return updated;
}

export function deleteShotlistSession(id: string): {
  deleted: boolean;
  sessions: ShotlistSession[];
  activeSessionId: string;
} {
  const sessions = getShotlistSessions();
  const activeId = getActiveSessionId();
  if (sessions.length <= 1) {
    return { deleted: false, sessions, activeSessionId: activeId };
  }
  const target = sessions.find((s) => s.id === id);
  if (!target) {
    return { deleted: false, sessions, activeSessionId: activeId };
  }

  const remaining = sessions.filter((s) => s.id !== id);
  const nextActiveId = activeId === id ? remaining[0].id : activeId;
  const saved = saveSessionsState(remaining, nextActiveId);
  void syncShotlistSessionToCloud({ ...target, updatedAt: Date.now() }, true);
  return { deleted: true, sessions: saved, activeSessionId: nextActiveId };
}

export function toggleSessionShotlistItem(sessionId: string, key: string): ShotlistSession | null {
  if (!key) return null;
  const sessions = getShotlistSessions();
  const index = sessions.findIndex((s) => s.id === sessionId);
  if (index < 0) return null;

  const current = sessions[index];
  const exists = current.itemKeys.includes(key);
  const nextKeys = exists
    ? current.itemKeys.filter((k) => k !== key)
    : [...current.itemKeys, key];

  const updated: ShotlistSession = {
    ...current,
    itemKeys: nextKeys,
    updatedAt: Date.now(),
  };
  const next = [...sessions];
  next[index] = updated;
  saveSessionsState(next, getActiveSessionId());
  void syncShotlistSessionToCloud(updated);
  return updated;
}

export function toggleSessionCapturedItem(sessionId: string, key: string): ShotlistSession | null {
  if (!key) return null;
  const sessions = getShotlistSessions();
  const index = sessions.findIndex((s) => s.id === sessionId);
  if (index < 0) return null;

  const current = sessions[index];
  const exists = current.capturedKeys.includes(key);
  const nextKeys = exists
    ? current.capturedKeys.filter((k) => k !== key)
    : [...current.capturedKeys, key];

  const updated: ShotlistSession = {
    ...current,
    capturedKeys: nextKeys,
    updatedAt: Date.now(),
  };
  const next = [...sessions];
  next[index] = updated;
  saveSessionsState(next, getActiveSessionId());
  void syncShotlistSessionToCloud(updated);
  return updated;
}

/** Resets ONLY `capturedKeys` of the specified session; preserves `itemKeys` and all other sessions. */
export function resetSessionCaptured(sessionId: string): ShotlistSession | null {
  const sessions = getShotlistSessions();
  const index = sessions.findIndex((s) => s.id === sessionId);
  if (index < 0) return null;

  const updated: ShotlistSession = {
    ...sessions[index],
    capturedKeys: [],
    updatedAt: Date.now(),
  };
  const next = [...sessions];
  next[index] = updated;
  saveSessionsState(next, getActiveSessionId());
  void syncShotlistSessionToCloud(updated);
  return updated;
}

export function setSessionShareToken(sessionId: string, shareToken: string): ShotlistSession | null {
  const sessions = getShotlistSessions();
  const index = sessions.findIndex((s) => s.id === sessionId);
  if (index < 0) return null;

  const updated: ShotlistSession = {
    ...sessions[index],
    shareToken,
    updatedAt: Date.now(),
  };
  const next = [...sessions];
  next[index] = updated;
  saveSessionsState(next, getActiveSessionId());
  void syncShotlistSessionToCloud(updated);
  return updated;
}

export function restoreShotlistSessionsFromBackup(incomingSessions: unknown[]): ShotlistSession[] {
  const sanitized = incomingSessions
    .map(sanitizeSession)
    .filter((item): item is ShotlistSession => item !== null);
  if (sanitized.length === 0) {
    return getShotlistSessions();
  }
  return saveSessionsState(sanitized, sanitized[0].id);
}

/** Best-effort cloud sync for a single shotlist session when the user is signed in. */
export async function syncShotlistSessionToCloud(
  session: ShotlistSession,
  isDeleted = false,
): Promise<void> {
  try {
    const user = getCurrentUser();
    if (!user?.token) return;
    await syncRecord("shotlist_session", `shotlist-session:${session.id}`, session, isDeleted);
  } catch (err) {
    console.warn("Shotlist session cloud sync deferred:", err);
  }
}

/** Merges cloud `shotlist_session` records into local storage using Last-Write-Wins (`updatedAt`). */
export function mergeCloudShotlistSessions(): ShotlistSession[] {
  const localSessions = getShotlistSessions();
  const activeId = getActiveSessionId();
  const cloudRecords = getUserRecordsByType<ShotlistSession>("shotlist_session");
  if (!cloudRecords.length) return localSessions;

  const mergedById = new Map<string, ShotlistSession>(
    localSessions.map((session) => [session.id, session]),
  );

  let changed = false;
  for (const record of cloudRecords) {
    const remote = sanitizeSession(record.data);
    if (!remote) continue;
    const local = mergedById.get(remote.id);
    if (!local || remote.updatedAt > local.updatedAt) {
      mergedById.set(remote.id, remote);
      changed = true;
    }
  }

  if (!changed) return localSessions;
  return saveSessionsState([...mergedById.values()], activeId);
}

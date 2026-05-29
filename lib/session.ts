const SESSION_KEY = "bitchat-session-id";

let cachedSessionId: string | null = null;

function allowSessionPersist(): boolean {
  return process.env.NEXT_PUBLIC_ALLOW_SESSION_PERSIST === "true";
}

export function getOrCreateSessionId(): string {
  if (cachedSessionId) {
    return cachedSessionId;
  }

  if (typeof window === "undefined") {
    cachedSessionId = crypto.randomUUID();
    return cachedSessionId;
  }

  if (allowSessionPersist()) {
    const stored = window.localStorage.getItem(SESSION_KEY);
    if (stored) {
      cachedSessionId = stored;
      return stored;
    }
  }

  cachedSessionId = crypto.randomUUID();

  if (allowSessionPersist()) {
    window.localStorage.setItem(SESSION_KEY, cachedSessionId);
  }

  return cachedSessionId;
}

/**
 * Auth session storage and JWT lifecycle helpers.
 * Uses sessionStorage so closing the browser immediately ends the session,
 * and tracks JWT expiration so sessions expire automatically in < 10 minutes.
 */

export const RESERVED_ROUTES = [
  "book", "dashboard", "bookings", "calendar", "customers", "finance",
  "reports", "settings", "notifications", "tenants", "subscriptions",
  "crm", "agreements", "jobs", "vendors", "masters", "roadmap", "staff",
  "profile", "attendance", "leaves", "login", "superadmin", "leads",
  "feedback", "system",
];

const AUTH_KEYS = [
  "hm_token",
  "hm_user",
  "hm_tenant",
  "hm_venue",
  "hm_logged_in",
  "hm_role",
  "hm_subscription",
  "hm_superadmin_token",
  "hm_session_expires_at",
];

const SESSION_EXPIRES_AT_KEY = "hm_session_expires_at";

/** Extract the tenant slug from the current browser URL. Returns null on root or reserved routes. */
export function getUrlSlug(pathname = window.location.pathname) {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length > 0 && !RESERVED_ROUTES.includes(parts[0])) {
    return parts[0];
  }
  return null;
}

/** Return the appropriate login path preserving tenant slug if present. */
export function getLoginRedirectPath(pathname = window.location.pathname) {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length > 0 && parts[0] === "superadmin") {
    return "/superadmin";
  }
  const slug = getUrlSlug(pathname);
  return slug ? `/${slug}/login` : "/login";
}

/** Decode JWT payload without verifying signature (for client-side expiry checks only). */
export function parseJwtPayload(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

/** Return milliseconds remaining before JWT expires, or 0 if missing/invalid/expired. */
export function getTokenRemainingMs(token) {
  const payload = parseJwtPayload(token);
  if (!payload || typeof payload.exp !== "number") return 0;

  const storedRaw = sessionStorage.getItem(SESSION_EXPIRES_AT_KEY);
  const storedExpiresAt = storedRaw ? Number(storedRaw) : NaN;
  if (Number.isFinite(storedExpiresAt)) {
    const maxTtl =
      typeof payload.iat === "number" && payload.exp > payload.iat
        ? (payload.exp - payload.iat) * 1000
        : Infinity;
    return Math.max(0, Math.min(storedExpiresAt - Date.now(), maxTtl));
  }

  return Math.max(0, payload.exp * 1000 - Date.now());
}

/** True if the JWT is missing, malformed, or past its expiration. */
export function isTokenExpired(token) {
  return getTokenRemainingMs(token) <= 0;
}

/** Purge any legacy auth keys from localStorage so old persistent tokens cannot survive. */
export function clearLegacyLocalStorageAuth() {
  for (const key of AUTH_KEYS) {
    localStorage.removeItem(key);
  }
}

/** Clear all auth session data from both sessionStorage and localStorage. */
export function clearAuthStorage() {
  clearLegacyLocalStorageAuth();
  for (const key of AUTH_KEYS) {
    sessionStorage.removeItem(key);
  }
  sessionStorage.removeItem("hm_environment");
}

function readJson(key) {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  if (value === undefined || value === null) {
    sessionStorage.removeItem(key);
    return;
  }
  sessionStorage.setItem(key, JSON.stringify(value));
}

export function getAuthToken() {
  if (localStorage.getItem("hm_token")) {
    clearLegacyLocalStorageAuth();
  }
  return sessionStorage.getItem("hm_token");
}

/** Persist a fresh login/impersonation session into sessionStorage with clock-skew-safe expiry tracking. */
export function saveAuthSession({ token, user, tenant, subscription, environment }) {
  clearLegacyLocalStorageAuth();
  if (token) {
    sessionStorage.setItem("hm_token", token);
    const payload = parseJwtPayload(token);
    if (payload && typeof payload.exp === "number" && typeof payload.iat === "number" && payload.exp > payload.iat) {
      const ttlMs = (payload.exp - payload.iat) * 1000;
      sessionStorage.setItem(SESSION_EXPIRES_AT_KEY, String(Date.now() + ttlMs));
    } else if (payload && typeof payload.exp === "number") {
      sessionStorage.setItem(SESSION_EXPIRES_AT_KEY, String(payload.exp * 1000));
    } else {
      sessionStorage.removeItem(SESSION_EXPIRES_AT_KEY);
    }
  }
  if (user !== undefined) writeJson("hm_user", user);
  if (tenant !== undefined) writeJson("hm_tenant", tenant);
  if (subscription !== undefined) writeJson("hm_subscription", subscription);
  if (environment) sessionStorage.setItem("hm_environment", environment);
}

export const getStoredUser = () => readJson("hm_user");
export const setStoredUser = (user) => writeJson("hm_user", user);

export const getStoredTenant = () => readJson("hm_tenant");
export const setStoredTenant = (tenant) => writeJson("hm_tenant", tenant);

export const getStoredVenue = () => readJson("hm_venue");
export const setStoredVenue = (venue) => writeJson("hm_venue", venue);

export const getStoredSubscription = () => readJson("hm_subscription");
export const setStoredSubscription = (sub) => writeJson("hm_subscription", sub);

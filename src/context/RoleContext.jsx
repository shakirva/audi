import { createContext, useContext, useState, useEffect, useCallback } from "react";
import { authAPI } from "../services/api";
import { PERMISSIONS } from "./rolePermissions";
import {
  clearAuthStorage,
  clearLegacyLocalStorageAuth,
  getAuthToken,
  getStoredSubscription,
  getStoredTenant,
  getStoredUser,
  getStoredVenue,
  getTokenRemainingMs,
  getUrlSlug,
  isTokenExpired,
  saveAuthSession,
  setStoredSubscription,
  setStoredTenant,
  setStoredUser,
  setStoredVenue,
} from "../utils/authStorage";

const RoleContext = createContext(null);

function hasValidInitialToken() {
  clearLegacyLocalStorageAuth();
  const token = getAuthToken();
  if (!token || isTokenExpired(token)) {
    clearAuthStorage();
    return false;
  }
  return true;
}

// ─── Provider ───────────────────────────────────────────────
export function RoleProvider({ children }) {
  const [isLoggedIn, setIsLoggedIn] = useState(() => hasValidInitialToken());
  const [user, setUser] = useState(() => (getAuthToken() ? getStoredUser() : null));
  const [tenant, setTenant] = useState(() => (getAuthToken() ? getStoredTenant() : null));
  const [venueInfo, setVenueInfoState] = useState(() => (getAuthToken() ? getStoredVenue() : null));
  const [activeEnvironment, setActiveEnvironmentState] = useState(() => {
    return sessionStorage.getItem("hm_environment") || "production";
  });
  const [subscription, setSubscriptionState] = useState(() =>
    getAuthToken() ? getStoredSubscription() : null
  );

  const role = user?.role || "Owner";

  const [managerRevenueEnabled, setManagerRevenueEnabledState] = useState(
    () => localStorage.getItem("hm_mgr_revenue") !== "false"
  );
  
  const [moduleAccess, setModuleAccessState] = useState(() => {
    try {
      const stored = localStorage.getItem("hm_module_access");
      return stored ? JSON.parse(stored) : {};
    } catch { return {}; }
  });

  const logout = useCallback(() => {
    clearAuthStorage();
    setUser(null);
    setTenant(null);
    setVenueInfoState(null);
    setSubscriptionState(null);
    setActiveEnvironmentState("production");
    setIsLoggedIn(false);

    // Try to clear PWA caches in the background (non-blocking)
    try {
      if ("caches" in window) {
        caches.keys().then(names => names.forEach(name => caches.delete(name))).catch(() => {});
      }
    } catch (e) {
      // Ignore — logout already happened
    }
  }, []);

  // ─── Token verification on mount ─────────────────────────
  useEffect(() => {
    const token = getAuthToken();
    if (!token || isTokenExpired(token)) {
      clearAuthStorage();
      setUser(null);
      setTenant(null);
      setVenueInfoState(null);
      setSubscriptionState(null);
      setIsLoggedIn(false);
      return;
    }

    const urlSlug = getUrlSlug();
    const cachedTenant = getStoredTenant();

    // CRITICAL CHECK: If we're on a tenant URL but the cached token belongs
    // to a DIFFERENT tenant, clear everything and force re-login.
    if (urlSlug && cachedTenant?.slug && cachedTenant.slug !== urlSlug) {
      logout();
      return;
    }

    // Always verify active session with backend on mount/reload
    authAPI.getMe()
      .then((response) => {
        const payload = response.data?.success ? response.data.data : response.data;
        
        // SECOND CHECK: verify server-returned tenant matches URL
        if (urlSlug && payload.tenant?.slug && payload.tenant.slug !== urlSlug) {
          logout();
          return;
        }

        setUser(payload.user);
        setTenant(payload.tenant);
        setStoredUser(payload.user);
        if (payload.tenant) {
          setStoredTenant(payload.tenant);
          // Redirect non-SuperAdmin users to their slug URL if needed
          if (payload.user.role !== "SuperAdmin" && payload.tenant.slug) {
            const expectedPrefix = `/${payload.tenant.slug}`;
            if (!window.location.pathname.startsWith(expectedPrefix)) {
              window.location.href = `${expectedPrefix}/dashboard`;
            }
          }
        }
        if (payload.subscription) {
          setSubscriptionState(payload.subscription);
          setStoredSubscription(payload.subscription);
        }
      })
      .catch((err) => {
        // Logout on auth rejection (401/403) or when session cannot be verified
        if (!err.response || err.response.status === 401 || err.response.status === 403) {
          logout();
        }
      });
  }, [logout]);

  // ─── Automatic expiry enforcement (timer + focus/visibility) ─────────
  useEffect(() => {
    const handleAuthExpired = () => logout();
    window.addEventListener("hm-auth-expired", handleAuthExpired);
    return () => window.removeEventListener("hm-auth-expired", handleAuthExpired);
  }, [logout]);

  useEffect(() => {
    if (!isLoggedIn) return;

    const checkSession = () => {
      const token = getAuthToken();
      if (!token || isTokenExpired(token)) {
        logout();
        return true;
      }
      return false;
    };

    if (checkSession()) return;

    const remainingMs = getTokenRemainingMs(getAuthToken());
    const expiryTimer = setTimeout(() => {
      logout();
    }, remainingMs + 250);

    const handleResume = () => {
      if (document.visibilityState === "hidden") return;
      checkSession();
    };

    window.addEventListener("focus", handleResume);
    document.addEventListener("visibilitychange", handleResume);

    return () => {
      clearTimeout(expiryTimer);
      window.removeEventListener("focus", handleResume);
      document.removeEventListener("visibilitychange", handleResume);
    };
  }, [isLoggedIn, logout]);

  // ─── Login ────────────────────────────────────────────────
  const login = async (email, password, tenantSlug) => {
    try {
      const response = await authAPI.login(email, password, tenantSlug);
      // V1 API wraps response in .data
      const payload = response.data?.success ? response.data.data : response.data;
      const defaultEnv = payload.user.role === "Tester" ? "sandbox" : "production";

      saveAuthSession({
        token: payload.token,
        user: payload.user,
        tenant: payload.tenant || null,
        subscription: payload.subscription || null,
        environment: defaultEnv,
      });

      // Redirect non-SuperAdmin to their tenant slug URL
      if (payload.tenant && payload.user.role !== "SuperAdmin" && payload.tenant.slug) {
        const expectedPrefix = `/${payload.tenant.slug}`;
        if (!window.location.pathname.startsWith(expectedPrefix)) {
          window.location.href = `${expectedPrefix}/dashboard`;
          return { ok: true };
        }
      }

      setUser(payload.user);
      setTenant(payload.tenant);
      setActiveEnvironmentState(defaultEnv);
      if (payload.subscription) {
        setSubscriptionState(payload.subscription);
      }
      setIsLoggedIn(true);
      return { ok: true, user: payload.user };
    } catch (err) {
      console.error("Login Error:", err);
      const msg = err.response?.data?.message || err.response?.data?.error || "Login failed";
      return { ok: false, error: msg };
    }
  };

  // ─── Other helpers ────────────────────────────────────────
  const setVenueInfo = (info) => {
    setVenueInfoState(info);
    setStoredVenue(info);
  };

  const switchEnvironment = (env) => {
    sessionStorage.setItem("hm_environment", env);
    setActiveEnvironmentState(env);
    // Reload page to reset all queries and state safely
    window.location.reload();
  };

  const setManagerRevenueEnabled = (val) => {
    localStorage.setItem("hm_mgr_revenue", val ? "true" : "false");
    setManagerRevenueEnabledState(val);
  };

  const can = (permission) => {
    if (role === "Manager" && !managerRevenueEnabled) {
      if (["canViewRevenue", "canViewPayments", "canViewReports"].includes(permission)) {
        return false;
      }
    }
    return PERMISSIONS[role]?.[permission] ?? false;
  };

  const setModuleAccess = (val) => {
    localStorage.setItem("hm_module_access", JSON.stringify(val));
    setModuleAccessState(val);
  };

  return (
    <RoleContext.Provider value={{
      role,
      user,
      tenant,
      venueInfo,
      setVenueInfo,
      isLoggedIn,
      activeEnvironment,
      switchEnvironment,
      login,
      logout,
      can,
      managerRevenueEnabled,
      setManagerRevenueEnabled,
      moduleAccess,
      setModuleAccess,
      setUser,
      subscription,
    }}>
      {children}
    </RoleContext.Provider>
  );
}

export function useRole() {
  const ctx = useContext(RoleContext);
  if (!ctx) throw new Error("useRole must be used inside RoleProvider");
  return ctx;
}

import axios from "axios";
import {
  clearAuthStorage,
  getAuthToken,
  getLoginRedirectPath,
  isTokenExpired,
} from "../utils/authStorage";

const API_BASE = import.meta.env.PROD ? "/api" : (import.meta.env.VITE_API_URL || "http://localhost:5005/api");

const api = axios.create({
  baseURL: API_BASE,
  timeout: 15000,
  headers: { "Content-Type": "application/json" },
});

// Attach JWT token and Environment header to every request
api.interceptors.request.use((config) => {
  const token = getAuthToken();
  if (token) {
    if (isTokenExpired(token) && !config.url?.includes("/auth/login")) {
      clearAuthStorage();
      window.dispatchEvent(new Event("hm-auth-expired"));
    } else {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  
  const env = sessionStorage.getItem("hm_environment");
  if (env) {
    config.headers["X-Environment"] = env;
  }
  
  return config;
});

// Handle 401 responses (expired or invalid token)
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      const reqUrl = error.config?.url || "";
      if (!reqUrl.includes("/auth/login")) {
        clearAuthStorage();
        window.dispatchEvent(new Event("hm-auth-expired"));
        // Prevent redirect loop if already on login page
        if (window.location.pathname.indexOf("/login") === -1) {
          window.location.href = getLoginRedirectPath();
        }
      }
    }
    if (error.response?.status === 403 && (error.response?.data?.code === "PLAN_UPGRADE_REQUIRED" || error.response?.data?.code === "LIMIT_EXCEEDED")) {
      // Dispatch global modal unless the request explicitly asked to suppress it (e.g., background fetches)
      if (!error.config?.hideUpgradeModal) {
        window.dispatchEvent(new CustomEvent("plan-upgrade-required", { detail: error.response.data }));
      }
    }
    
    return Promise.reject(error);
  }
);

// ═══════════════════════════════════
// AUTH
// ═══════════════════════════════════
export const authAPI = {
  login: (email, password, tenantSlug) => api.post("/v1/auth/login", { email, password, tenantSlug }),
  getMe: () => api.get("/v1/auth/me"),
  register: (data) => api.post("/v1/auth/register", data),
};

// ═══════════════════════════════════
// BOOKINGS
// ═══════════════════════════════════
export const bookingsAPI = {
  getAll: (params) => api.get("/v1/bookings", { params }),
  getById: (id) => api.get(`/v1/bookings/${id}`),
  create: (data) => api.post("/v1/bookings", data),
  createEnquiry: (data) => api.post("/v1/bookings/enquiry", data),
  update: (id, data) => api.put(`/v1/bookings/${id}`, data),
  updateStatus: (id, status) => api.patch(`/v1/bookings/${id}/status`, { status }),
  generateInvoice: (id) => api.post(`/v1/bookings/${id}/invoice`),
  adjustAmount: (id, data) => api.post(`/v1/bookings/${id}/adjust-amount`, data),
  issueRefund: (id, data) => api.post(`/v1/bookings/${id}/refund`, data),
  remove: (id) => api.delete(`/v1/bookings/${id}`),
  safeDelete: (id, options) => api.post(`/v1/bookings/${id}/safe-delete`, options),
  getStats: () => api.get("/v1/bookings/stats/dashboard"),
  getComparisonStats: () => api.get("/v1/bookings/stats/comparison"),
};

// ═══════════════════════════════════
// EXPENSES
// ═══════════════════════════════════
export const inventoryAPI = {
  getAll: () => api.get("/v1/inventory"),
  create: (data) => api.post("/v1/inventory", data),
  update: (id, data) => api.put(`/v1/inventory/${id}`, data),
  remove: (id) => api.delete(`/v1/inventory/${id}`)
};
export const expensesAPI = {
  getAll: (params) => api.get("/v1/expenses", { params }),
  create: (data) => api.post("/v1/expenses", data),
  update: (id, data) => api.put(`/v1/expenses/${id}`, data),
  remove: (id) => api.delete(`/v1/expenses/${id}`),
};

// ═══════════════════════════════════
// SETTINGS
// ═══════════════════════════════════
export const availabilityAPI = {
  check: (hall, date, ignoreBookingId = null) => {
    let url = `/v1/availability?hall=${encodeURIComponent(hall)}&date=${encodeURIComponent(date)}`;
    if (ignoreBookingId) url += `&ignoreBookingId=${ignoreBookingId}`;
    return api.get(url);
  },
  getMonth: (hall, year, month, ignoreBookingId = null) => {
    let url = `/v1/availability/month?hall=${encodeURIComponent(hall)}&year=${year}&month=${month}`;
    if (ignoreBookingId) url += `&ignoreBookingId=${ignoreBookingId}`;
    return api.get(url);
  },
};

export const feedbackAPI = {
  submit: (data) => api.post("/feedback", data),
  getAll: () => api.get("/feedback")
};

export const settingsAPI = {
  get: () => api.get("/v1/settings"),
  getPublic: (slug) => api.get(`/v1/settings/public/${slug}`),
  createPublicEnquiry: (slug, data) => api.post(`/v1/settings/public/${slug}/enquiry`, data),
  update: (data) => api.put("/v1/settings", data),
  uploadLogo: (formData) => api.post("/v1/settings/upload-logo", formData, {
    headers: { "Content-Type": "multipart/form-data" }
  }),
  getCustomers: () => api.get("/v1/settings/customers"),
  getUsers: () => api.get("/v1/settings/users"),
  resetSandbox: () => api.post("/v1/settings/sandbox/reset"),
  generateTester: (data) => api.post("/v1/settings/tester", data),
};

// ═══════════════════════════════════
// ENQUIRIES (CRM)
// ═══════════════════════════════════
export const enquiriesAPI = {
  getAll: (params) => api.get("/v1/enquiries", { params }),
  getById: (id) => api.get(`/v1/enquiries/${id}`),
  create: (data) => api.post("/v1/enquiries", data),
  update: (id, data) => api.put(`/v1/enquiries/${id}`, data),
  updateStatus: (id, status) => api.put(`/v1/enquiries/${id}`, { status }),
  getWaitlistMatches: (params) => api.get("/v1/enquiries/waitlist-matches", { params }),
  updateWaitlistStatus: (id, waitlistStatus) => api.put(`/v1/enquiries/${id}`, { waitlistStatus }),
  remove: (id) => api.delete(`/v1/enquiries/${id}`),
};

// ═══════════════════════════════════
// CUSTOMERS
// ═══════════════════════════════════
export const customersAPI = {
  getAll: (params) => api.get("/v1/customers", { params }),
  getById: (id) => api.get(`/v1/customers/${id}`),
  create: (data) => api.post("/v1/customers", data),
  update: (id, data) => api.put(`/v1/customers/${id}`, data),
  remove: (id) => api.delete(`/v1/customers/${id}`),
  findOrCreate: (data) => api.post("/v1/customers/find-or-create", data),
};

// ═══════════════════════════════════
// AGREEMENTS
// ═══════════════════════════════════
export const agreementsAPI = {
  getAll: (params) => api.get("/v1/agreements", { params }),
  getById: (id) => api.get(`/v1/agreements/${id}`),
  create: (data) => api.post("/v1/agreements", data),
  update: (id, data) => api.put(`/v1/agreements/${id}`, data),
  generate: (bookingId) => api.post(`/v1/agreements/generate/${bookingId}`),
};

// ═══════════════════════════════════
// PAYMENTS
// ═══════════════════════════════════
export const paymentsAPI = {
  getAll: (params) => api.get("/v1/payments", { params }),
  getById: (id) => api.get(`/v1/payments/${id}`),
  create: (data) => api.post("/v1/payments", data),
  update: (id, data) => api.put(`/v1/payments/${id}`, data),
  remove: (id) => api.delete(`/v1/payments/${id}`),
  getReceipt: (id) => api.get(`/v1/payments/${id}/receipt`),
};

// ═══════════════════════════════════
// JOBS
// ═══════════════════════════════════
export const jobsAPI = {
  getAll: (params) => api.get("/v1/jobs", { params }),
  getById: (id) => api.get(`/v1/jobs/${id}`),
  create: (data) => api.post("/v1/jobs", data),
  remove: (id) => api.delete(`/v1/jobs/${id}`),
  update: (id, data) => api.put(`/v1/jobs/${id}`, data),
  updateStatus: (id, status) => api.patch(`/v1/jobs/${id}/status`, { status }),
  toggleChecklist: (id, data) => api.post(`/v1/jobs/${id}/checklist/toggle`, data),
  addTask: (id, data) => api.post(`/v1/jobs/${id}/tasks`, data),
  removeTask: (id, taskId) => api.delete(`/v1/jobs/${id}/tasks/${taskId}`),
  assignStaff: (id, data) => api.post(`/v1/jobs/${id}/staff`, data),
  removeStaff: (id, staffId) => api.delete(`/v1/jobs/${id}/staff/${staffId}`),
};

// ═══════════════════════════════════
// MASTERS (Halls, Event Types, etc.)
// ═══════════════════════════════════
export const vendorsAPI = {
  getAll: (params, config = {}) => api.get("/v1/vendors", { params, ...config }),
  create: (data) => api.post("/v1/vendors", data),
  update: (id, data) => api.put(`/v1/vendors/${id}`, data),
  remove: (id) => api.delete(`/v1/vendors/${id}`),
  // Bills
  getBills: (vendorId) => api.get(`/v1/vendors/${vendorId}/bills`),
  createBill: (vendorId, data) => api.post(`/v1/vendors/${vendorId}/bills`, data),
  deleteBill: (vendorId, billId) => api.delete(`/v1/vendors/${vendorId}/bills/${billId}`),
  // Payments
  getPayments: (vendorId) => api.get(`/v1/vendors/${vendorId}/payments`),
  getAllPayments: (config = {}) => api.get("/v1/vendors/all-payments", config),
  createPayment: (vendorId, data) => api.post(`/v1/vendors/${vendorId}/payments`, data),
  updatePayment: (vendorId, paymentId, data) => api.put(`/v1/vendors/${vendorId}/payments/${paymentId}`, data),
  deletePayment: (vendorId, paymentId) => api.delete(`/v1/vendors/${vendorId}/payments/${paymentId}`),
  // Ledger
  getLedger: (vendorId) => api.get(`/v1/vendors/${vendorId}/ledger`),
};

export const mastersAPI = {
  getAll: (params) => api.get("/v1/masters", { params }), // fallback if needed, but not matching backend route
  getByType: (type) => api.get(`/v1/masters/${type}`),
  create: (data) => api.post(`/v1/masters/${data.type}`, data),
  update: (type, id, data) => api.put(`/v1/masters/${type}/${id}`, data),
  remove: (type, id) => api.delete(`/v1/masters/${type}/${id}`),
};

// ═══════════════════════════════════
// FOLLOW-UPS
// ═══════════════════════════════════
export const followupsAPI = {
  getAll: (params) => api.get("/v1/followups", { params }),
  create: (data) => api.post("/v1/followups", data),
  update: (id, data) => api.put(`/v1/followups/${id}`, data),
};

// ═══════════════════════════════════
// ACCOUNTS (Full Accounting Module)
// ═══════════════════════════════════
export const accountsAPI = {
  getCashBook: (params) => api.get("/v1/accounts/cash-book", { params }),
  getBankBook: (params) => api.get("/v1/accounts/bank-book", { params }),
  getStatement: (customerId) => api.get(`/v1/accounts/statement/${customerId}`),
  getDashboard: () => api.get("/v1/accounts/dashboard"),
  getLedger: (params) => api.get("/v1/accounts/ledger", { params }),
  getVouchers: (params) => api.get("/v1/accounts/vouchers", { params }),
  getChartOfAccounts: () => api.get("/v1/accounts/chart-of-accounts"),
  getCustomerLedger: (customerId) => api.get(`/v1/accounts/customer-ledger/${customerId}`),
  getBookingLedger: (bookingId) => api.get(`/v1/accounts/booking-ledger/${bookingId}`),
  getProfitLoss: (params) => api.get("/v1/accounts/profit-loss", { params }),
  getOutstanding: () => api.get("/v1/accounts/outstanding"),
  deleteVoucher: (id) => api.delete(`/v1/accounts/vouchers/${id}`),
};

// ═══════════════════════════════════
// ADMIN
// ═══════════════════════════════════
export const adminAPI = {
  getTenants: () => api.get("/admin/tenants"),
  createTenant: (data) => api.post("/admin/tenants", data),
  updateTenant: (id, data) => api.put(`/admin/tenants/${id}`, data),
  removeTenant: (id) => api.delete(`/admin/tenants/${id}`),
  updateSubscription: (id, data) => api.put(`/admin/tenants/${id}/subscription`, data),
  toggleSandbox: (id) => api.patch(`/admin/tenants/${id}/toggle-sandbox`),
  toggleStatus: (id) => api.patch(`/admin/tenants/${id}/status`),
  impersonate: (id) => api.post(`/admin/tenants/${id}/impersonate`),
};
// ═══════════════════════════════════
// DELETE PRE-CHECKS (Financial Impact)
// ═══════════════════════════════════
export const deleteChecksAPI = {
  booking: (bookingId) => api.get(`/v1/delete-checks/booking/${bookingId}`),
  customer: (customerId) => api.get(`/v1/delete-checks/customer/${customerId}`),
  enquiry: (enquiryId) => api.get(`/v1/delete-checks/enquiry/${enquiryId}`),
};

// ═══════════════════════════════════
// REPORTS (Access Check)
// ═══════════════════════════════════
export const reportsAPI = {
  checkAccess: () => api.get(`/v1/reports/access`),
};
// ═══════════════════════════════════
// HR & STAFF
// ═══════════════════════════════════
export const attendanceAPI = {
  getAll: (params) => api.get("/v1/attendance", { params }),
  checkIn: (data) => api.post("/v1/attendance/check-in", data),
  checkOut: (data) => api.post("/v1/attendance/check-out", data),
  update: (id, data) => api.put(`/v1/attendance/${id}`, data),
  remove: (id) => api.delete(`/v1/attendance/${id}`),
};

export const leavesAPI = {
  getAll: () => api.get("/v1/leaves"),
  create: (data) => api.post("/v1/leaves", data),
  update: (id, data) => api.put(`/v1/leaves/${id}`, data),
  remove: (id) => api.delete(`/v1/leaves/${id}`),
};

// ═══════════════════════════════════
// COMPLIANCE & DOCUMENTS
// ═══════════════════════════════════
export const complianceAPI = {
  getAll: (params) => api.get("/v1/compliance", { params }),
  get: (id) => api.get(`/v1/compliance/${id}`),
  getSummary: (config = {}) => api.get("/v1/compliance/summary", config),
  getDefaultTypes: () => api.get("/v1/compliance/types/defaults"),
  create: (data) => api.post("/v1/compliance", data),
  update: (id, data) => api.put(`/v1/compliance/${id}`, data),
  uploadFile: (id, formData) => api.post(`/v1/compliance/${id}/upload`, formData, {
    headers: { "Content-Type": "multipart/form-data" },
  }),
  remove: (id) => api.delete(`/v1/compliance/${id}`),
};

export default api;

// ═══════════════════════════════════
// USERS (Staff Management)
// ═══════════════════════════════════
export const usersAPI = {
  getAll: () => api.get("/v1/settings/users"),
  create: (data) => api.post("/v1/auth/register", data),
  update: (id, data) => api.put(`/v1/settings/users/${id}`, data),
  toggle: (id) => api.patch(`/v1/settings/users/${id}/toggle`),
  remove: (id) => api.delete(`/v1/settings/users/${id}`),
};

// ═══════════════════════════════════
// AUDIT LOGS (Activity)
// ═══════════════════════════════════
export const auditLogsAPI = {
  getAll: (params) => api.get("/v1/audit-logs", { params }),
  clear: () => api.delete("/v1/audit-logs/clear"),
};

/**
 * Check if an Axios error is a known plan/subscription restriction.
 * Use in catch blocks to suppress generic "Failed to load..." toasts
 * when the UpgradeModal will handle the UX instead.
 *
 * Usage:
 *   catch (err) {
 *     if (!isPlanRestriction(err)) addToast("Failed to load ...", "error");
 *   }
 */
export function isPlanRestriction(error) {
  const code = error?.response?.data?.code;
  return code === "PLAN_UPGRADE_REQUIRED" || code === "LIMIT_EXCEEDED";
}

export { api };

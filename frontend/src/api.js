const API_BASE = '/api';
const TOKEN_KEY = 'jansetu_auth_token';
const USER_KEY = 'jansetu_auth_user';

let refreshInFlight = null;

function getToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

function setSession(accessToken, user) {
  try {
    sessionStorage.removeItem('jansetu_refresh_token');
    if (accessToken) {
      sessionStorage.setItem(TOKEN_KEY, accessToken);
      sessionStorage.setItem(USER_KEY, JSON.stringify(user || null));
    } else {
      sessionStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(USER_KEY);
    }
  } catch {
    // ignore storage errors in restricted environments
  }
}

async function tryRefreshSession() {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) return false;
      const data = await res.json().catch(() => null);
      if (!data?.access_token) return false;
      setSession(data.access_token, data.user);
      return true;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

async function request(path, options = {}, _retried = false) {
  const token = getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'same-origin',
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const isAuthRoute =
      path === '/auth/login' ||
      path === '/auth/refresh' ||
      path === '/auth/logout' ||
      path.startsWith('/citizen-auth/');
    if (res.status === 401 && !isAuthRoute) {
      if (!_retried && token && (await tryRefreshSession())) {
        return request(path, options, true);
      }
      setSession('', null);
      window.dispatchEvent(new CustomEvent('jansetu:unauthorized'));
    }
    const err = new Error(data.detail || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  getStoredUser: () => {
    try {
      const raw = sessionStorage.getItem(USER_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },
  isAuthenticated: () => Boolean(getToken()),
  citizenSignup: (payload) =>
    request('/citizen-auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  citizenPasswordLogin: async (payload) => {
    const res = await request('/citizen-auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setSession(res.access_token, res.user);
    return res;
  },
  requestCitizenOtp: (payload) =>
    request('/citizen-auth/request-otp', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  verifyCitizenOtp: async (payload) => {
    const res = await request('/citizen-auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setSession(res.access_token, res.user);
    return res;
  },
  getMyGrievances: () => request('/citizen/my-grievances'),
  updateCitizenProfile: async (payload) => {
    const res = await request('/citizen/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (res?.user) {
      setSession(getToken(), res.user);
    }
    return res;
  },
  login: async (username, password) => {
    const res = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    setSession(res.access_token, res.user);
    return res;
  },
  logout: async () => {
    const token = getToken();
    try {
      if (token) {
        await fetch(`${API_BASE}/auth/logout`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({}),
        });
      }
    } catch {
      // ignore network error during client cleanup
    } finally {
      setSession('', null);
    }
  },
  getMe: () => request('/auth/me'),
  getCategories: () => request('/categories'),
  getDepartments: () => request('/departments'),
  getOverview: () => request('/analytics/overview'),
  getGrievances: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== '' && v !== false && v !== undefined && v !== null) {
        qs.set(k, String(v));
      }
    });
    return request(`/grievances/history?${qs.toString()}`);
  },
  getGrievanceDetail: (id, viewMode = 'public') =>
    request(`/grievances/${encodeURIComponent(id)}?view_mode=${encodeURIComponent(viewMode)}`),
  getLiveIncidentMap: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== '' && v !== false && v !== undefined && v !== null) {
        qs.set(k, String(v));
      }
    });
    return request(`/grievances/live-map?${qs.toString()}`);
  },
  analyzeIntake: (payload) =>
    request('/agent/intake', { method: 'POST', body: JSON.stringify(payload) }),
  submitGrievance: (payload) =>
    request('/grievances', { method: 'POST', body: JSON.stringify(payload) }),
  assignGrievance: (id, payload) =>
    request(`/grievances/${encodeURIComponent(id)}/assign`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updateStatus: (id, payload) =>
    request(`/grievances/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  createWorkOrder: (payload) =>
    request('/work-orders', { method: 'POST', body: JSON.stringify(payload) }),
  getSlaAlerts: (limit = 50) => request(`/sla/alerts?limit=${limit}`),
  getAuditLogs: (limit = 100) => request(`/audit-logs?limit=${limit}`),
  getNotifications: (limit = 60) => request(`/notifications?limit=${limit}`),
  getTraces: (limit = 25) => request(`/traces?limit=${limit}`),
  getLangfuseStatus: (check = false) => request(`/observability/langfuse?check=${check ? 'true' : 'false'}`),
  getRagStats: () => request('/rag/stats'),
  ragSearch: (payload) =>
    request('/rag/search', { method: 'POST', body: JSON.stringify(payload) }),
  requestPiiAccess: (id, reason) =>
    request(`/grievances/${encodeURIComponent(id)}/pii-access-request`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  listPiiAccessRequests: (statusFilter = '') =>
    request(`/pii-access-requests${statusFilter ? `?status_filter=${encodeURIComponent(statusFilter)}` : ''}`),
  reviewPiiAccessRequest: (requestId, decision, adminNote = '') =>
    request(`/pii-access-requests/${encodeURIComponent(requestId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ decision, admin_note: adminNote }),
    }),
  revealOriginalText: (id) =>
    request(`/grievances/${encodeURIComponent(id)}/original-text`),
  submitFeedback: (id, rating, comment = '', trackingToken = '') =>
    request(`/grievances/${encodeURIComponent(id)}/feedback`, {
      method: 'POST',
      body: JSON.stringify({ rating, comment, tracking_token: trackingToken }),
    }),
  updateGrievanceLocation: (id, payload) =>
    request(`/grievances/${encodeURIComponent(id)}/location`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  uploadGrievanceAttachment: async (id, file, captureSource = 'FILE_UPLOAD', trackingToken = '') => {
    const buildForm = () => {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('capture_source', captureSource);
      if (trackingToken) fd.append('tracking_token', trackingToken);
      return fd;
    };
    const send = async () => {
      const token = getToken();
      return fetch(`${API_BASE}/grievances/${encodeURIComponent(id)}/attachments`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: buildForm(),
      });
    };
    let res = await send();
    if (res.status === 401 && getToken() && (await tryRefreshSession())) {
      res = await send();
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.detail || `Photo upload failed (${res.status})`);
    }
    return data;
  },
  listGrievanceAttachments: (id, trackingToken = '') =>
    request(`/grievances/${encodeURIComponent(id)}/attachments`, {
      headers: trackingToken ? { 'X-Tracking-Token': trackingToken } : {},
    }),
  fetchAttachmentBlobUrl: async (grievanceId, attachmentId, trackingToken = '') => {
    const send = async () => {
      const token = getToken();
      const headers = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (trackingToken) headers['X-Tracking-Token'] = trackingToken;
      return fetch(
        `${API_BASE}/grievances/${encodeURIComponent(grievanceId)}/attachments/${encodeURIComponent(attachmentId)}`,
        { credentials: 'same-origin', headers }
      );
    };
    let res = await send();
    if (res.status === 401 && getToken() && (await tryRefreshSession())) {
      res = await send();
    }
    if (!res.ok) {
      throw new Error(`Could not load photo (${res.status})`);
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },
  getCitizenNotifications: (limit = 60) =>
    request(`/citizen-notifications?limit=${limit}`),
  updateWorkOrderStatus: (workOrderId, status) =>
    request(`/work-orders/${encodeURIComponent(workOrderId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  runSlaSweep: (limit = 20) =>
    request(`/sla/sweep?limit=${limit}`, { method: 'POST' }),
  verifyAuditChain: () => request('/audit-logs/verify'),
  listAdminUsers: () => request('/admin/users'),
  upsertAdminUser: (payload) =>
    request('/admin/users', { method: 'POST', body: JSON.stringify(payload) }),
  updateAdminUser: (username, payload) =>
    request(`/admin/users/${encodeURIComponent(username)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  testAdminEmail: (toEmail) =>
    request('/admin/test-email', {
      method: 'POST',
      body: JSON.stringify({ to_email: toEmail }),
    }),
};

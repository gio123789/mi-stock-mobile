const API_BASE = '/api/v1';

const STORAGE = {
  TOKEN: 'mistock.web.token',
  USER: 'mistock.web.user',
};

let unauthorizedHandler = null;
let sseSource = null;

export function onUnauthorized(cb) {
  unauthorizedHandler = cb;
}

export function getToken() {
  return localStorage.getItem(STORAGE.TOKEN);
}

export function getStoredUser() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE.USER) || 'null');
  } catch {
    return null;
  }
}

export function saveSession(token, user) {
  localStorage.setItem(STORAGE.TOKEN, token);
  localStorage.setItem(STORAGE.USER, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(STORAGE.TOKEN);
  localStorage.removeItem(STORAGE.USER);
  disconnectStream();
}

export async function request(method, path, { query, body, auth = true, headers = {} } = {}) {
  const qs = query
    ? '?' +
      new URLSearchParams(
        Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')
      ).toString()
    : '';

  const token = getToken();
  const res = await fetch(`${API_BASE}${path}${qs === '?' ? '' : qs}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(auth && token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { mensaje: text };
  }

  if (res.ok) return data;

  if (res.status === 401 && !path.includes('/auth/login') && unauthorizedHandler) {
    unauthorizedHandler();
  }

  const errMsg =
    (data && data.errores && Object.values(data.errores).flat()[0]) ||
    (data && (data.mensaje || data.message)) ||
    `Error HTTP ${res.status}`;
  const err = new Error(errMsg);
  err.status = res.status;
  err.data = data;
  throw err;
}

export const api = {
  get: (p, query, extra) => request('GET', p, { query, ...extra }),
  post: (p, body, extra) => request('POST', p, { body, ...extra }),
  patch: (p, body, extra) => request('PATCH', p, { body, ...extra }),
  del: (p, extra) => request('DELETE', p, extra),
};

export async function downloadFile(path, filename, query = {}) {
  const qs = new URLSearchParams(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')
  ).toString();
  const res = await fetch(`${API_BASE}${path}${qs ? '?' + qs : ''}`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  });
  if (!res.ok) throw new Error('No se pudo descargar el archivo de Excel');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function connectStream({ onStatus, onEvent } = {}) {
  disconnectStream();
  const token = getToken();
  if (!token || typeof EventSource === 'undefined') return;

  sseSource = new EventSource(`${API_BASE}/stream?token=${encodeURIComponent(token)}`);
  sseSource.addEventListener('connected', () => onStatus?.(true));
  sseSource.onerror = () => onStatus?.(false);

  [
    'movement',
    'transfer',
    'product',
    'sale',
    'purchase',
    'alert',
    'alert_resolved',
    'branch',
    'count',
    'config',
    'session',
    'reset',
  ].forEach((ev) => {
    sseSource.addEventListener(ev, (e) => {
      let payload = {};
      try {
        payload = JSON.parse(e.data);
      } catch {
        /* ignore */
      }
      onEvent?.(ev, payload);
    });
  });
}

export function disconnectStream() {
  if (sseSource) {
    sseSource.close();
    sseSource = null;
  }
}

export function fmtMoney(n) {
  return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n || 0));
}

export function fmtNum(n) {
  return Number(n || 0).toLocaleString('es-MX');
}

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
}

export function statusMeta(estado) {
  const map = {
    completada: { cls: 'badge-success', label: 'Completada' },
    recibida: { cls: 'badge-success', label: 'Recibida' },
    finalizado: { cls: 'badge-success', label: 'Finalizado' },
    activa: { cls: 'badge-success', label: 'Activa' },
    enviada: { cls: 'badge-info', label: 'En tránsito' },
    pendiente: { cls: 'badge-warning', label: 'Pendiente' },
    cancelada: { cls: 'badge-danger', label: 'Cancelada' },
    devuelta: { cls: 'badge-purple', label: 'Devuelta' },
  };
  return map[estado] || { cls: 'badge-muted', label: estado || '—' };
}

export function originMeta(origen) {
  if (origen === 'app-movil') return { cls: 'badge-info', label: 'App Móvil' };
  if (origen === 'smartwatch') return { cls: 'badge-info', label: 'Smartwatch' };
  return { cls: 'badge-muted', label: 'Web' };
}


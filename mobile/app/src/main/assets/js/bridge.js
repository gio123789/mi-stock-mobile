/* =========================================
   MI-STOCK — PUENTE CON ANDROID
   En el teléfono usa window.MiStockNative (NativeBridge.java): HTTP, token cifrado,
   escáner y reloj. Abierto en un navegador (vista previa) usa fetch y localStorage,
   y el reloj aparece como no disponible.
   ========================================= */
(function () {
  'use strict';

  const native = window.MiStockNative || null;
  const pending = new Map();
  let seq = 0;

  window.__nativeResolve = function (id, ok, payload) {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    let data = null;
    try { data = payload ? JSON.parse(payload) : null; } catch (e) { data = { message: String(payload) }; }
    if (ok) entry.resolve(data);
    else entry.reject(data || { message: 'Error nativo' });
  };

  function callNative(method, args) {
    return new Promise((resolve, reject) => {
      const id = 'c' + (++seq);
      pending.set(id, { resolve, reject });
      try {
        native.call(id, method, JSON.stringify(args || {}));
      } catch (e) {
        pending.delete(id);
        reject({ type: 'NATIVE_ERROR', message: e.message });
      }
    });
  }

  const parse = (raw, fallback) => {
    try { return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
  };

  // ------------------------------------------------------------------ Android
  const androidBridge = {
    isNative: true,
    watchAvailable: true,
    getConfig: () => parse(native.getConfig(), {}),
    getInsets: () => parse(native.getInsets(), { top: 0, bottom: 0 }),
    setApiBaseUrl: (url) => native.setApiBaseUrl(url || ''),
    getSession: () => parse(native.getSession(), { hasToken: false, user: null, branch: null }),
    saveSession: (token, user) => native.saveSession(token, JSON.stringify(user)),
    saveBranch: (branch) => native.saveBranch(branch ? JSON.stringify(branch) : ''),
    clearSession: () => native.clearSession(),
    request: (req) => callNative('request', req),
    scan: () => callNative('scan'),
    watchSync: () => callNative('watchSync'),
    watchNodes: () => callNative('watchNodes').then((r) => (r && r.nodes) || []),
    vibrate: (ms) => { try { native.vibrate(ms || 60); } catch (e) { /* sin vibrador */ } },
    exitApp: () => native.exitApp(),
    // Notificaciones de stock bajo (Galaxy Wearable las reenvía al reloj).
    requestNotificationPermission: () => native.requestNotificationPermission(),
    checkAlerts: () => native.checkAlerts(),
    cancelAlertNotification: (id) => native.cancelAlertNotification(String(id)),
    consumeLaunchAction: () => native.consumeLaunchAction(),
  };

  // ------------------------------------------------------------------ Navegador (vista previa)
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) { /* privado */ } },
  };
  const WEB_DEFAULT_API = 'https://mi-stock-mobile.onrender.com/api/v1';
  const webApiUrl = () => (store.get('dev.apiBaseUrl') || WEB_DEFAULT_API).replace(/\/+$/, '');

  const webBridge = {
    isNative: false,
    watchAvailable: false,
    getConfig: () => ({
      apiBaseUrl: webApiUrl(),
      defaultApiBaseUrl: WEB_DEFAULT_API,
      version: 'web',
      platform: 'web',
    }),
    getInsets: () => ({ top: 0, bottom: 0 }),
    setApiBaseUrl: (url) => {
      const value = (url || '').trim();
      if (value && !/^https?:\/\/[^/]+/i.test(value)) return false;
      store.set('dev.apiBaseUrl', value || null);
      return true;
    },
    getSession: () => ({
      hasToken: !!store.get('dev.token'),
      user: parse(store.get('dev.user'), null),
      branch: parse(store.get('dev.branch'), null),
    }),
    saveSession: (token, user) => { store.set('dev.token', token); store.set('dev.user', JSON.stringify(user)); },
    saveBranch: (branch) => store.set('dev.branch', branch ? JSON.stringify(branch) : null),
    clearSession: () => ['dev.token', 'dev.user', 'dev.branch'].forEach((k) => store.set(k, null)),
    request: async ({ method, path, query, body, headers, auth }) => {
      const qs = query && Object.keys(query).length ? '?' + new URLSearchParams(query).toString() : '';
      const token = store.get('dev.token');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 60000);
      try {
        const res = await fetch(webApiUrl() + path + qs, {
          method,
          body: body == null ? undefined : body,
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            ...(auth !== false && token ? { Authorization: 'Bearer ' + token } : {}),
            ...(headers || {}),
          },
        });
        return { status: res.status, body: await res.text() };
      } catch (e) {
        throw { type: 'NETWORK_ERROR', message: e.message };
      } finally {
        clearTimeout(timer);
      }
    },
    scan: async () => {
      const value = window.prompt('Vista previa: escribe el código de barras');
      return value ? { value: value.trim() } : { cancelled: true };
    },
    watchSync: () => Promise.reject({ type: 'WEAR_UNAVAILABLE', message: 'El reloj solo se conecta desde la app Android.' }),
    watchNodes: () => Promise.resolve([]),
    vibrate: () => {},
    exitApp: () => {},
    requestNotificationPermission: () => {},
    checkAlerts: () => {},
    cancelAlertNotification: () => {},
    consumeLaunchAction: () => '',
  };

  window.Bridge = native ? androidBridge : webBridge;
})();

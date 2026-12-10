/* =========================================
   MI-STOCK — LÓGICA DE LA APP
   Mismas pantallas y flujo que la app Expo anterior:
   aviso de privacidad (1a vez) → login → sucursal → inicio.
   Al elegir sucursal, la sesión se envía al reloj Wear OS.
   ========================================= */
(function () {
  'use strict';

  const Bridge = window.Bridge;
  const Api = window.Api;
  const inv = Api.inventoryService;
  const $ = (id) => document.getElementById(id);

  // ─── UTILIDADES ────────────────────────────────────────────────────────────

  const esc = (value) => String(value === undefined || value === null ? '' : value)
    .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) { /* sin almacenamiento */ } },
  };
  const STORAGE_KEYS = { consentAccepted: 'auth:consentAccepted', rememberedEmail: 'auth:rememberedEmail' };

  const has = (v) => v !== undefined && v !== null && v !== '';
  const fmtQty = (n) => (has(n) ? Number(n).toLocaleString('es-MX') : '—');

  const COLORS = {
    primary: '#1E88E5', success: '#00C853', warning: '#FFB300', danger: '#F44336', info: '#29B6F6', muted: '#546E7A',
  };
  const tint = (hex, alpha) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
  };

  // ─── ICONOS (fuente Ionicons, la misma de @expo/vector-icons) ──────────────

  const GLYPHS = {
    'cube-outline': 62105, 'shield-checkmark-outline': 62841, 'checkbox-outline': 61979, 'square-outline': 62867,
    'arrow-forward': 61747, 'arrow-back': 61735, 'mail-outline': 62516, 'lock-closed-outline': 62408,
    'eye-outline': 62186, 'eye-off-outline': 62184, 'business-outline': 61895, 'location-outline': 62405,
    'chevron-forward': 62011, 'log-out-outline': 62417, 'notifications-outline': 62591, 'watch-outline': 63020,
    'barcode-outline': 61814, 'arrow-down-circle-outline': 61743, 'arrow-up-circle-outline': 61767,
    'arrow-down-circle': 61742, 'arrow-up-circle': 61766, 'time-outline': 62942, 'warning-outline': 63017,
    'layers-outline': 62384, 'document-text-outline': 62132, 'checkmark-done-outline': 61989,
    'checkmark-circle-outline': 61983, 'checkmark-circle': 61982, 'close-circle': 62027, warning: 63016,
    'information-circle': 62360, 'search-outline': 62819, 'refresh-outline': 62744, 'server-outline': 62825, close: 62026,
  };
  const glyph = (name) => (GLYPHS[name] ? String.fromCodePoint(GLYPHS[name]) : '');
  const ion = (name, size = 22, color) =>
    `<i class="ion" style="font-size:${size}px${color ? `;color:${color}` : ''}">${glyph(name)}</i>`;
  const setIon = (el, name, size) => {
    el.textContent = glyph(name);
    if (size) el.style.fontSize = `${size}px`;
    el.dataset.ion = name;
  };
  const hydrateIcons = () => {
    document.querySelectorAll('[data-ion]').forEach((el) => setIon(el, el.dataset.ion, Number(el.dataset.size) || 22));
  };

  // ─── ESTADO ────────────────────────────────────────────────────────────────

  const state = {
    user: null,
    branch: null,
    alerts: [],
    watch: { synced: false, nodes: [], error: null, syncing: false },
    detail: null,
    movement: { type: 'entrada', product: null },
    pick: false,
    stack: [],
    consent: { privacy: false, terms: false },
  };
  let current = 'splashScreen';
  let loggingOut = false;

  // ─── TOAST, CARGANDO, DIÁLOGOS ─────────────────────────────────────────────

  const TOAST_ICONS = {
    success: ['checkmark-circle', COLORS.success],
    error: ['close-circle', COLORS.danger],
    warning: ['warning', COLORS.warning],
    info: ['information-circle', COLORS.info],
  };
  let toastTimer = null;
  function toast(message, type = 'info', ms = 3000) {
    const [name, color] = TOAST_ICONS[type] || TOAST_ICONS.info;
    setIon($('toastIcon'), name, 20);
    $('toastIcon').style.color = color;
    $('toast').style.borderLeftColor = color;
    $('toastText').textContent = message;
    $('toast').classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.remove('show'), ms);
  }

  function showLoader(text = 'Cargando...') {
    $('loaderText').textContent = text;
    $('loader').classList.add('show');
  }
  const hideLoader = () => $('loader').classList.remove('show');

  const openModal = (id) => $(id).classList.add('show');
  const closeModal = (id) => $(id).classList.remove('show');
  const openModals = () => Array.from(document.querySelectorAll('.modal.show'));

  let confirmResolver = null;
  function confirmDialog(title, text, okLabel = 'Aceptar') {
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = text;
    $('confirmOk').textContent = okLabel;
    openModal('confirmModal');
    return new Promise((resolve) => { confirmResolver = resolve; });
  }
  function settleConfirm(value) {
    closeModal('confirmModal');
    if (confirmResolver) confirmResolver(value);
    confirmResolver = null;
  }

  /** Igual que AppButton: con loading muestra solo el indicador. */
  function setBusy(button, busy) {
    if (busy) {
      button.dataset.label = button.innerHTML;
      button.innerHTML = '<span class="spinner small"></span>';
      button.disabled = true;
    } else {
      if (button.dataset.label) button.innerHTML = button.dataset.label;
      button.disabled = false;
    }
  }

  const loadingBlock = (text) => `<div class="center"><div class="spinner"></div>${text ? `<div class="loading-text">${esc(text)}</div>` : ''}</div>`;
  const errorBlock = (text, action) => `<div class="center">${ion('warning-outline', 52, COLORS.muted)}<div class="empty-text">${esc(text)}</div><button class="link-btn" data-action="${action}">Reintentar</button></div>`;

  // ─── NAVEGACIÓN (pila como React Navigation) ───────────────────────────────

  function show(id) {
    const from = $(current);
    const to = $(id);
    if (from && from !== to) from.classList.remove('active');
    to.classList.add('active');
    current = id;
  }

  function go(id, params = {}, { replace = false, reset = false } = {}) {
    if (reset) state.stack = [];
    else if (replace) state.stack.pop();
    state.stack.push({ id, params });
    show(id);
    const scroller = $(id).querySelector('.content');
    if (scroller) scroller.scrollTop = 0;
    enter(id, params, false);
  }

  function back() {
    if (state.stack.length <= 1) return false;
    state.stack.pop();
    const top = state.stack[state.stack.length - 1];
    show(top.id);
    enter(top.id, top.params, true);
    return true;
  }

  function enter(id, params, isBack) {
    switch (id) {
      case 'loginScreen': setupLogin(); break;
      case 'branchScreen': loadBranches(); break;
      case 'homeScreen': renderHome(); loadAlerts(); break;
      case 'searchScreen': setupSearch(params, isBack); break;
      case 'detailScreen': renderDetail(); break;
      case 'movementScreen': setupMovement(isBack); break;
      case 'alertsScreen': if (!isBack) loadAlertsScreen(); else renderAlerts(); break;
      case 'historyScreen': if (!isBack) loadHistory(params); break;
      default: break;
    }
  }

  /** Botón Atrás de Android (MainActivity llama a esto). true = la app lo manejó. */
  function handleBack() {
    const modals = openModals();
    if (modals.length) {
      const top = modals[modals.length - 1];
      if (top.id === 'confirmModal') settleConfirm(false); else closeModal(top.id);
      return true;
    }
    if ($('loader').classList.contains('show')) return true;
    return back();
  }

  // ─── SESIÓN ────────────────────────────────────────────────────────────────

  function clearLocalSession() {
    Bridge.clearSession(); // también borra la sesión del reloj
    state.user = null;
    state.branch = null;
    state.alerts = [];
    state.detail = null;
    state.watch = { synced: false, nodes: [], error: null, syncing: false };
  }

  function enterApp() {
    go('homeScreen', {}, { reset: true });
    syncWatch(false);
    Bridge.requestNotificationPermission();
    if (Bridge.consumeLaunchAction() === 'alerts') go('alertsScreen');
  }

  /** Se tocó una notificación de stock bajo. */
  function openAlerts() {
    if (!state.branch) return;
    openModals().forEach((m) => closeModal(m.id));
    if (current !== 'alertsScreen') go('alertsScreen');
    else loadAlertsScreen();
  }

  Api.onUnauthorized(() => {
    // Token vencido en cualquier petición -> salir (el reloj también pierde la sesión).
    if (loggingOut || !state.user) return;
    clearLocalSession();
    openModals().forEach((m) => closeModal(m.id));
    hideLoader();
    go('loginScreen', {}, { reset: true });
    toast('Tu sesión expiró. Inicia sesión de nuevo.', 'error', 4000);
  });

  async function logout() {
    const ok = await confirmDialog('Cerrar sesión', 'Se cerrará la sesión en este teléfono y en el reloj.', 'Salir');
    if (!ok) return;
    loggingOut = true;
    showLoader('Cerrando sesión...');
    try {
      await Api.authService.logout().catch(() => {});
    } finally {
      clearLocalSession();
      hideLoader();
      loggingOut = false;
      go('loginScreen', {}, { reset: true });
    }
  }

  function changeBranch() {
    Bridge.saveBranch(null);
    state.branch = null;
    state.alerts = [];
    go('branchScreen', {}, { reset: true });
  }

  /** POST /auth/login y guarda la sesión cifrada (igual que AuthContext.login). */
  async function doLogin(email, password) {
    const data = await Api.authService.login(email.trim(), password);
    const token = data && (data.token || data.access_token);
    if (!token) throw { message: 'El servidor no devolvió un token de acceso.' };
    const user = Api.normalizeUser((data && (data.usuario || data.user)) || { correo: email });
    Bridge.saveSession(token, user);
    store.set(STORAGE_KEYS.rememberedEmail, email.trim());
    state.user = user;
    state.branch = null;
    return user;
  }

  function selectBranch(branch) {
    Bridge.saveBranch(branch);
    state.branch = branch;
    enterApp();
  }


  // ─── AVISO DE PRIVACIDAD ───────────────────────────────────────────────────

  function renderConsent() {
    [['acceptPrivacy', state.consent.privacy], ['acceptTerms', state.consent.terms]].forEach(([id, checked]) => {
      const row = $(id);
      row.classList.toggle('checked', checked);
      setIon(row.querySelector('.ion'), checked ? 'checkbox-outline' : 'square-outline', 22);
    });
    $('consentContinue').classList.toggle('disabled', !(state.consent.privacy && state.consent.terms));
  }

  function acceptConsent() {
    if (!(state.consent.privacy && state.consent.terms)) {
      $('consentError').textContent = 'Debes aceptar el aviso de privacidad y los términos para continuar.';
      return;
    }
    $('consentError').textContent = '';
    store.set(STORAGE_KEYS.consentAccepted, 'true');
    go('loginScreen', {}, { reset: true });
  }

  // ─── LOGIN ─────────────────────────────────────────────────────────────────

  function setupLogin() {
    const remembered = store.get(STORAGE_KEYS.rememberedEmail);
    if (remembered && !$('loginEmail').value) $('loginEmail').value = remembered;
    $('serverUrl').textContent = Bridge.getConfig().apiBaseUrl || '—';
  }

  function setFieldError(boxId, errorId, message) {
    $(errorId).textContent = message || '';
    $(boxId).classList.toggle('error', !!message);
  }

  async function handleLogin(event) {
    event.preventDefault();
    const email = $('loginEmail').value.trim();
    const password = $('loginPassword').value;
    setFieldError('loginEmailBox', 'loginEmailError', email ? '' : 'El correo es requerido');
    setFieldError('loginPasswordBox', 'loginPasswordError', password.trim() ? '' : 'La contraseña es requerida');
    if (!email || !password.trim()) return;

    const btn = $('loginBtn');
    setBusy(btn, true);
    try {
      // POST /auth/login { correo, password } (doc. sección 8.1)
      await doLogin(email, password);
      $('loginPassword').value = '';
      go('branchScreen', {}, { reset: true });
    } catch (err) {
      showToastError(err, 'No se pudo iniciar sesión', 4000);
    } finally {
      setBusy(btn, false);
    }
  }

  function showToastError(err, fallback, ms) {
    toast((err && err.message) || fallback, 'error', ms);
  }

  function openServerModal() {
    $('serverInput').value = Bridge.getConfig().apiBaseUrl || '';
    $('serverError').textContent = '';
    openModal('serverModal');
  }

  function saveServer(value) {
    if (!Bridge.setApiBaseUrl(value)) {
      $('serverError').textContent = 'Escribe una URL válida que empiece con http:// o https://';
      return;
    }
    closeModal('serverModal');
    $('serverUrl').textContent = Bridge.getConfig().apiBaseUrl;
    toast('Servidor actualizado', 'success');
  }

  // ─── SUCURSAL ──────────────────────────────────────────────────────────────

  async function loadBranches() {
    const list = $('branchList');
    list.innerHTML = loadingBlock('Cargando sucursales...');
    try {
      // GET /sucursales (doc. sección 8.3)
      const branches = await Api.branchService.getBranches();
      list._items = branches;
      if (!branches.length) {
        list.innerHTML = `<div class="center">${ion('business-outline', 52, COLORS.muted)}<div class="empty-text">No tienes sucursales asignadas</div><div class="empty-sub">Contacta al administrador</div></div>`;
        return;
      }
      list.innerHTML = branches.map((b) => `
        <button class="branch-card" data-id="${esc(b.id)}">
          <span class="branch-icon">${ion('business-outline', 26)}</span>
          <span class="branch-info">
            <div class="branch-name">${esc(b.name)}</div>
            ${b.address ? `<div class="branch-address">${ion('location-outline', 12, COLORS.muted)} ${esc(b.address)}</div>` : ''}
            ${has(b.products_count) ? `<div class="branch-meta">${esc(b.products_count)} productos</div>` : ''}
          </span>
          <span class="arrow-wrap">${ion('chevron-forward', 20)}</span>
        </button>`).join('');
    } catch (err) {
      if (err && err.type === 'UNAUTHORIZED') return;
      list.innerHTML = errorBlock((err && err.message) || 'No se pudieron cargar las sucursales', 'branches');
    }
  }

  // ─── SMARTWATCH ────────────────────────────────────────────────────────────

  async function syncWatch(manual) {
    if (!state.branch) return;
    if (!Bridge.watchAvailable) {
      state.watch = { synced: false, nodes: [], error: 'Requiere la app Android instalada.', syncing: false };
      renderWatch();
      return;
    }
    state.watch = { ...state.watch, syncing: true };
    renderWatch();
    try {
      const res = await Bridge.watchSync();
      state.watch = { synced: true, nodes: (res && res.nodes) || [], error: null, syncing: false };
      if (manual) toast('Sesión enviada al reloj', 'success');
    } catch (err) {
      state.watch = { synced: false, nodes: [], error: (err && err.message) || 'No se pudo sincronizar', syncing: false };
      if (manual) toast(state.watch.error, 'error', 4000);
    } finally {
      renderWatch();
    }
  }

  function renderWatch() {
    const w = state.watch;
    const connected = w.nodes.length > 0;
    const label = w.error
      ? w.error
      : connected
        ? `${w.nodes.map((n) => n.displayName).join(', ')} · sesión enviada`
        : w.synced
          ? 'Sesión lista; el reloj la recibirá al conectarse'
          : 'Sin sincronizar';
    $('watchLabel').textContent = `Reloj: ${label}`;
    $('watchIcon').style.color = connected ? COLORS.success : w.error ? COLORS.warning : COLORS.muted;
    $('watchSyncBtn').disabled = !!w.syncing;
    $('watchSyncBtn').textContent = w.syncing ? '...' : 'Sincronizar';
  }

  // ─── INICIO ────────────────────────────────────────────────────────────────

  function renderHome() {
    const hour = new Date().getHours();
    $('greeting').textContent = `${hour < 12 ? 'Buenos días' : hour < 18 ? 'Buenas tardes' : 'Buenas noches'},`;
    $('userName').textContent = (state.user && state.user.name) || 'Operario';
    $('branchName').textContent = (state.branch && state.branch.name) || 'Sin sucursal';
    renderWatch();
    renderHomeAlerts();
  }

  const alertDetail = (a) => (has(a.current_stock)
    ? `Stock: ${fmtQty(a.current_stock)} / Mínimo: ${fmtQty(a.min_stock)}`
    : (a.message || ''));

  function renderHomeAlerts() {
    const n = state.alerts.length;
    $('alertBadge').textContent = n > 9 ? '9+' : String(n);
    $('alertBadge').classList.toggle('hidden', n === 0);
    if (!n) { $('homeAlerts').innerHTML = ''; return; }
    $('homeAlerts').innerHTML = `
      <div class="section-header">
        <div class="section-title">Stock bajo</div>
        <button class="see-all" data-action="see-alerts">Ver todo</button>
      </div>
      ${state.alerts.slice(0, 3).map((a) => `
        <button class="home-alert" data-product="${esc(a.product_id || '')}">
          ${ion('warning-outline', 20)}
          <span class="home-alert-info">
            <div class="alert-product-sm">${esc(a.product_name || a.title || 'Alerta')}</div>
            <div class="alert-detail">${esc(alertDetail(a))}</div>
          </span>
        </button>`).join('')}`;
  }

  async function loadAlerts() {
    if (!state.branch) return;
    Bridge.checkAlerts(); // notificación de Android (y en el reloj) por cada alerta nueva
    try {
      state.alerts = await inv.getAlerts(state.branch.id);
    } catch (err) {
      // silencioso, como en la app Expo
    }
    if (current === 'homeScreen') renderHomeAlerts();
  }

  // ─── BUSCAR PRODUCTO / ESCANEAR ────────────────────────────────────────────

  let searchSeq = 0;
  let searchTimer = null;

  function setupSearch(params, isBack) {
    state.pick = !!params.pick;
    $('searchTitle').textContent = state.pick ? 'Seleccionar producto' : 'Buscar producto';
    if (isBack) return;
    $('searchInput').value = '';
    runSearch();
  }

  function stockColorOf(p) {
    if (!p || !has(p.stock)) return COLORS.muted;
    const min = has(p.min_stock) ? Number(p.min_stock) : 0;
    if (p.stock <= min) return COLORS.danger;
    if (p.stock <= min * 1.5) return COLORS.warning;
    return COLORS.success;
  }

  function runSearch() {
    const q = $('searchInput').value.trim();
    const list = $('searchList');
    clearTimeout(searchTimer);
    const mySeq = ++searchSeq;
    list.innerHTML = loadingBlock(q ? 'Buscando...' : 'Cargando productos...');
    searchTimer = setTimeout(async () => {
      try {
        const results = await inv.getProducts(state.branch && state.branch.id, q ? { search: q } : {});
        if (mySeq !== searchSeq) return;
        list._items = results;
        if (!results.length) {
          list.innerHTML = `<div class="center">${ion('search-outline', 52, COLORS.muted)}<div class="empty-text">${q ? 'Sin resultados' : 'No hay productos'}</div>${q ? `<div class="empty-sub">${esc(q)}</div>` : ''}</div>`;
          return;
        }
        list.innerHTML = results.map((p) => `
          <button class="product-row" data-id="${esc(p.id)}">
            <span class="product-icon">${ion('cube-outline', 22)}</span>
            <span class="product-info">
              <div class="product-name">${esc(p.name || 'Producto')}</div>
              <div class="product-sku">${esc([p.sku, p.barcode].filter(Boolean).join(' · '))}</div>
            </span>
            <span class="qty-col">
              <span class="qty-num" style="color:${stockColorOf(p)}">${fmtQty(p.stock)}</span>
              <span class="qty-label">uds</span>
            </span>
          </button>`).join('');
      } catch (err) {
        if (mySeq !== searchSeq || (err && err.type === 'UNAUTHORIZED')) return;
        list.innerHTML = errorBlock((err && err.message) || 'Error al buscar productos', 'search');
      }
    }, q ? 350 : 0);
  }

  function onProductChosen(product) {
    if (state.pick) {
      state.movement.product = product;
      back();
    } else {
      openDetail(product);
    }
  }

  /** target: 'detail' abre el detalle; 'movement' elige el producto del movimiento. */
  async function scanFlow(target = 'detail') {
    let res;
    try {
      res = await Bridge.scan();
    } catch (err) {
      showToastError(err, 'No se pudo abrir el escáner', 4000);
      return;
    }
    if (!res || res.cancelled || !res.value) return;
    Bridge.vibrate(100);
    showLoader('Buscando producto...');
    try {
      const product = await inv.getProductByBarcode(res.value, state.branch && state.branch.id);
      hideLoader();
      if (target === 'movement') {
        state.movement.product = product;
        renderMovementProduct();
      } else if (current === 'searchScreen' && state.pick) {
        onProductChosen(product);
      } else {
        openDetail(product);
      }
    } catch (err) {
      hideLoader();
      if (err && err.type === 'UNAUTHORIZED') return;
      toast(err && err.type === 'NOT_FOUND' ? `Producto no encontrado: ${res.value}` : 'Error al buscar producto', 'error');
    }
  }

  // ─── DETALLE ───────────────────────────────────────────────────────────────

  function openDetail(product) {
    state.detail = product;
    go('detailScreen', { productId: product.id });
  }

  async function openDetailById(id) {
    if (!id) return;
    showLoader('Cargando producto...');
    try {
      const product = await inv.getProductById(id, state.branch && state.branch.id);
      hideLoader();
      openDetail(product);
    } catch (err) {
      hideLoader();
      if (err && err.type !== 'UNAUTHORIZED') toast('Error al cargar producto', 'error');
    }
  }

  async function refreshDetail() {
    const p = state.detail;
    if (!p || !p.id) return;
    showLoader('Actualizando...');
    try {
      state.detail = await inv.getProductById(p.id, state.branch && state.branch.id);
      renderDetail();
    } catch (err) {
      if (err && err.type !== 'UNAUTHORIZED') toast('Error al cargar producto', 'error');
    } finally {
      hideLoader();
    }
  }

  function locationText(p) {
    if (p.location_text) return p.location_text;
    if (p.location) return `Pasillo ${p.location.aisle || '-'} · Anaquel ${p.location.shelf || '-'}`;
    return null;
  }

  function renderDetail() {
    const p = state.detail;
    if (!p) return;
    const color = stockColorOf(p);
    $('detailName').textContent = p.name || 'Producto';
    $('detailSku').textContent = p.sku ? `SKU: ${p.sku}` : '';
    $('detailSku').classList.toggle('hidden', !p.sku);
    $('detailBarcode').classList.toggle('hidden', !p.barcode);
    $('detailBarcode').querySelector('span').textContent = p.barcode || '';
    $('stockBadge').style.background = tint(color, 0.13);
    $('stockBadge').style.borderColor = tint(color, 0.27);
    $('stockNum').textContent = has(p.stock) ? fmtQty(p.stock) : '0';
    $('stockNum').style.color = color;
    $('stockLabel').style.color = color;

    const rows = [
      ['Categoría', p.category],
      ['Stock mínimo', has(p.min_stock) ? fmtQty(p.min_stock) : null],
      ['Ubicación', locationText(p), true],
      ['Unidad', p.unit],
    ];
    if (p.description) rows.push(['Descripción', p.description]);
    $('detailRows').innerHTML = rows.map(([label, value, highlight]) => `
      <div class="row"><span class="row-label">${label}</span><span class="row-value${highlight && value ? ' highlight' : ''}">${esc(has(value) ? value : '—')}</span></div>`).join('');
  }

  // ─── REGISTRAR MOVIMIENTO ──────────────────────────────────────────────────

  function openMovement(type, product) {
    state.movement = { type, product: product || null };
    go('movementScreen');
  }

  function setupMovement(isBack) {
    if (!isBack) {
      const p = state.movement.product;
      $('mQty').value = '';
      $('mNotes').value = '';
      $('mAisle').value = (p && p.location && p.location.aisle) || '';
      $('mShelf').value = (p && p.location && p.location.shelf) || '';
      setFieldError('mQtyBox', 'mQtyError', '');
    }
    renderMovementType();
    renderMovementProduct();
  }

  function renderMovementType() {
    const type = state.movement.type;
    const label = type === 'salida' ? 'Registrar Salida' : 'Registrar Entrada';
    $('movementTitle').textContent = label;
    document.querySelectorAll('.type-btn').forEach((b) => b.classList.toggle('active', b.dataset.type === type));
    $('movementSubmit').innerHTML = `${ion(type === 'salida' ? 'arrow-up-circle' : 'arrow-down-circle', 20)}${label}`;
  }

  function renderMovementProduct() {
    const p = state.movement.product;
    if (!p) {
      $('movementProduct').innerHTML = `
        <div class="pick-card">
          ${ion('cube-outline', 30)}
          <div>Primero escanea o selecciona un producto</div>
          <div class="pick-actions">
            <button type="button" class="btn outline sm" data-action="pick-scan">${ion('barcode-outline', 18)}Escanear</button>
            <button type="button" class="btn outline sm" data-action="pick-search">${ion('search-outline', 18)}Buscar</button>
          </div>
        </div>`;
      return;
    }
    $('movementProduct').innerHTML = `
      <div class="mov-product">
        ${ion('cube-outline', 24)}
        <div class="product-info">
          <div class="product-name">${esc(p.name || 'Producto')}</div>
          ${p.sku ? `<div class="product-sku">${esc(p.sku)}</div>` : ''}
          <div class="current-stock">Stock actual: <b>${fmtQty(p.stock)}</b></div>
        </div>
        <div class="mov-product-actions">
          <button type="button" class="mini-btn" data-action="pick-scan">${ion('barcode-outline', 16)}Escanear</button>
          <button type="button" class="mini-btn" data-action="pick-search">${ion('search-outline', 16)}Cambiar</button>
        </div>
      </div>`;
  }

  async function submitMovement(event) {
    event.preventDefault();
    const { type, product } = state.movement;
    const raw = $('mQty').value.trim();
    const quantity = Number(raw);
    let error = '';
    if (!raw || Number.isNaN(quantity) || quantity <= 0) error = 'Ingresa una cantidad válida mayor a 0';
    else if (type === 'salida' && product && has(product.stock) && quantity > product.stock) {
      error = `Existencia insuficiente: hay ${fmtQty(product.stock)}`;
    }
    setFieldError('mQtyBox', 'mQtyError', error);
    if (error) return;
    if (!product || !product.id) {
      toast('Primero escanea o selecciona un producto', 'error');
      return;
    }

    const aisle = $('mAisle').value.trim();
    const shelf = $('mShelf').value.trim();
    const notes = $('mNotes').value.trim();
    const btn = $('movementSubmit');
    setBusy(btn, true);
    showLoader('Registrando movimiento...');
    try {
      const movement = await inv.registerMovement({
        product_id: product.id,
        branch_id: state.branch && state.branch.id,
        type,
        quantity,
        notes: notes || null,
        location: aisle || shelf ? { aisle, shelf } : null,
      });
      Bridge.vibrate(120);
      toast(`${type === 'entrada' ? 'Entrada' : 'Salida'} registrada correctamente`, 'success');
      const newStock = movement && has(movement.stock_after)
        ? Number(movement.stock_after)
        : (has(product.stock) ? product.stock + (type === 'entrada' ? quantity : -quantity) : null);
      if (newStock !== null && state.detail && String(state.detail.id) === String(product.id)) {
        state.detail = { ...state.detail, stock: newStock };
      }
      loadAlerts();
      back();
    } catch (err) {
      if (err && err.type !== 'UNAUTHORIZED') showToastError(err, 'Error al registrar movimiento', 4000);
    } finally {
      hideLoader();
      setBusy(btn, false);
      renderMovementType();
    }
  }

  // ─── ALERTAS ───────────────────────────────────────────────────────────────

  let alertsStatus = 'idle';
  async function loadAlertsScreen() {
    alertsStatus = 'loading';
    renderAlerts();
    try {
      state.alerts = await inv.getAlerts(state.branch && state.branch.id);
      alertsStatus = 'ready';
    } catch (err) {
      alertsStatus = 'error';
      if (err && err.type !== 'UNAUTHORIZED') toast('Error al cargar alertas', 'error');
    }
    renderAlerts();
  }

  function renderAlerts() {
    const list = $('alertsList');
    if (alertsStatus === 'loading') { list.innerHTML = loadingBlock(); return; }
    if (alertsStatus === 'error') { list.innerHTML = errorBlock('Error al cargar alertas', 'alerts'); return; }
    if (!state.alerts.length) {
      list.innerHTML = `<div class="center">${ion('checkmark-circle-outline', 64, COLORS.success)}<div class="empty-title">¡Todo en orden!</div><div class="empty-sub">No hay alertas de stock bajo</div></div>`;
      return;
    }
    list.innerHTML = state.alerts.map((a) => {
      const hasStock = has(a.current_stock);
      const isLow = !hasStock || a.current_stock <= a.min_stock;
      const color = isLow ? COLORS.danger : COLORS.warning;
      return `
      <div class="item-card">
        <span class="circle-icon" style="background:${tint(color, 0.13)}">${ion('warning-outline', 22, color)}</span>
        <button class="item-content" data-product="${esc(a.product_id || '')}">
          <div class="alert-product">${esc(a.product_name || a.title || 'Alerta')}</div>
          ${hasStock
            ? `<div class="alert-stock">Stock: <b style="color:${color}">${fmtQty(a.current_stock)}</b> / Mínimo: ${fmtQty(a.min_stock)}</div>`
            : `<div class="alert-stock">${esc(a.message || '')}</div>`}
          ${a.created_at ? `<div class="alert-location">${esc(a.created_at)}</div>` : ''}
        </button>
        <button class="mark-btn" data-read="${esc(a.id)}" aria-label="Marcar como leída">${ion('checkmark-done-outline', 20)}</button>
      </div>`;
    }).join('');
  }

  async function markAlertRead(id) {
    try {
      await inv.markAlertRead(id);
      Bridge.cancelAlertNotification(id);
      state.alerts = state.alerts.filter((a) => String(a.id) !== String(id));
      renderAlerts();
      toast('Alerta marcada como leída', 'success');
    } catch (err) {
      if (err && err.type !== 'UNAUTHORIZED') toast('Error al marcar alerta', 'error');
    }
  }

  // ─── HISTORIAL ─────────────────────────────────────────────────────────────

  let historyParams = {};
  async function loadHistory(params = historyParams) {
    historyParams = params || {};
    const { productId } = historyParams;
    $('historyTitle').textContent = 'Historial de Movimientos';
    const list = $('historyList');
    list.innerHTML = loadingBlock();
    try {
      const movements = await inv.getMovementHistory(state.branch && state.branch.id, productId ? { productId } : {});
      if (!movements.length) {
        list.innerHTML = `<div class="center">${ion('time-outline', 56, COLORS.muted)}<div class="empty-sub" style="font-size:15px;margin-top:8px">Sin movimientos registrados</div></div>`;
        return;
      }
      list.innerHTML = movements.map((m) => {
        const entrada = m.type === 'entrada';
        const color = entrada ? COLORS.success : COLORS.danger;
        return `
        <div class="item-card">
          <span class="circle-icon" style="background:${tint(color, 0.13)}">${ion(entrada ? 'arrow-down-circle-outline' : 'arrow-up-circle-outline', 22, color)}</span>
          <div class="item-content">
            <div class="mov-product-name">${esc(m.product_name)}</div>
            <div class="mov-meta">${esc([m.user_name, m.created_at].filter(Boolean).join(' · '))}</div>
            ${m.notes ? `<div class="mov-notes">${esc(m.notes)}</div>` : ''}
          </div>
          <div class="qty-col">
            <span class="qty-num" style="color:${color}">${entrada ? '+' : '-'}${fmtQty(m.quantity)}</span>
            <span class="qty-label">uds</span>
          </div>
        </div>`;
      }).join('');
    } catch (err) {
      if (err && err.type === 'UNAUTHORIZED') return;
      toast('Error al cargar historial', 'error');
      list.innerHTML = errorBlock('Error al cargar historial', 'history');
    }
  }

  // ─── EVENTOS ───────────────────────────────────────────────────────────────

  function bindEvents() {
    // Aviso de privacidad
    $('acceptPrivacy').addEventListener('click', () => { state.consent.privacy = !state.consent.privacy; $('consentError').textContent = ''; renderConsent(); });
    $('acceptTerms').addEventListener('click', () => { state.consent.terms = !state.consent.terms; $('consentError').textContent = ''; renderConsent(); });
    $('consentContinue').addEventListener('click', acceptConsent);

    // Login
    $('loginForm').addEventListener('submit', handleLogin);
    $('loginEmail').addEventListener('input', () => setFieldError('loginEmailBox', 'loginEmailError', ''));
    $('loginPassword').addEventListener('input', () => setFieldError('loginPasswordBox', 'loginPasswordError', ''));
    $('togglePassword').addEventListener('click', () => {
      const input = $('loginPassword');
      const visible = input.type === 'text';
      input.type = visible ? 'password' : 'text';
      setIon($('togglePassword').querySelector('.ion'), visible ? 'eye-outline' : 'eye-off-outline', 22);
    });
    $('serverLink').addEventListener('click', openServerModal);
    $('serverForm').addEventListener('submit', (e) => { e.preventDefault(); saveServer($('serverInput').value); });
    $('serverReset').addEventListener('click', () => saveServer(''));

    // Sucursal
    $('branchList').addEventListener('click', (e) => {
      if (e.target.closest('[data-action="branches"]')) { loadBranches(); return; }
      const card = e.target.closest('[data-id]');
      const branch = card && ($('branchList')._items || []).find((b) => String(b.id) === card.dataset.id);
      if (branch) selectBranch(branch);
    });
    $('branchLogout').addEventListener('click', logout);

    // Inicio
    $('logoutBtn').addEventListener('click', logout);
    $('alertsBtn').addEventListener('click', () => go('alertsScreen'));
    $('changeBranchBtn').addEventListener('click', changeBranch);
    $('watchSyncBtn').addEventListener('click', () => syncWatch(true));
    $('actScan').addEventListener('click', () => scanFlow('detail'));
    $('actEntry').addEventListener('click', () => openMovement('entrada'));
    $('actExit').addEventListener('click', () => openMovement('salida'));
    $('actHistory').addEventListener('click', () => go('historyScreen'));
    $('actSearch').addEventListener('click', () => go('searchScreen'));
    $('homeAlerts').addEventListener('click', (e) => {
      if (e.target.closest('[data-action="see-alerts"]')) { go('alertsScreen'); return; }
      const item = e.target.closest('[data-product]');
      if (item && item.dataset.product) openDetailById(item.dataset.product);
    });

    // Buscar
    $('searchInput').addEventListener('input', runSearch);
    $('searchScan').addEventListener('click', () => scanFlow('detail'));
    $('searchList').addEventListener('click', (e) => {
      if (e.target.closest('[data-action="search"]')) { runSearch(); return; }
      const card = e.target.closest('[data-id]');
      const product = card && ($('searchList')._items || []).find((p) => String(p.id) === card.dataset.id);
      if (product) onProductChosen(product);
    });

    // Detalle
    $('detailRefresh').addEventListener('click', refreshDetail);
    $('detailEntry').addEventListener('click', () => openMovement('entrada', state.detail));
    $('detailExit').addEventListener('click', () => openMovement('salida', state.detail));
    $('detailHistory').addEventListener('click', () => state.detail && go('historyScreen', { productId: state.detail.id }));

    // Movimiento
    document.querySelectorAll('.type-btn').forEach((b) => b.addEventListener('click', () => {
      state.movement.type = b.dataset.type;
      setFieldError('mQtyBox', 'mQtyError', '');
      renderMovementType();
    }));
    $('movementProduct').addEventListener('click', (e) => {
      if (e.target.closest('[data-action="pick-scan"]')) scanFlow('movement');
      if (e.target.closest('[data-action="pick-search"]')) go('searchScreen', { pick: true });
    });
    $('mQty').addEventListener('input', () => setFieldError('mQtyBox', 'mQtyError', ''));
    $('movementForm').addEventListener('submit', submitMovement);

    // Alertas
    $('alertsRefresh').addEventListener('click', loadAlertsScreen);
    $('alertsList').addEventListener('click', (e) => {
      if (e.target.closest('[data-action="alerts"]')) { loadAlertsScreen(); return; }
      const read = e.target.closest('[data-read]');
      if (read) { markAlertRead(read.dataset.read); return; }
      const item = e.target.closest('[data-product]');
      if (item && item.dataset.product) openDetailById(item.dataset.product);
    });

    // Historial
    $('historyRefresh').addEventListener('click', () => loadHistory());
    $('historyList').addEventListener('click', (e) => {
      if (e.target.closest('[data-action="history"]')) loadHistory();
    });

    // Atrás
    document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', () => back()));

    // Diálogos
    $('confirmCancel').addEventListener('click', () => settleConfirm(false));
    $('confirmOk').addEventListener('click', () => settleConfirm(true));
    document.querySelectorAll('.modal').forEach((overlay) => overlay.addEventListener('click', (e) => {
      if (e.target !== overlay) return;
      if (overlay.id === 'confirmModal') settleConfirm(false); else closeModal(overlay.id);
    }));

    // Al volver a la app, refrescar alertas.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && current === 'homeScreen') loadAlerts();
    });
    // Con la app abierta en Inicio, revisar cada 30 s (p. ej. una salida hecha desde el reloj).
    setInterval(() => {
      if (document.visibilityState === 'visible' && current === 'homeScreen' && state.branch) loadAlerts();
    }, 30000);
  }

  // ─── ARRANQUE ──────────────────────────────────────────────────────────────

  window.__setInsets = (insets) => {
    const root = document.documentElement.style;
    root.setProperty('--safe-top', `${(insets && insets.top) || 0}px`);
    root.setProperty('--safe-bottom', `${(insets && insets.bottom) || 0}px`);
  };

  async function start() {
    hydrateIcons();
    bindEvents();
    window.__setInsets(Bridge.getInsets());

    // Despierta el servidor (Render gratis se duerme) mientras el usuario lee o escribe sus datos.
    Bridge.request({ method: 'GET', path: '/health', query: {}, body: null, headers: {}, auth: false }).catch(() => {});

    const session = Bridge.getSession();
    await sleep(1000); // pantalla de bienvenida

    if (session.hasToken && session.user) {
      state.user = session.user;
      state.branch = session.branch || null;
      if (state.branch) enterApp();
      else go('branchScreen', {}, { reset: true });
    } else if (store.get(STORAGE_KEYS.consentAccepted) !== 'true') {
      go('consentScreen', {}, { reset: true });
    } else {
      go('loginScreen', {}, { reset: true });
    }
  }

  window.MiStockApp = { handleBack, openAlerts };
  document.addEventListener('DOMContentLoaded', start);
})();

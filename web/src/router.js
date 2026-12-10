'use strict';

const os = require('os');
const { getDb, saveDb, resetDb, getMongoStatus, importBackupPayload, EMPRESA_ID } = require('./db');
const { hashPassword, verifyPassword, generateToken, oid } = require('./auth');
const sse = require('./sse');
const { buildXlsx, xlsxHeaders } = require('./excel');

const idempotencyStore = new Map();
const recoveryCodes = new Map();

const now = () => new Date().toISOString();

function getLocalIps() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return req.socket?.remoteAddress?.replace(/^::ffff:/, '') || '127.0.0.1';
}

function send(res, status, body, extraHeaders = {}) {
  const isBuffer = Buffer.isBuffer(body);
  const isString = typeof body === 'string';
  const payload = body === undefined ? '' : (isBuffer || isString ? body : JSON.stringify(body));
  res.writeHead(status, {
    'Content-Type': extraHeaders['Content-Type'] || 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Idempotency-Key, Accept',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    ...extraHeaders,
  });
  res.end(payload);
}

function errorValidation(res, errores, mensaje = 'Error de validación') {
  return send(res, 422, { mensaje, errores });
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 5 * 1024 * 1024) return;
      raw += chunk;
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve(null);
      }
    });
  });
}

function ensureInventoryRow(db, productoId, sucursalId, ubicacion = 'Recepción general') {
  let row = db.inventario.find((i) => i.producto_id === productoId && i.sucursal_id === sucursalId);
  if (!row) {
    row = {
      _id: oid(),
      empresa_id: EMPRESA_ID,
      sucursal_id: sucursalId,
      producto_id: productoId,
      existencia: 0,
      cantidad_reservada: 0,
      ubicacion,
      fecha_actualizacion: now(),
    };
    db.inventario.push(row);
  }
  return row;
}

function mensajeStock(p, existencia, sucursal) {
  const unit = (p.unidad_medida || 'pieza').toLowerCase();
  const sucText = sucursal ? ` en ${sucursal.nombre}` : '';
  return `${p.nombre} tiene ${existencia} ${unit}(s)${sucText}; mínimo ${p.stock_minimo}.`;
}

function syncLowStockAlert(db, inv) {
  const p = db.productos.find((x) => x._id === inv.producto_id);
  if (!p) return;
  const s = db.sucursales.find((x) => x._id === inv.sucursal_id);
  const pendiente = db.notificaciones.find(
    (n) => !n.leida && n.tipo === 'inventario' && n.referencia_id === p._id && n.sucursal_id === inv.sucursal_id
  );

  if (inv.existencia <= p.stock_minimo) {
    if (pendiente) {
      pendiente.existencia = inv.existencia;
      pendiente.stock_minimo = p.stock_minimo;
      pendiente.mensaje = mensajeStock(p, inv.existencia, s);
      pendiente.fecha_creacion = now();
    } else if (db.configuracion?.alertas_stock_bajo !== false) {
      db.notificaciones.unshift({
        _id: oid(),
        empresa_id: EMPRESA_ID,
        usuario_id: null,
        tipo: 'inventario',
        titulo: 'Stock bajo',
        mensaje: mensajeStock(p, inv.existencia, s),
        referencia_id: p._id,
        producto_nombre: p.nombre,
        existencia: inv.existencia,
        stock_minimo: p.stock_minimo,
        sucursal_id: inv.sucursal_id,
        sucursal_nombre: s ? s.nombre : null,
        ruta: '/inventario/productos',
        leida: false,
        fecha_creacion: now(),
      });
      sse.broadcast('alert', { producto_id: p._id, sucursal_id: inv.sucursal_id, existencia: inv.existencia });
    }
  } else if (pendiente) {
    pendiente.leida = true;
    sse.broadcast('alert_resolved', { producto_id: p._id, sucursal_id: inv.sucursal_id });
  }
}

function logAudit(db, req, usuario, { modulo, accion, descripcion, registro_id = null, datos_anteriores = null, datos_nuevos = null }) {
  db.auditoria.unshift({
    _id: oid(),
    empresa_id: usuario?.empresa_id || EMPRESA_ID,
    usuario_id: usuario?._id || null,
    usuario_nombre: usuario ? `${usuario.nombre} ${usuario.apellidos || ''}`.trim() : 'Sistema',
    modulo,
    accion,
    descripcion,
    registro_id,
    datos_anteriores,
    datos_nuevos,
    direccion_ip: getClientIp(req),
    fecha: now(),
  });
  if (db.auditoria.length > 500) db.auditoria.length = 500;
}

function enrichProduct(db, p, sucursalId = null) {
  const cat = db.categorias.find((c) => c._id === p.categoria_id);
  const prov = db.proveedores.find((pr) => pr._id === p.proveedor_id);
  const invRows = db.inventario.filter((i) => i.producto_id === p._id);
  const invBranch = sucursalId ? invRows.find((i) => i.sucursal_id === sucursalId) : null;
  const stockTotal = invRows.reduce((acc, i) => acc + Number(i.existencia || 0), 0);
  const stockByBranch = {};
  for (const row of invRows) {
    stockByBranch[row.sucursal_id] = {
      existencia: row.existencia,
      cantidad_reservada: row.cantidad_reservada || 0,
      ubicacion: row.ubicacion || '',
    };
  }
  return {
    ...p,
    categoria: cat ? cat.nombre : null,
    proveedor: prov ? prov.nombre : null,
    stock: invBranch ? invBranch.existencia : stockTotal,
    stock_total: stockTotal,
    ubicacion: invBranch ? invBranch.ubicacion : (invRows[0]?.ubicacion || null),
    por_sucursal: stockByBranch,
  };
}

function matchesText(p, q) {
  if (!q) return true;
  const term = String(q).toLowerCase().trim();
  return [p.nombre, p.codigo, p.codigo_barras, p.descripcion].some((v) =>
    String(v || '').toLowerCase().includes(term)
  );
}

function sanitizeUser(db, u) {
  const { password, ...rest } = u;
  const roleObj = db.roles.find((r) => r._id === u.rol_id);
  const branchObj = db.sucursales.find((s) => s._id === u.sucursal_id);
  return {
    ...rest,
    id: u._id,
    rol_nombre: roleObj ? roleObj.nombre : (u.rol || 'Operario'),
    sucursal_nombre: branchObj ? branchObj.nombre : null,
  };
}

function nextFolio(prefix, list) {
  const num = (list?.length || 0) + 1;
  return `${prefix}-${String(num).padStart(4, '0')}`;
}

function applyStockMovement(db, req, usuario, { producto_id, sucursal_id, tipo, cantidad, motivo, observaciones, ubicacion, origen = 'web', referencia_id = null }) {
  const producto = db.productos.find((p) => p._id === producto_id);
  const sucursal = db.sucursales.find((s) => s._id === sucursal_id);
  const qty = Number(cantidad);
  const inv = ensureInventoryRow(db, producto._id, sucursal._id, ubicacion || 'Almacén general');
  const anterior = Number(inv.existencia || 0);

  if (tipo === 'salida' && !db.configuracion?.permitir_stock_negativo && qty > anterior) {
    return { conflict: `Existencia insuficiente en ${sucursal.nombre}: hay ${anterior} y se intentó retirar ${qty}.` };
  }

  let nuevo = anterior;
  if (tipo === 'entrada') nuevo = anterior + qty;
  else if (tipo === 'salida') nuevo = anterior - qty;
  else if (tipo === 'ajuste') nuevo = qty; // para ajuste directo establece existencia o delta
  else nuevo = anterior + qty;

  inv.existencia = nuevo;
  if (ubicacion) inv.ubicacion = ubicacion;
  inv.fecha_actualizacion = now();

  const mov = {
    _id: oid(),
    empresa_id: EMPRESA_ID,
    sucursal_id: sucursal._id,
    sucursal_nombre: sucursal.nombre,
    producto_id: producto._id,
    producto_nombre: producto.nombre,
    producto_codigo: producto.codigo,
    usuario_id: usuario._id,
    usuario_nombre: `${usuario.nombre} ${usuario.apellidos || ''}`.trim(),
    tipo,
    cantidad: tipo === 'ajuste' ? Math.abs(nuevo - anterior) : qty,
    motivo: motivo || (tipo === 'entrada' ? 'Entrada de mercancía' : tipo === 'salida' ? 'Salida de mercancía' : 'Ajuste de inventario'),
    observaciones: observaciones || null,
    origen,
    referencia_id,
    stock_anterior: anterior,
    stock_actual: inv.existencia,
    fecha: now(),
  };

  db.movimientos.unshift(mov);
  syncLowStockAlert(db, inv);

  const origenLabel = origen === 'app-movil' ? 'App Móvil' : origen === 'smartwatch' ? 'Smartwatch' : 'Web';
  logAudit(db, req, usuario, {
    modulo: 'Inventario',
    accion: `${tipo.charAt(0).toUpperCase() + tipo.slice(1)} (${origenLabel})`,
    descripcion: `${tipo === 'entrada' ? 'Ingresó' : tipo === 'salida' ? 'Retiró' : 'Ajustó'} ${mov.cantidad} u. de ${producto.nombre} en ${sucursal.nombre}`,
    registro_id: producto._id,
    datos_anteriores: { existencia: anterior },
    datos_nuevos: { existencia: inv.existencia },
  });

  saveDb();
  sse.broadcast('movement', { movimiento: mov, origen });
  return { movimiento: mov, inventario: inv };
}

async function handleApi(req, res, url, port) {
  const BASE = '/api/v1';
  const fullPath = url.pathname.replace(/\/+$/, '');
  const q = url.searchParams;

  if (req.method === 'OPTIONS') return send(res, 204);
  if (!fullPath.startsWith(BASE)) return send(res, 404, { mensaje: 'Recurso no encontrado' });

  const route = fullPath.slice(BASE.length) || '/';
  const match = (re) => route.match(re);
  const db = getDb();

  // ---- SSE Stream (acepta token por query param porque EventSource no envía headers)
  if (req.method === 'GET' && route === '/stream') {
    const tokenQ = q.get('token');
    const ses = tokenQ && db.sesiones.find((s) => s.token === tokenQ && s.activa);
    if (!ses) return send(res, 401, { mensaje: 'Token inválido para stream' });
    return sse.addClient(res);
  }

  // ---- Health check público (para Render y monitoreo)
  if (req.method === 'GET' && route === '/health') {
    const mongo = await getMongoStatus();
    return send(res, 200, {
      ok: true,
      status: 'ok',
      mongodb_connected: mongo.connected,
      db: mongo.db_name,
    });
  }

  // ---- Info pública de conectividad (para pantalla login y panel de integración móvil)
  if (req.method === 'GET' && route === '/system/info') {
    const ips = getLocalIps();
    const movs = db.movimientos;
    const mongo = await getMongoStatus();
    const byOrigin = {
      web: movs.filter((m) => !m.origen || m.origen === 'web').length,
      'app-movil': movs.filter((m) => m.origen === 'app-movil').length,
      smartwatch: movs.filter((m) => m.origen === 'smartwatch').length,
    };
    return send(res, 200, {
      nombre: 'Mi-Stock Unified REST API',
      version: '2.0.0',
      repo_movil: 'https://github.com/gio123789/mi-stock-mobile',
      port,
      api_base_local: `http://localhost:${port}${BASE}`,
      api_base_emulator: `http://10.0.2.2:${port}${BASE}`,
      api_bases_lan: ips.map((ip) => `http://${ip}:${port}${BASE}`),
      sse_clients: sse.getClientCount(),
      sesiones_activas: db.sesiones.filter((s) => s.activa).length,
      movimientos_por_origen: byOrigin,
      empresa: db.empresas[0]?.nombre || 'Mi-Stock',
      solo_lectura_movil: db.configuracion?.solo_lectura_movil === true,
      mongodb: {
        connected: mongo.connected,
        engine: mongo.engine,
        uri: mongo.uri,
        db_name: mongo.db_name,
        total_documentos: mongo.total_documentos,
      },
    });
  }

  // ==================== 8.1 / 8.20 AUTENTICACIÓN PÚBLICA ====================
  if (req.method === 'POST' && route === '/auth/login') {
    const body = await readBody(req);
    if (body === null) return send(res, 400, { mensaje: 'JSON inválido' });
    const errores = {};
    if (!body.correo) errores.correo = ['El correo es obligatorio'];
    if (!body.password) errores.password = ['La contraseña es obligatoria'];
    if (Object.keys(errores).length) return errorValidation(res, errores);

    const user = db.usuarios.find((u) => u.correo.toLowerCase() === String(body.correo).trim().toLowerCase());
    if (!user || !verifyPassword(body.password, user.password)) {
      return send(res, 401, { mensaje: 'Correo o contraseña incorrectos' });
    }
    if (!user.estado) {
      return send(res, 403, { mensaje: 'La cuenta de usuario se encuentra desactivada' });
    }

    const token = generateToken();
    const ua = req.headers['user-agent'] || 'Cliente HTTP';
    const dispositivo = /android|dalvik|okhttp|mistock/i.test(ua)
      ? 'App Móvil Android'
      : /wear/i.test(ua)
        ? 'Smartwatch Wear OS'
        : 'Navegador Web';

    const sesion = {
      _id: oid(),
      empresa_id: user.empresa_id,
      usuario_id: user._id,
      usuario_nombre: `${user.nombre} ${user.apellidos || ''}`.trim(),
      token,
      dispositivo,
      user_agent: ua.slice(0, 120),
      direccion_ip: getClientIp(req),
      activa: true,
      fecha_inicio: now(),
      ultima_actividad: now(),
    };
    db.sesiones.unshift(sesion);
    if (db.sesiones.length > 100) db.sesiones.length = 100;

    logAudit(db, req, user, {
      modulo: 'Autenticación',
      accion: 'Inicio de sesión',
      descripcion: `Acceso desde ${dispositivo}`,
      registro_id: sesion._id,
    });
    saveDb();
    sse.broadcast('session', { tipo: 'login', usuario: sesion.usuario_nombre, dispositivo });

    return send(res, 200, {
      mensaje: 'Inicio de sesión exitoso',
      usuario: sanitizeUser(db, user),
      token,
    });
  }

  if (req.method === 'POST' && route === '/auth/recuperar-password') {
    const body = await readBody(req);
    if (!body?.correo) return errorValidation(res, { correo: ['El correo es obligatorio'] });
    const code = String(Math.floor(100000 + Math.random() * 900000));
    recoveryCodes.set(String(body.correo).toLowerCase(), { code, expires: Date.now() + 15 * 60 * 1000 });
    return send(res, 200, {
      mensaje: 'Si el correo está registrado, recibirás instrucciones para restablecer tu contraseña.',
      codigo_demo: code,
    });
  }

  if (req.method === 'POST' && route === '/auth/verificar-codigo') {
    const body = await readBody(req);
    const rec = recoveryCodes.get(String(body?.correo || '').toLowerCase());
    if (!rec || rec.code !== String(body?.codigo || '') || Date.now() > rec.expires) {
      return send(res, 400, { mensaje: 'Código inválido o expirado' });
    }
    return send(res, 200, { mensaje: 'Código verificado correctamente', valido: true });
  }

  if (req.method === 'POST' && route === '/auth/restablecer-password') {
    const body = await readBody(req);
    const email = String(body?.correo || '').toLowerCase();
    const rec = recoveryCodes.get(email);
    if (!rec || rec.code !== String(body?.codigo || body?.token || '') || Date.now() > rec.expires) {
      return send(res, 400, { mensaje: 'Código o token de recuperación inválido' });
    }
    if (!body?.nueva_password || String(body.nueva_password).length < 6) {
      return errorValidation(res, { nueva_password: ['La contraseña debe tener al menos 6 caracteres'] });
    }
    const u = db.usuarios.find((x) => x.correo.toLowerCase() === email);
    if (u) {
      u.password = hashPassword(body.nueva_password);
      u.fecha_actualizacion = now();
      saveDb();
    }
    recoveryCodes.delete(email);
    return send(res, 200, { mensaje: 'Contraseña actualizada correctamente' });
  }

  // ==================== MIDDLEWARE DE AUTENTICACIÓN ====================
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const sesion = token && db.sesiones.find((s) => s.token === token && s.activa);
  const usuario = sesion && db.usuarios.find((u) => u._id === sesion.usuario_id && u.estado);

  if (!usuario) {
    return send(res, 401, { mensaje: 'Usuario no autenticado' });
  }
  sesion.ultima_actividad = now();

  // ---- Política de Solo Consulta para App Móvil y Smartwatch (La Web es la plataforma principal)
  const uaClient = req.headers['user-agent'] || '';
  const isMobileSession =
    sesion.dispositivo !== 'Navegador Web' ||
    /android|dalvik|okhttp|mistock|wear/i.test(uaClient);
  const isReadOnlyAllowedMutation =
    route === '/auth/logout' ||
    route === '/notificaciones/leer-todas' ||
    /^\/notificaciones\/[^/]+\/leer$/.test(route);

  if (
    db.configuracion?.solo_lectura_movil === true &&
    isMobileSession &&
    req.method !== 'GET' &&
    !isReadOnlyAllowedMutation
  ) {
    return send(res, 403, {
      mensaje:
        'Modo solo consulta activo para App Móvil y Smartwatch. Las modificaciones se realizan únicamente desde la plataforma Web principal de Mi-Stock.',
    });
  }

  // ==================== 8.1 AUTH PRIVADO ====================
  if (req.method === 'POST' && route === '/auth/logout') {
    sesion.activa = false;
    logAudit(db, req, usuario, { modulo: 'Autenticación', accion: 'Cierre de sesión', descripcion: 'Sesión cerrada por el usuario', registro_id: sesion._id });
    saveDb();
    return send(res, 200, { mensaje: 'Sesión cerrada correctamente' });
  }

  if (req.method === 'GET' && route === '/auth/perfil') {
    return send(res, 200, { mensaje: 'Perfil consultado', usuario: sanitizeUser(db, usuario) });
  }

  if (req.method === 'PATCH' && route === '/auth/perfil') {
    const body = await readBody(req);
    if (body?.nombre) usuario.nombre = String(body.nombre).trim();
    if (body?.apellidos !== undefined) usuario.apellidos = String(body.apellidos).trim();
    if (body?.sucursal_id) usuario.sucursal_id = body.sucursal_id;
    usuario.fecha_actualizacion = now();
    saveDb();
    return send(res, 200, { mensaje: 'Perfil actualizado', usuario: sanitizeUser(db, usuario) });
  }

  if (req.method === 'PATCH' && route === '/auth/cambiar-password') {
    const body = await readBody(req);
    if (!verifyPassword(body?.password_actual, usuario.password)) {
      return send(res, 400, { mensaje: 'La contraseña actual es incorrecta' });
    }
    if (!body?.nueva_password || String(body.nueva_password).length < 6) {
      return errorValidation(res, { nueva_password: ['Debe tener al menos 6 caracteres'] });
    }
    usuario.password = hashPassword(body.nueva_password);
    usuario.fecha_actualizacion = now();
    saveDb();
    return send(res, 200, { mensaje: 'Contraseña actualizada correctamente' });
  }

  // ==================== 8.2 EMPRESAS ====================
  if (req.method === 'GET' && route === '/empresas') {
    return send(res, 200, { mensaje: 'Empresas consultadas', empresas: db.empresas });
  }
  let m = match(/^\/empresas\/([^/]+)$/);
  if (req.method === 'GET' && m) {
    const emp = db.empresas.find((e) => e._id === m[1]);
    if (!emp) return send(res, 404, { mensaje: 'Empresa no encontrada' });
    return send(res, 200, { mensaje: 'Empresa consultada', empresa: emp });
  }
  if (req.method === 'PATCH' && m) {
    const emp = db.empresas.find((e) => e._id === m[1]);
    if (!emp) return send(res, 404, { mensaje: 'Empresa no encontrada' });
    const body = await readBody(req);
    ['nombre', 'razon_social', 'rfc', 'correo', 'telefono', 'direccion'].forEach((k) => {
      if (body?.[k] !== undefined) emp[k] = body[k];
    });
    emp.fecha_actualizacion = now();
    saveDb();
    return send(res, 200, { mensaje: 'Empresa actualizada', empresa: emp });
  }

  // ==================== 8.3 SUCURSALES ====================
  if (req.method === 'GET' && (route === '/sucursales' || route === '/sucursales/buscar')) {
    const term = (q.get('q') || q.get('nombre') || '').toLowerCase();
    const list = db.sucursales
      .filter((s) => s.empresa_id === usuario.empresa_id)
      .filter((s) => !term || [s.nombre, s.codigo, s.direccion, s.encargado].some((v) => String(v || '').toLowerCase().includes(term)))
      .map((s) => {
        const rows = db.inventario.filter((i) => i.sucursal_id === s._id);
        const totalUnits = rows.reduce((a, r) => a + Number(r.existencia || 0), 0);
        const lowCount = rows.filter((r) => {
          const p = db.productos.find((x) => x._id === r.producto_id);
          return p && p.estado && r.existencia <= p.stock_minimo;
        }).length;
        const val = rows.reduce((a, r) => {
          const p = db.productos.find((x) => x._id === r.producto_id);
          return a + (p ? r.existencia * p.costo : 0);
        }, 0);
        return { ...s, products_count: rows.filter((r) => r.existencia > 0).length, total_unidades: totalUnits, alertas_bajo_stock: lowCount, valor_inventario: Number(val.toFixed(2)) };
      });
    return send(res, 200, { mensaje: 'Sucursales consultadas correctamente', sucursales: list });
  }

  if (req.method === 'POST' && route === '/sucursales') {
    const body = await readBody(req);
    const errores = {};
    if (!body?.nombre) errores.nombre = ['El nombre de la sucursal es obligatorio'];
    if (!body?.codigo) errores.codigo = ['El código es obligatorio'];
    if (Object.keys(errores).length) return errorValidation(res, errores);

    const suc = {
      _id: oid(),
      empresa_id: usuario.empresa_id,
      nombre: String(body.nombre).trim(),
      codigo: String(body.codigo).trim().toUpperCase(),
      telefono: body.telefono || '',
      correo: body.correo || '',
      direccion: body.direccion || '',
      encargado: body.encargado || '',
      es_matriz: Boolean(body.es_matriz),
      estado: true,
      fecha_creacion: now(),
      fecha_actualizacion: now(),
    };
    db.sucursales.push(suc);
    // Inicializar filas de inventario en 0 para los productos existentes
    db.productos.forEach((p) => ensureInventoryRow(db, p._id, suc._id, 'Área de recepción'));
    logAudit(db, req, usuario, { modulo: 'Sucursales', accion: 'Registrar', descripcion: `Creó sucursal ${suc.nombre} (${suc.codigo})`, registro_id: suc._id });
    saveDb();
    sse.broadcast('branch', { sucursal: suc });
    return send(res, 201, { mensaje: 'Sucursal registrada correctamente', sucursal: suc });
  }

  m = match(/^\/sucursales\/([^/]+)\/estado$/);
  if (req.method === 'PATCH' && m) {
    const suc = db.sucursales.find((s) => s._id === m[1]);
    if (!suc) return send(res, 404, { mensaje: 'Sucursal no encontrada' });
    const body = await readBody(req);
    suc.estado = body?.estado !== undefined ? Boolean(body.estado) : !suc.estado;
    suc.fecha_actualizacion = now();
    saveDb();
    sse.broadcast('branch', { sucursal: suc });
    return send(res, 200, { mensaje: 'Estado de sucursal actualizado', sucursal: suc });
  }

  m = match(/^\/sucursales\/([^/]+)$/);
  if (req.method === 'GET' && m) {
    const suc = db.sucursales.find((s) => s._id === m[1]);
    if (!suc) return send(res, 404, { mensaje: 'Sucursal no encontrada' });
    return send(res, 200, { mensaje: 'Sucursal consultada', sucursal: suc });
  }
  if (req.method === 'PATCH' && m) {
    const suc = db.sucursales.find((s) => s._id === m[1]);
    if (!suc) return send(res, 404, { mensaje: 'Sucursal no encontrada' });
    const body = await readBody(req);
    ['nombre', 'codigo', 'telefono', 'correo', 'direccion', 'encargado', 'estado'].forEach((k) => {
      if (body?.[k] !== undefined) suc[k] = body[k];
    });
    suc.fecha_actualizacion = now();
    saveDb();
    sse.broadcast('branch', { sucursal: suc });
    return send(res, 200, { mensaje: 'Sucursal actualizada', sucursal: suc });
  }

  // ==================== 8.4 USUARIOS ====================
  if (req.method === 'GET' && (route === '/usuarios' || route === '/usuarios/buscar')) {
    const term = (q.get('q') || '').toLowerCase();
    const list = db.usuarios
      .filter((u) => u.empresa_id === usuario.empresa_id)
      .filter((u) => !term || [u.nombre, u.apellidos, u.correo].some((v) => String(v || '').toLowerCase().includes(term)))
      .map((u) => sanitizeUser(db, u));
    return send(res, 200, { mensaje: 'Usuarios consultados', usuarios: list });
  }

  if (req.method === 'POST' && route === '/usuarios') {
    const body = await readBody(req);
    const errores = {};
    if (!body?.nombre) errores.nombre = ['El nombre es obligatorio'];
    if (!body?.correo) errores.correo = ['El correo es obligatorio'];
    if (!body?.password || String(body.password).length < 6) errores.password = ['Mínimo 6 caracteres'];
    if (db.usuarios.some((u) => u.correo.toLowerCase() === String(body?.correo || '').toLowerCase())) {
      errores.correo = ['Ya existe una cuenta con ese correo'];
    }
    if (Object.keys(errores).length) return errorValidation(res, errores);

    const rolObj = db.roles.find((r) => r._id === body.rol_id) || db.roles[2];
    const nuevo = {
      _id: oid(),
      nombre: String(body.nombre).trim(),
      apellidos: String(body.apellidos || '').trim(),
      correo: String(body.correo).trim().toLowerCase(),
      password: hashPassword(body.password),
      empresa_id: usuario.empresa_id,
      sucursal_id: body.sucursal_id || db.sucursales[0]._id,
      rol_id: rolObj._id,
      rol: rolObj.nombre.toLowerCase(),
      estado: true,
      fecha_creacion: now(),
      fecha_actualizacion: now(),
    };
    db.usuarios.push(nuevo);
    logAudit(db, req, usuario, { modulo: 'Usuarios', accion: 'Registrar', descripcion: `Creó usuario ${nuevo.correo} (${rolObj.nombre})`, registro_id: nuevo._id });
    saveDb();
    return send(res, 201, { mensaje: 'Usuario registrado correctamente', usuario: sanitizeUser(db, nuevo) });
  }

  m = match(/^\/usuarios\/([^/]+)\/estado$/);
  if (req.method === 'PATCH' && m) {
    const u = db.usuarios.find((x) => x._id === m[1]);
    if (!u) return send(res, 404, { mensaje: 'Usuario no encontrado' });
    const body = await readBody(req);
    u.estado = body?.estado !== undefined ? Boolean(body.estado) : !u.estado;
    u.fecha_actualizacion = now();
    saveDb();
    return send(res, 200, { mensaje: 'Estado actualizado', usuario: sanitizeUser(db, u) });
  }

  m = match(/^\/usuarios\/([^/]+)$/);
  if (req.method === 'PATCH' && m) {
    const u = db.usuarios.find((x) => x._id === m[1]);
    if (!u) return send(res, 404, { mensaje: 'Usuario no encontrado' });
    const body = await readBody(req);
    ['nombre', 'apellidos', 'correo', 'sucursal_id', 'rol_id', 'estado'].forEach((k) => {
      if (body?.[k] !== undefined) u[k] = body[k];
    });
    if (body?.rol_id) {
      const r = db.roles.find((x) => x._id === body.rol_id);
      if (r) u.rol = r.nombre.toLowerCase();
    }
    if (body?.password) u.password = hashPassword(body.password);
    u.fecha_actualizacion = now();
    saveDb();
    return send(res, 200, { mensaje: 'Usuario actualizado', usuario: sanitizeUser(db, u) });
  }

  // ==================== 8.5 / 8.6 ROLES Y PERMISOS ====================
  if (req.method === 'GET' && route === '/roles') {
    return send(res, 200, { mensaje: 'Roles consultados', roles: db.roles });
  }
  if (req.method === 'GET' && route === '/permisos') {
    return send(res, 200, { mensaje: 'Permisos consultados', permisos: db.permisos });
  }

  // ==================== 8.7 CATEGORÍAS ====================
  if (req.method === 'GET' && (route === '/categorias' || route === '/categorias/buscar')) {
    const list = db.categorias.map((c) => ({
      ...c,
      productos_count: db.productos.filter((p) => p.categoria_id === c._id).length,
    }));
    return send(res, 200, { mensaje: 'Categorías consultadas', categorias: list });
  }
  if (req.method === 'POST' && route === '/categorias') {
    const body = await readBody(req);
    if (!body?.nombre) return errorValidation(res, { nombre: ['El nombre de la categoría es obligatorio'] });
    const cat = {
      _id: oid(),
      empresa_id: usuario.empresa_id,
      nombre: String(body.nombre).trim(),
      descripcion: body.descripcion || '',
      estado: true,
      fecha_creacion: now(),
      fecha_actualizacion: now(),
    };
    db.categorias.push(cat);
    logAudit(db, req, usuario, { modulo: 'Categorías', accion: 'Registrar', descripcion: `Creó categoría ${cat.nombre}`, registro_id: cat._id });
    saveDb();
    return send(res, 201, { mensaje: 'Categoría registrada', categoria: cat });
  }
  m = match(/^\/categorias\/([^/]+)$/);
  if (req.method === 'PATCH' && m) {
    const cat = db.categorias.find((c) => c._id === m[1]);
    if (!cat) return send(res, 404, { mensaje: 'Categoría no encontrada' });
    const body = await readBody(req);
    if (body?.nombre) cat.nombre = body.nombre;
    if (body?.descripcion !== undefined) cat.descripcion = body.descripcion;
    if (body?.estado !== undefined) cat.estado = Boolean(body.estado);
    cat.fecha_actualizacion = now();
    saveDb();
    return send(res, 200, { mensaje: 'Categoría actualizada', categoria: cat });
  }

  // ==================== 8.8 PRODUCTOS ====================
  if (req.method === 'GET' && route === '/productos/exportar') {
    const rows = db.productos.map((p) => {
      const ep = enrichProduct(db, p);
      return [ep.codigo, ep.codigo_barras, ep.nombre, ep.categoria || '', ep.precio_venta, ep.costo, ep.stock_minimo, ep.stock_total, ep.estado === false ? 'Inactivo' : 'Activo'];
    });
    const xlsx = await buildXlsx({
      title: 'Catálogo de productos',
      sheetName: 'Productos',
      columns: [
        { header: 'Código' }, { header: 'Código de barras (QR)' }, { header: 'Nombre' }, { header: 'Categoría' },
        { header: 'Precio venta', type: 'money' }, { header: 'Costo', type: 'money' },
        { header: 'Stock mínimo', type: 'int' }, { header: 'Stock total', type: 'int' }, { header: 'Estado' },
      ],
      rows,
    });
    return send(res, 200, xlsx, xlsxHeaders('mi-stock-productos.xlsx'));
  }

  if (req.method === 'GET' && (route === '/productos' || route === '/productos/buscar')) {
    const sucursalId = q.get('sucursal_id');
    const barcode = q.get('codigo_barras');
    const catId = q.get('categoria_id');
    const soloActivos = q.get('incluir_inactivos') !== 'true';
    const texto = q.get('q') || q.get('nombre') || q.get('codigo');

    let lista = db.productos.filter((p) => (!soloActivos || p.estado !== false));
    if (texto) lista = lista.filter((p) => matchesText(p, texto));
    if (barcode) lista = lista.filter((p) => String(p.codigo_barras) === String(barcode).trim());
    if (catId) lista = lista.filter((p) => p.categoria_id === catId);

    const limite = Number(q.get('limite') || 100);
    return send(res, 200, {
      mensaje: 'Productos consultados correctamente',
      productos: lista.slice(0, limite).map((p) => enrichProduct(db, p, sucursalId)),
    });
  }

  if (req.method === 'POST' && route === '/productos') {
    const body = await readBody(req);
    if (body === null) return send(res, 400, { mensaje: 'JSON inválido' });
    const errores = {};
    if (!body.nombre) errores.nombre = ['El nombre del producto es obligatorio'];
    if (!body.codigo) errores.codigo = ['El código interno (SKU) es obligatorio'];
    const precio = Number(body.precio_venta ?? body.precio ?? 0);
    const costo = Number(body.costo ?? 0);
    if (!Number.isFinite(precio) || precio < 0) errores.precio_venta = ['Precio inválido'];
    if (!Number.isFinite(costo) || costo < 0) errores.costo = ['Costo inválido'];
    if (Object.keys(errores).length) return errorValidation(res, errores);

    const prod = {
      _id: oid(),
      empresa_id: usuario.empresa_id,
      categoria_id: body.categoria_id || db.categorias[0]?._id || null,
      proveedor_id: body.proveedor_id || db.proveedores[0]?._id || null,
      nombre: String(body.nombre).trim(),
      descripcion: String(body.descripcion || '').trim(),
      codigo: String(body.codigo).trim().toUpperCase(),
      codigo_barras: String(body.codigo_barras || `750${Math.floor(1000000000 + Math.random() * 8999999999)}`).trim(),
      precio_venta: precio,
      costo,
      unidad_medida: body.unidad_medida || 'Pieza',
      stock_minimo: Number(body.stock_minimo ?? 5),
      estado: true,
      fecha_creacion: now(),
      fecha_actualizacion: now(),
    };
    db.productos.unshift(prod);

    // Crear filas de inventario en todas las sucursales
    const initialStock = Number(body.stock_inicial || 0);
    const targetBranch = body.sucursal_id || db.sucursales[0]?._id;
    db.sucursales.forEach((s) => {
      const row = ensureInventoryRow(db, prod._id, s._id, body.ubicacion || 'Pasillo A1 · Estante 01');
      if (initialStock > 0 && s._id === targetBranch) {
        row.existencia = initialStock;
      }
      syncLowStockAlert(db, row);
    });

    logAudit(db, req, usuario, { modulo: 'Productos', accion: 'Registrar', descripcion: `Registró producto ${prod.nombre} (${prod.codigo})`, registro_id: prod._id, datos_nuevos: { precio_venta: prod.precio_venta, costo: prod.costo } });
    saveDb();
    sse.broadcast('product', { accion: 'created', producto: enrichProduct(db, prod) });
    return send(res, 201, { mensaje: 'Producto registrado correctamente', producto: enrichProduct(db, prod) });
  }

  m = match(/^\/productos\/([^/]+)\/estado$/);
  if (req.method === 'PATCH' && m) {
    const p = db.productos.find((x) => x._id === m[1]);
    if (!p) return send(res, 404, { mensaje: 'Producto no encontrado' });
    const body = await readBody(req);
    p.estado = body?.estado !== undefined ? Boolean(body.estado) : !p.estado;
    p.fecha_actualizacion = now();
    saveDb();
    sse.broadcast('product', { accion: 'updated', producto: enrichProduct(db, p) });
    return send(res, 200, { mensaje: 'Estado del producto actualizado', producto: enrichProduct(db, p) });
  }

  m = match(/^\/productos\/([^/]+)$/);
  if (req.method === 'GET' && m) {
    const p = db.productos.find((x) => x._id === m[1]);
    if (!p) return send(res, 404, { mensaje: 'Producto no encontrado' });
    return send(res, 200, { mensaje: 'Producto consultado', producto: enrichProduct(db, p, q.get('sucursal_id')) });
  }
  if (req.method === 'PATCH' && m) {
    const p = db.productos.find((x) => x._id === m[1]);
    if (!p) return send(res, 404, { mensaje: 'Producto no encontrado' });
    const body = await readBody(req);
    const antes = { nombre: p.nombre, precio_venta: p.precio_venta, costo: p.costo, stock_minimo: p.stock_minimo };
    ['nombre', 'descripcion', 'codigo', 'codigo_barras', 'categoria_id', 'proveedor_id', 'unidad_medida', 'estado'].forEach((k) => {
      if (body?.[k] !== undefined) p[k] = body[k];
    });
    if (body?.precio_venta !== undefined) p.precio_venta = Number(body.precio_venta);
    if (body?.costo !== undefined) p.costo = Number(body.costo);
    if (body?.stock_minimo !== undefined) p.stock_minimo = Number(body.stock_minimo);
    p.fecha_actualizacion = now();
    db.inventario.filter((i) => i.producto_id === p._id).forEach((inv) => syncLowStockAlert(db, inv));
    logAudit(db, req, usuario, { modulo: 'Productos', accion: 'Editar', descripcion: `Editó producto ${p.nombre}`, registro_id: p._id, datos_anteriores: antes, datos_nuevos: { nombre: p.nombre, precio_venta: p.precio_venta, costo: p.costo, stock_minimo: p.stock_minimo } });
    saveDb();
    sse.broadcast('product', { accion: 'updated', producto: enrichProduct(db, p) });
    return send(res, 200, { mensaje: 'Producto actualizado correctamente', producto: enrichProduct(db, p) });
  }
  if (req.method === 'DELETE' && m) {
    const p = db.productos.find((x) => x._id === m[1]);
    if (!p) return send(res, 404, { mensaje: 'Producto no encontrado' });
    p.estado = false;
    p.fecha_actualizacion = now();
    logAudit(db, req, usuario, { modulo: 'Productos', accion: 'Desactivar', descripcion: `Desactivó producto ${p.nombre} conservando historial`, registro_id: p._id });
    saveDb();
    sse.broadcast('product', { accion: 'deleted', producto_id: p._id });
    return send(res, 200, { mensaje: 'Producto desactivado (historial conservado)' });
  }

  // ==================== 8.9 INVENTARIO, KARDEX, CONTEOS, TRANSFERENCIAS ====================
  if (req.method === 'GET' && route === '/inventario/matriz') {
    const sucursalesActivas = db.sucursales.filter((s) => s.estado !== false);
    const filas = db.productos
      .filter((p) => p.estado !== false)
      .map((p) => {
        const cat = db.categorias.find((c) => c._id === p.categoria_id);
        const stockSucursales = sucursalesActivas.map((s) => {
          const inv = db.inventario.find((i) => i.producto_id === p._id && i.sucursal_id === s._id);
          const existencia = inv ? inv.existencia : 0;
          return {
            sucursal_id: s._id,
            sucursal_nombre: s.nombre,
            codigo: s.codigo,
            existencia,
            ubicacion: inv?.ubicacion || '',
            bajo_stock: existencia <= p.stock_minimo,
          };
        });
        const total = stockSucursales.reduce((a, x) => a + x.existencia, 0);
        const conExcedente = [...stockSucursales].sort((a, b) => b.existencia - a.existencia)[0];
        const conFaltante = stockSucursales.filter((x) => x.bajo_stock);
        const sugerencia =
          conFaltante.length > 0 && conExcedente && conExcedente.existencia > p.stock_minimo * 2
            ? {
                origen_id: conExcedente.sucursal_id,
                origen_nombre: conExcedente.sucursal_nombre,
                destino_id: conFaltante[0].sucursal_id,
                destino_nombre: conFaltante[0].sucursal_nombre,
                cantidad_sugerida: Math.min(
                  Math.max(p.stock_minimo * 2 - conFaltante[0].existencia, 5),
                  Math.floor(conExcedente.existencia / 2)
                ),
              }
            : null;
        return {
          producto_id: p._id,
          nombre: p.nombre,
          codigo: p.codigo,
          codigo_barras: p.codigo_barras,
          categoria: cat?.nombre || 'General',
          stock_minimo: p.stock_minimo,
          precio_venta: p.precio_venta,
          costo: p.costo,
          total,
          sucursales: stockSucursales,
          tiene_alerta: conFaltante.length > 0,
          sugerencia,
        };
      });
    return send(res, 200, { mensaje: 'Matriz inter-sucursal consultada', sucursales: sucursalesActivas, matriz: filas });
  }

  if (req.method === 'GET' && route === '/inventario') {
    const sucursalId = q.get('sucursal_id');
    const lista = db.inventario
      .filter((i) => !sucursalId || i.sucursal_id === sucursalId)
      .map((i) => {
        const p = db.productos.find((x) => x._id === i.producto_id);
        const s = db.sucursales.find((x) => x._id === i.sucursal_id);
        if (!p || p.estado === false) return null;
        return {
          ...i,
          producto_nombre: p.nombre,
          codigo: p.codigo,
          codigo_barras: p.codigo_barras,
          stock_minimo: p.stock_minimo,
          precio_venta: p.precio_venta,
          costo: p.costo,
          unidad_medida: p.unidad_medida,
          sucursal_nombre: s ? s.nombre : 'Sucursal',
        };
      })
      .filter(Boolean);
    return send(res, 200, { mensaje: 'Inventario consultado', inventario: lista });
  }

  if (req.method === 'POST' && (route === '/inventario/entradas' || route === '/inventario/salidas' || route === '/inventario/ajustes')) {
    const idemKey = req.headers['idempotency-key'];
    if (idemKey && idempotencyStore.has(idemKey)) {
      return send(res, 201, idempotencyStore.get(idemKey));
    }
    const body = await readBody(req);
    if (body === null) return send(res, 400, { mensaje: 'JSON inválido' });
    if (
      db.configuracion?.solo_lectura_movil === true &&
      (body.origen === 'app-movil' || body.origen === 'smartwatch')
    ) {
      return send(res, 403, {
        mensaje:
          'Modo solo consulta activo para App Móvil y Smartwatch. Las entradas y salidas se registran únicamente desde la plataforma Web principal.',
      });
    }
    const tipo = route.endsWith('entradas') ? 'entrada' : route.endsWith('salidas') ? 'salida' : 'ajuste';

    const errores = {};
    const producto = db.productos.find((p) => p._id === body.producto_id);
    const sucursal = db.sucursales.find((s) => s._id === (body.sucursal_id || usuario.sucursal_id));
    const cantidad = Number(body.cantidad);
    if (!producto) errores.producto_id = ['El producto no existe'];
    if (!sucursal) errores.sucursal_id = ['La sucursal no existe'];
    if (tipo === 'ajuste') {
      if (!Number.isFinite(cantidad) || cantidad < 0) errores.cantidad = ['La existencia ajustada debe ser 0 o mayor'];
    } else if (!Number.isFinite(cantidad) || cantidad <= 0) {
      errores.cantidad = ['La cantidad debe ser mayor a 0'];
    }
    if (Object.keys(errores).length) return errorValidation(res, errores);

    const result = applyStockMovement(db, req, usuario, {
      producto_id: producto._id,
      sucursal_id: sucursal._id,
      tipo,
      cantidad,
      motivo: body.motivo,
      observaciones: body.observaciones,
      ubicacion: body.ubicacion,
      origen: body.origen || 'web',
    });
    if (result.conflict) return send(res, 409, { mensaje: result.conflict });

    const label = tipo === 'entrada' ? 'Entrada' : tipo === 'salida' ? 'Salida' : 'Ajuste';
    const respuesta = { mensaje: `${label} de inventario registrada correctamente`, movimiento: result.movimiento };
    if (idemKey) idempotencyStore.set(idemKey, respuesta);
    return send(res, 201, respuesta);
  }

  if (req.method === 'GET' && route === '/inventario/movimientos') {
    const sucursalId = q.get('sucursal_id');
    const productoId = q.get('producto_id');
    const tipo = q.get('tipo');
    const origen = q.get('origen');
    const lista = db.movimientos
      .filter((x) => (!sucursalId || x.sucursal_id === sucursalId)
        && (!productoId || x.producto_id === productoId)
        && (!tipo || x.tipo === tipo)
        && (!origen || (x.origen || 'web') === origen))
      .map((x) => {
        const s = db.sucursales.find((b) => b._id === x.sucursal_id);
        return { ...x, sucursal_nombre: x.sucursal_nombre || s?.nombre || '' };
      });
    return send(res, 200, { mensaje: 'Movimientos consultados', movimientos: lista.slice(0, Number(q.get('limite') || 100)) });
  }

  m = match(/^\/inventario\/kardex\/([^/]+)$/);
  if (req.method === 'GET' && m) {
    const sucursalId = q.get('sucursal_id');
    const lista = db.movimientos
      .filter((x) => x.producto_id === m[1] && (!sucursalId || x.sucursal_id === sucursalId))
      .map((x) => {
        const s = db.sucursales.find((b) => b._id === x.sucursal_id);
        return { ...x, sucursal_nombre: x.sucursal_nombre || s?.nombre || '' };
      });
    return send(res, 200, { mensaje: 'Kardex consultado', movimientos: lista });
  }

  // ---- Conteos Físicos
  if (req.method === 'GET' && route === '/inventario/conteos') {
    const sucursalId = q.get('sucursal_id');
    const list = db.conteos
      .filter((c) => !sucursalId || c.sucursal_id === sucursalId)
      .map((c) => ({
        ...c,
        sucursal_nombre: db.sucursales.find((s) => s._id === c.sucursal_id)?.nombre || '',
      }));
    return send(res, 200, { mensaje: 'Conteos consultados', conteos: list });
  }

  if (req.method === 'POST' && route === '/inventario/conteos') {
    const body = await readBody(req);
    const sucursal = db.sucursales.find((s) => s._id === body?.sucursal_id);
    if (!sucursal) return errorValidation(res, { sucursal_id: ['Selecciona una sucursal válida'] });
    const items = Array.isArray(body?.productos) ? body.productos : [];
    if (!items.length) return errorValidation(res, { productos: ['Incluye al menos un producto en el conteo'] });

    const aplicarAjuste = Boolean(body.aplicar_ajuste);
    const detallados = items.map((item) => {
      const p = db.productos.find((x) => x._id === item.producto_id);
      const inv = ensureInventoryRow(db, item.producto_id, sucursal._id);
      const sis = Number(inv.existencia || 0);
      const fis = Number(item.existencia_fisica ?? sis);
      const dif = fis - sis;
      if (aplicarAjuste && dif !== 0 && p) {
        applyStockMovement(db, req, usuario, {
          producto_id: p._id,
          sucursal_id: sucursal._id,
          tipo: 'ajuste',
          cantidad: fis,
          motivo: `Ajuste por conteo físico (${dif > 0 ? '+' : ''}${dif})`,
          observaciones: body.observaciones || 'Conteo físico web',
          origen: 'web',
        });
      }
      return {
        producto_id: item.producto_id,
        nombre: p?.nombre || 'Producto',
        existencia_sistema: sis,
        existencia_fisica: fis,
        diferencia: dif,
      };
    });

    const conteo = {
      _id: oid(),
      folio: nextFolio('CNT', db.conteos),
      empresa_id: usuario.empresa_id,
      sucursal_id: sucursal._id,
      usuario_id: usuario._id,
      usuario_nombre: `${usuario.nombre} ${usuario.apellidos || ''}`.trim(),
      productos: detallados,
      estado: 'finalizado',
      ajuste_aplicado: aplicarAjuste,
      observaciones: body.observaciones || '',
      fecha_inicio: now(),
      fecha_finalizacion: now(),
    };
    db.conteos.unshift(conteo);
    logAudit(db, req, usuario, { modulo: 'Inventario', accion: 'Conteo físico', descripcion: `Registró conteo ${conteo.folio} en ${sucursal.nombre} (${detallados.length} productos)`, registro_id: conteo._id });
    saveDb();
    sse.broadcast('count', { conteo });
    return send(res, 201, { mensaje: 'Conteo físico registrado correctamente', conteo });
  }

  // ---- Transferencias entre Sucursales (Corazón del Almacén Interconectado)
  if (req.method === 'GET' && route === '/inventario/transferencias') {
    const sucursalId = q.get('sucursal_id');
    const estado = q.get('estado');
    const list = db.transferencias
      .filter((t) => (!sucursalId || t.sucursal_origen_id === sucursalId || t.sucursal_destino_id === sucursalId)
        && (!estado || t.estado === estado))
      .map((t) => ({
        ...t,
        sucursal_origen_nombre: db.sucursales.find((s) => s._id === t.sucursal_origen_id)?.nombre || '',
        sucursal_destino_nombre: db.sucursales.find((s) => s._id === t.sucursal_destino_id)?.nombre || '',
      }));
    return send(res, 200, { mensaje: 'Transferencias consultadas', transferencias: list });
  }

  if (req.method === 'POST' && route === '/inventario/transferencias') {
    const body = await readBody(req);
    const errores = {};
    const origen = db.sucursales.find((s) => s._id === body?.sucursal_origen_id);
    const destino = db.sucursales.find((s) => s._id === body?.sucursal_destino_id);
    if (!origen) errores.sucursal_origen_id = ['Sucursal de origen inválida'];
    if (!destino) errores.sucursal_destino_id = ['Sucursal destino inválida'];
    if (origen && destino && origen._id === destino._id) errores.sucursal_destino_id = ['Origen y destino deben ser sucursales distintas'];
    const items = Array.isArray(body?.productos) ? body.productos.filter((x) => x.producto_id && Number(x.cantidad) > 0) : [];
    if (!items.length) errores.productos = ['Agrega al menos un producto con cantidad mayor a 0'];
    if (Object.keys(errores).length) return errorValidation(res, errores);

    const detallados = items.map((it) => {
      const p = db.productos.find((x) => x._id === it.producto_id);
      return { producto_id: it.producto_id, nombre: p?.nombre || 'Producto', codigo: p?.codigo || '', cantidad: Number(it.cantidad) };
    });

    const trf = {
      _id: oid(),
      folio: nextFolio('TRF', db.transferencias),
      empresa_id: usuario.empresa_id,
      sucursal_origen_id: origen._id,
      sucursal_destino_id: destino._id,
      usuario_id: usuario._id,
      usuario_nombre: `${usuario.nombre} ${usuario.apellidos || ''}`.trim(),
      productos: detallados,
      estado: 'pendiente',
      observaciones: body.observaciones || `Traslado ${origen.nombre} → ${destino.nombre}`,
      fecha_creacion: now(),
      fecha_envio: null,
      fecha_recepcion: null,
    };
    db.transferencias.unshift(trf);
    logAudit(db, req, usuario, { modulo: 'Transferencias', accion: 'Crear', descripcion: `Creó transferencia ${trf.folio} (${origen.nombre} → ${destino.nombre})`, registro_id: trf._id });
    saveDb();
    sse.broadcast('transfer', { accion: 'created', transferencia: trf });
    return send(res, 201, { mensaje: 'Transferencia registrada correctamente', transferencia: trf });
  }

  m = match(/^\/inventario\/transferencias\/([^/]+)\/(enviar|recibir|cancelar)$/);
  if (req.method === 'PATCH' && m) {
    const trf = db.transferencias.find((t) => t._id === m[1]);
    if (!trf) return send(res, 404, { mensaje: 'Transferencia no encontrada' });
    const accion = m[2];
    const origen = db.sucursales.find((s) => s._id === trf.sucursal_origen_id);
    const destino = db.sucursales.find((s) => s._id === trf.sucursal_destino_id);

    if (accion === 'enviar') {
      if (trf.estado !== 'pendiente') return send(res, 409, { mensaje: 'Solo se pueden enviar transferencias en estado pendiente' });
      // Validar existencias antes de descontar
      for (const item of trf.productos) {
        const inv = ensureInventoryRow(db, item.producto_id, trf.sucursal_origen_id);
        if (inv.existencia < item.cantidad) {
          return send(res, 409, { mensaje: `Existencia insuficiente de ${item.nombre} en ${origen?.nombre} (hay ${inv.existencia}, se requieren ${item.cantidad})` });
        }
      }
      for (const item of trf.productos) {
        applyStockMovement(db, req, usuario, {
          producto_id: item.producto_id,
          sucursal_id: trf.sucursal_origen_id,
          tipo: 'salida',
          cantidad: item.cantidad,
          motivo: `Envío transferencia ${trf.folio} hacia ${destino?.nombre}`,
          observaciones: trf.observaciones,
          origen: 'web',
          referencia_id: trf._id,
        });
      }
      trf.estado = 'enviada';
      trf.fecha_envio = now();
      saveDb();
      sse.broadcast('transfer', { accion: 'sent', transferencia: trf });
      return send(res, 200, { mensaje: `Transferencia ${trf.folio} despachada desde ${origen?.nombre}`, transferencia: trf });
    }

    if (accion === 'recibir') {
      if (trf.estado !== 'enviada') return send(res, 409, { mensaje: 'Solo se pueden recibir transferencias que ya fueron enviadas' });
      for (const item of trf.productos) {
        applyStockMovement(db, req, usuario, {
          producto_id: item.producto_id,
          sucursal_id: trf.sucursal_destino_id,
          tipo: 'entrada',
          cantidad: item.cantidad,
          motivo: `Recepción transferencia ${trf.folio} desde ${origen?.nombre}`,
          observaciones: trf.observaciones,
          origen: 'web',
          referencia_id: trf._id,
        });
      }
      trf.estado = 'recibida';
      trf.fecha_recepcion = now();
      saveDb();
      sse.broadcast('transfer', { accion: 'received', transferencia: trf });
      return send(res, 200, { mensaje: `Transferencia ${trf.folio} recibida en ${destino?.nombre}`, transferencia: trf });
    }

    if (accion === 'cancelar') {
      if (trf.estado === 'recibida' || trf.estado === 'cancelada') {
        return send(res, 409, { mensaje: 'No se puede cancelar esta transferencia' });
      }
      // Si ya se había enviado, regresar stock a sucursal origen
      if (trf.estado === 'enviada') {
        for (const item of trf.productos) {
          applyStockMovement(db, req, usuario, {
            producto_id: item.producto_id,
            sucursal_id: trf.sucursal_origen_id,
            tipo: 'entrada',
            cantidad: item.cantidad,
            motivo: `Cancelación transferencia ${trf.folio} (reintegro)`,
            origen: 'web',
            referencia_id: trf._id,
          });
        }
      }
      trf.estado = 'cancelada';
      saveDb();
      sse.broadcast('transfer', { accion: 'cancelled', transferencia: trf });
      return send(res, 200, { mensaje: `Transferencia ${trf.folio} cancelada`, transferencia: trf });
    }
  }

  m = match(/^\/inventario\/([^/]+)$/);
  if (req.method === 'GET' && m) {
    const sucursalId = q.get('sucursal_id') || usuario.sucursal_id;
    const inv = db.inventario.find((i) => i.producto_id === m[1] && i.sucursal_id === sucursalId);
    if (!inv) return send(res, 404, { mensaje: 'Recurso no encontrado' });
    return send(res, 200, { mensaje: 'Existencias consultadas', inventario: inv });
  }

  // ==================== 8.11 PROVEEDORES ====================
  if (req.method === 'GET' && (route === '/proveedores' || route === '/proveedores/buscar')) {
    const term = (q.get('q') || '').toLowerCase();
    const incluirInactivos = q.get('incluir_inactivos') === 'true';
    const list = db.proveedores
      .filter((p) => incluirInactivos || p.estado !== false)
      .filter((p) => !term || [p.nombre, p.rfc, p.correo, p.contacto].some((v) => String(v || '').toLowerCase().includes(term)))
      .map((p) => ({
        ...p,
        compras_count: db.compras.filter((c) => c.proveedor_id === p._id).length,
      }));
    return send(res, 200, { mensaje: 'Proveedores consultados', proveedores: list });
  }
  if (req.method === 'POST' && route === '/proveedores') {
    const body = await readBody(req);
    if (!body?.nombre) return errorValidation(res, { nombre: ['El nombre del proveedor es obligatorio'] });
    const prov = {
      _id: oid(),
      empresa_id: usuario.empresa_id,
      nombre: String(body.nombre).trim(),
      rfc: String(body.rfc || '').trim().toUpperCase(),
      correo: body.correo || '',
      telefono: body.telefono || '',
      direccion: body.direccion || '',
      contacto: body.contacto || '',
      estado: true,
      fecha_creacion: now(),
      fecha_actualizacion: now(),
    };
    db.proveedores.unshift(prov);
    logAudit(db, req, usuario, { modulo: 'Proveedores', accion: 'Registrar', descripcion: `Registró proveedor ${prov.nombre}`, registro_id: prov._id });
    saveDb();
    return send(res, 201, { mensaje: 'Proveedor registrado', proveedor: prov });
  }
  m = match(/^\/proveedores\/([^/]+)$/);
  if (req.method === 'PATCH' && m) {
    const prov = db.proveedores.find((p) => p._id === m[1]);
    if (!prov) return send(res, 404, { mensaje: 'Proveedor no encontrado' });
    const body = await readBody(req);
    if (body === null) return send(res, 400, { mensaje: 'JSON inválido' });
    if (body.nombre !== undefined && !String(body.nombre).trim()) {
      return errorValidation(res, { nombre: ['El nombre del proveedor es obligatorio'] });
    }
    ['nombre', 'rfc', 'correo', 'telefono', 'direccion', 'contacto', 'estado'].forEach((k) => {
      if (body[k] !== undefined) prov[k] = typeof body[k] === 'string' ? body[k].trim() : body[k];
    });
    if (body.rfc !== undefined) prov.rfc = String(prov.rfc || '').toUpperCase();
    prov.fecha_actualizacion = now();
    logAudit(db, req, usuario, { modulo: 'Proveedores', accion: 'Actualizar', descripcion: `Actualizó proveedor ${prov.nombre}`, registro_id: prov._id });
    saveDb();
    return send(res, 200, { mensaje: 'Proveedor actualizado', proveedor: prov });
  }
  if (req.method === 'DELETE' && m) {
    const prov = db.proveedores.find((p) => p._id === m[1]);
    if (!prov) return send(res, 404, { mensaje: 'Proveedor no encontrado' });
    prov.estado = false;
    prov.fecha_actualizacion = now();
    logAudit(db, req, usuario, { modulo: 'Proveedores', accion: 'Dar de baja', descripcion: `Dio de baja al proveedor ${prov.nombre} conservando su historial`, registro_id: prov._id });
    saveDb();
    return send(res, 200, { mensaje: 'Proveedor dado de baja (historial conservado)' });
  }

  // ==================== 8.10 COMPRAS ====================
  if (req.method === 'GET' && (route === '/compras' || route === '/compras/buscar')) {
    const sucursalId = q.get('sucursal_id');
    const list = db.compras
      .filter((c) => !sucursalId || c.sucursal_id === sucursalId)
      .map((c) => ({
        ...c,
        proveedor_nombre: db.proveedores.find((p) => p._id === c.proveedor_id)?.nombre || 'Proveedor',
        sucursal_nombre: db.sucursales.find((s) => s._id === c.sucursal_id)?.nombre || 'Sucursal',
      }));
    return send(res, 200, { mensaje: 'Compras consultadas', compras: list });
  }

  if (req.method === 'POST' && route === '/compras') {
    const body = await readBody(req);
    const prov = db.proveedores.find((p) => p._id === body?.proveedor_id);
    const suc = db.sucursales.find((s) => s._id === body?.sucursal_id);
    const items = Array.isArray(body?.productos) ? body.productos.filter((x) => x.producto_id && Number(x.cantidad) > 0) : [];
    if (!prov || !suc || !items.length) {
      return errorValidation(res, { compras: ['Proveedor, sucursal y al menos un producto son obligatorios'] });
    }
    const detallados = items.map((it) => {
      const p = db.productos.find((x) => x._id === it.producto_id);
      const qty = Number(it.cantidad);
      const cu = Number(it.costo_unitario ?? p?.costo ?? 0);
      return { producto_id: it.producto_id, nombre: p?.nombre || 'Producto', cantidad: qty, costo_unitario: cu, subtotal: Number((qty * cu).toFixed(2)) };
    });
    const total = Number(detallados.reduce((a, x) => a + x.subtotal, 0).toFixed(2));
    const recibirAhora = Boolean(body.recibir_inmediatamente);
    const compra = {
      _id: oid(),
      folio: nextFolio('OC', db.compras),
      empresa_id: usuario.empresa_id,
      sucursal_id: suc._id,
      proveedor_id: prov._id,
      usuario_id: usuario._id,
      productos: detallados,
      total,
      estado: recibirAhora ? 'recibida' : 'pendiente',
      observaciones: body.observaciones || '',
      fecha_compra: now(),
      fecha_creacion: now(),
    };
    db.compras.unshift(compra);
    if (recibirAhora) {
      detallados.forEach((it) => {
        applyStockMovement(db, req, usuario, {
          producto_id: it.producto_id,
          sucursal_id: suc._id,
          tipo: 'entrada',
          cantidad: it.cantidad,
          motivo: `Recepción compra ${compra.folio}`,
          origen: 'web',
          referencia_id: compra._id,
        });
      });
    }
    logAudit(db, req, usuario, { modulo: 'Compras', accion: 'Registrar', descripcion: `Registró compra ${compra.folio} por $${total.toFixed(2)}`, registro_id: compra._id });
    saveDb();
    sse.broadcast('purchase', { compra });
    return send(res, 201, { mensaje: 'Compra registrada correctamente', compra });
  }

  m = match(/^\/compras\/([^/]+)\/(recibir|cancelar)$/);
  if (req.method === 'PATCH' && m) {
    const compra = db.compras.find((c) => c._id === m[1]);
    if (!compra) return send(res, 404, { mensaje: 'Compra no encontrada' });
    if (m[2] === 'recibir') {
      if (compra.estado !== 'pendiente') return send(res, 409, { mensaje: 'Solo se pueden recibir compras pendientes' });
      compra.estado = 'recibida';
      compra.productos.forEach((it) => {
        applyStockMovement(db, req, usuario, {
          producto_id: it.producto_id,
          sucursal_id: compra.sucursal_id,
          tipo: 'entrada',
          cantidad: it.cantidad,
          motivo: `Recepción de orden de compra ${compra.folio}`,
          origen: 'web',
          referencia_id: compra._id,
        });
      });
      saveDb();
      sse.broadcast('purchase', { compra });
      return send(res, 200, { mensaje: `Compra ${compra.folio} recibida e ingresada al inventario`, compra });
    }
    if (m[2] === 'cancelar') {
      if (compra.estado !== 'pendiente') return send(res, 409, { mensaje: 'Solo se pueden cancelar compras pendientes' });
      compra.estado = 'cancelada';
      saveDb();
      sse.broadcast('purchase', { compra });
      return send(res, 200, { mensaje: `Compra ${compra.folio} cancelada`, compra });
    }
  }

  // ==================== 8.12 CLIENTES ====================
  if (req.method === 'GET' && (route === '/clientes' || route === '/clientes/buscar')) {
    const term = (q.get('q') || '').toLowerCase();
    const incluirInactivos = q.get('incluir_inactivos') === 'true';
    const list = db.clientes
      .filter((c) => incluirInactivos || c.estado !== false)
      .filter((c) => !term || [c.nombre, c.apellidos, c.correo, c.rfc].some((v) => String(v || '').toLowerCase().includes(term)))
      .map((c) => ({
        ...c,
        ventas_count: db.ventas.filter((v) => v.cliente_id === c._id).length,
      }));
    return send(res, 200, { mensaje: 'Clientes consultados', clientes: list });
  }
  if (req.method === 'POST' && route === '/clientes') {
    const body = await readBody(req);
    if (!body?.nombre) return errorValidation(res, { nombre: ['El nombre del cliente es obligatorio'] });
    const cli = {
      _id: oid(),
      empresa_id: usuario.empresa_id,
      nombre: String(body.nombre).trim(),
      apellidos: String(body.apellidos || '').trim(),
      correo: body.correo || '',
      telefono: body.telefono || '',
      direccion: body.direccion || '',
      rfc: String(body.rfc || '').trim().toUpperCase(),
      estado: true,
      fecha_creacion: now(),
      fecha_actualizacion: now(),
    };
    db.clientes.unshift(cli);
    logAudit(db, req, usuario, { modulo: 'Clientes', accion: 'Registrar', descripcion: `Registró cliente ${cli.nombre} ${cli.apellidos}`, registro_id: cli._id });
    saveDb();
    return send(res, 201, { mensaje: 'Cliente registrado', cliente: cli });
  }
  m = match(/^\/clientes\/([^/]+)$/);
  if (req.method === 'PATCH' && m) {
    const cli = db.clientes.find((c) => c._id === m[1]);
    if (!cli) return send(res, 404, { mensaje: 'Cliente no encontrado' });
    const body = await readBody(req);
    if (body === null) return send(res, 400, { mensaje: 'JSON inválido' });
    if (body.nombre !== undefined && !String(body.nombre).trim()) {
      return errorValidation(res, { nombre: ['El nombre del cliente es obligatorio'] });
    }
    ['nombre', 'apellidos', 'correo', 'telefono', 'direccion', 'rfc'].forEach((k) => {
      if (body[k] !== undefined) cli[k] = String(body[k] ?? '').trim();
    });
    if (body.rfc !== undefined) cli.rfc = cli.rfc.toUpperCase();
    cli.fecha_actualizacion = now();
    logAudit(db, req, usuario, { modulo: 'Clientes', accion: 'Actualizar', descripcion: `Actualizó cliente ${cli.nombre} ${cli.apellidos}`, registro_id: cli._id });
    saveDb();
    return send(res, 200, { mensaje: 'Cliente actualizado', cliente: cli });
  }
  if (req.method === 'DELETE' && m) {
    const cli = db.clientes.find((c) => c._id === m[1]);
    if (!cli) return send(res, 404, { mensaje: 'Cliente no encontrado' });
    if (cli.rfc === 'XAXX010101000') {
      return send(res, 400, { mensaje: 'El cliente Público General no se puede dar de baja: se usa en las ventas de mostrador.' });
    }
    cli.estado = false;
    cli.fecha_actualizacion = now();
    logAudit(db, req, usuario, { modulo: 'Clientes', accion: 'Dar de baja', descripcion: `Dio de baja al cliente ${cli.nombre} ${cli.apellidos} conservando su historial`, registro_id: cli._id });
    saveDb();
    return send(res, 200, { mensaje: 'Cliente dado de baja (historial conservado)' });
  }

  // ==================== 8.13 VENTAS, TICKETS Y DEVOLUCIONES ====================
  if (req.method === 'GET' && (route === '/ventas' || route === '/ventas/buscar')) {
    const sucursalId = q.get('sucursal_id');
    const list = db.ventas
      .filter((v) => !sucursalId || v.sucursal_id === sucursalId)
      .map((v) => {
        const cli = db.clientes.find((c) => c._id === v.cliente_id);
        const suc = db.sucursales.find((s) => s._id === v.sucursal_id);
        const tck = db.tickets.find((t) => t.venta_id === v._id);
        return {
          ...v,
          cliente_nombre: cli ? `${cli.nombre} ${cli.apellidos || ''}`.trim() : 'Público General',
          sucursal_nombre: suc?.nombre || 'Sucursal',
          ticket_folio: tck?.folio || null,
        };
      });
    return send(res, 200, { mensaje: 'Ventas consultadas', ventas: list });
  }

  if (req.method === 'POST' && route === '/ventas') {
    const body = await readBody(req);
    const suc = db.sucursales.find((s) => s._id === (body?.sucursal_id || usuario.sucursal_id));
    const items = Array.isArray(body?.productos) ? body.productos.filter((x) => x.producto_id && Number(x.cantidad) > 0) : [];
    if (!suc || !items.length) {
      return errorValidation(res, { productos: ['Sucursal y al menos un producto son obligatorios'] });
    }

    // Validar stock suficiente antes de registrar la venta
    for (const it of items) {
      const p = db.productos.find((x) => x._id === it.producto_id);
      const inv = ensureInventoryRow(db, it.producto_id, suc._id);
      if (!p) return errorValidation(res, { producto_id: ['Producto no encontrado'] });
      if (!db.configuracion?.permitir_stock_negativo && inv.existencia < Number(it.cantidad)) {
        return send(res, 409, { mensaje: `Stock insuficiente de ${p.nombre} en ${suc.nombre} (disponible: ${inv.existencia})` });
      }
    }

    const detallados = items.map((it) => {
      const p = db.productos.find((x) => x._id === it.producto_id);
      const qty = Number(it.cantidad);
      const pu = Number(it.precio_unitario ?? it.precio ?? p.precio_venta);
      const desc = Number(it.descuento || 0);
      const sub = Number(Math.max(0, qty * pu - desc).toFixed(2));
      return { producto_id: p._id, nombre: p.nombre, cantidad: qty, precio_unitario: pu, descuento: desc, subtotal: sub };
    });

    const subtotal = Number(detallados.reduce((a, x) => a + x.subtotal, 0).toFixed(2));
    const descTotal = Number(body.descuento_total || 0);
    const ivaPct = Number(db.configuracion?.iva_porcentaje ?? 16) / 100;
    const base = Math.max(0, subtotal - descTotal);
    const impuestos = Number((base * ivaPct).toFixed(2));
    const total = Number((base + impuestos).toFixed(2));

    const venta = {
      _id: oid(),
      folio: nextFolio('VTA', db.ventas),
      empresa_id: usuario.empresa_id,
      sucursal_id: suc._id,
      cliente_id: body.cliente_id || db.clientes[2]?._id || db.clientes[0]?._id || null,
      usuario_id: usuario._id,
      productos: detallados,
      subtotal,
      impuestos,
      descuento_total: descTotal,
      total,
      metodo_pago: body.metodo_pago || 'Efectivo',
      estado: 'completada',
      fecha_venta: now(),
    };
    db.ventas.unshift(venta);

    const ticket = {
      _id: oid(),
      empresa_id: usuario.empresa_id,
      sucursal_id: suc._id,
      venta_id: venta._id,
      folio: nextFolio('TCK', db.tickets),
      contenido: `Comprobante de venta ${venta.folio}`,
      subtotal,
      impuestos,
      descuento: descTotal,
      total,
      fecha_emision: now(),
      formato: 'HTML/PDF',
      archivo_url: `/api/v1/ventas/${venta._id}/ticket`,
    };
    db.tickets.unshift(ticket);

    detallados.forEach((it) => {
      applyStockMovement(db, req, usuario, {
        producto_id: it.producto_id,
        sucursal_id: suc._id,
        tipo: 'salida',
        cantidad: it.cantidad,
        motivo: `Venta ${venta.folio} (${venta.metodo_pago})`,
        origen: 'web',
        referencia_id: venta._id,
      });
    });

    logAudit(db, req, usuario, { modulo: 'Ventas', accion: 'Registrar', descripcion: `Registró venta ${venta.folio} por $${total.toFixed(2)} en ${suc.nombre}`, registro_id: venta._id });
    saveDb();
    sse.broadcast('sale', { venta, ticket });
    return send(res, 201, { mensaje: 'Venta registrada correctamente', venta, ticket });
  }

  m = match(/^\/ventas\/([^/]+)\/ticket$/);
  if (req.method === 'GET' && m) {
    const venta = db.ventas.find((v) => v._id === m[1]);
    if (!venta) return send(res, 404, { mensaje: 'Venta no encontrada' });
    const ticket = db.tickets.find((t) => t.venta_id === venta._id);
    const suc = db.sucursales.find((s) => s._id === venta.sucursal_id);
    const cli = db.clientes.find((c) => c._id === venta.cliente_id);
    return send(res, 200, {
      mensaje: 'Ticket generado',
      ticket,
      venta,
      empresa: db.empresas[0],
      sucursal: suc,
      cliente: cli,
    });
  }

  m = match(/^\/ventas\/([^/]+)\/cancelar$/);
  if (req.method === 'PATCH' && m) {
    const venta = db.ventas.find((v) => v._id === m[1]);
    if (!venta) return send(res, 404, { mensaje: 'Venta no encontrada' });
    if (venta.estado !== 'completada') return send(res, 409, { mensaje: 'La venta ya fue cancelada o devuelta' });
    venta.estado = 'cancelada';
    venta.productos.forEach((it) => {
      applyStockMovement(db, req, usuario, {
        producto_id: it.producto_id,
        sucursal_id: venta.sucursal_id,
        tipo: 'entrada',
        cantidad: it.cantidad,
        motivo: `Cancelación venta ${venta.folio} (reintegro)`,
        origen: 'web',
        referencia_id: venta._id,
      });
    });
    saveDb();
    sse.broadcast('sale', { venta });
    return send(res, 200, { mensaje: `Venta ${venta.folio} cancelada y stock reintegrado`, venta });
  }

  m = match(/^\/ventas\/([^/]+)\/devoluciones$/);
  if (req.method === 'POST' && m) {
    const venta = db.ventas.find((v) => v._id === m[1]);
    if (!venta) return send(res, 404, { mensaje: 'Venta no encontrada' });
    const body = await readBody(req);
    const dev = {
      _id: oid(),
      empresa_id: usuario.empresa_id,
      sucursal_id: venta.sucursal_id,
      venta_id: venta._id,
      cliente_id: venta.cliente_id,
      usuario_id: usuario._id,
      productos: venta.productos.map((p) => ({ producto_id: p.producto_id, cantidad: p.cantidad, motivo: body?.motivo || 'Devolución de cliente' })),
      estado: 'aceptada',
      tipo_reembolso: body?.tipo_reembolso || venta.metodo_pago,
      total: venta.total,
      observaciones: body?.observaciones || 'Producto reincorporado al inventario',
      fecha_devolucion: now(),
    };
    venta.estado = 'devuelta';
    db.devoluciones.unshift(dev);
    if (body?.reincorporar !== false) {
      venta.productos.forEach((it) => {
        applyStockMovement(db, req, usuario, {
          producto_id: it.producto_id,
          sucursal_id: venta.sucursal_id,
          tipo: 'entrada',
          cantidad: it.cantidad,
          motivo: `Devolución de venta ${venta.folio}`,
          origen: 'web',
          referencia_id: dev._id,
        });
      });
    }
    saveDb();
    sse.broadcast('sale', { venta, devolucion: dev });
    return send(res, 201, { mensaje: 'Devolución registrada y stock actualizado', devolucion: dev });
  }

  // ==================== 8.14 NOTIFICACIONES (ALERTAS STOCK BAJO) ====================
  if (req.method === 'GET' && (route === '/notificaciones' || route === '/notificaciones/no-leidas')) {
    const sucursalId = q.get('sucursal_id');
    const soloNoLeidas = route.endsWith('no-leidas');
    const lista = db.notificaciones
      .filter((n) => (n.usuario_id === null || n.usuario_id === usuario._id)
        && (!soloNoLeidas || !n.leida)
        && (!sucursalId || !n.sucursal_id || n.sucursal_id === sucursalId))
      .map((n) => {
        const p = db.productos.find((x) => x._id === n.referencia_id);
        const s = db.sucursales.find((x) => x._id === n.sucursal_id);
        const inv = p && n.sucursal_id ? db.inventario.find((i) => i.producto_id === p._id && i.sucursal_id === n.sucursal_id) : null;
        return inv
          ? { ...n, existencia: inv.existencia, stock_minimo: p.stock_minimo, sucursal_nombre: s?.nombre || n.sucursal_nombre, mensaje: mensajeStock(p, inv.existencia, s) }
          : n;
      });
    return send(res, 200, { mensaje: 'Notificaciones consultadas', notificaciones: lista });
  }

  if (req.method === 'PATCH' && route === '/notificaciones/leer-todas') {
    const sucursalId = q.get('sucursal_id');
    db.notificaciones
      .filter((n) => (n.usuario_id === null || n.usuario_id === usuario._id) && (!sucursalId || n.sucursal_id === sucursalId))
      .forEach((n) => { n.leida = true; });
    saveDb();
    sse.broadcast('alert_resolved', { all: true });
    return send(res, 200, { mensaje: 'Notificaciones marcadas como leídas' });
  }

  m = match(/^\/notificaciones\/([^/]+)\/leer$/);
  if (req.method === 'PATCH' && m) {
    const n = db.notificaciones.find((x) => x._id === m[1]);
    if (!n) return send(res, 404, { mensaje: 'Notificación no encontrada' });
    n.leida = true;
    saveDb();
    sse.broadcast('alert_resolved', { id: n._id });
    return send(res, 200, { mensaje: 'Notificación marcada como leída', notificacion: n });
  }

  // ==================== 8.15 REPORTES ====================
  if (req.method === 'GET' && route === '/reportes/resumen') {
    const sucursalId = q.get('sucursal_id');
    const invFiltrado = db.inventario.filter((i) => !sucursalId || i.sucursal_id === sucursalId);
    let valorCosto = 0;
    let valorVenta = 0;
    let unidadesTotales = 0;
    let alertasBajoStock = 0;

    for (const row of invFiltrado) {
      const p = db.productos.find((x) => x._id === row.producto_id && x.estado !== false);
      if (!p) continue;
      unidadesTotales += Number(row.existencia || 0);
      valorCosto += row.existencia * p.costo;
      valorVenta += row.existencia * p.precio_venta;
      if (row.existencia <= p.stock_minimo) alertasBajoStock++;
    }

    const ventasFiltradas = db.ventas.filter((v) => v.estado === 'completada' && (!sucursalId || v.sucursal_id === sucursalId));
    const comprasFiltradas = db.compras.filter((c) => c.estado === 'recibida' && (!sucursalId || c.sucursal_id === sucursalId));
    const totalVentas = ventasFiltradas.reduce((a, v) => a + v.total, 0);
    const totalCompras = comprasFiltradas.reduce((a, c) => a + c.total, 0);

    const porSucursal = db.sucursales
      .filter((s) => s.estado !== false)
      .map((s) => {
        const rows = db.inventario.filter((i) => i.sucursal_id === s._id);
        const unidades = rows.reduce((a, r) => a + r.existencia, 0);
        const valor = rows.reduce((a, r) => {
          const p = db.productos.find((x) => x._id === r.producto_id);
          return a + (p ? r.existencia * p.costo : 0);
        }, 0);
        const bajos = rows.filter((r) => {
          const p = db.productos.find((x) => x._id === r.producto_id && x.estado !== false);
          return p && r.existencia <= p.stock_minimo;
        }).length;
        return { sucursal_id: s._id, nombre: s.nombre, codigo: s.codigo, unidades, valor: Number(valor.toFixed(2)), alertas: bajos };
      });

    const porCategoria = db.categorias.map((c) => {
      const prods = db.productos.filter((p) => p.categoria_id === c._id && p.estado !== false);
      const unidades = prods.reduce((acc, p) => {
        return acc + invFiltrado.filter((i) => i.producto_id === p._id).reduce((s, r) => s + r.existencia, 0);
      }, 0);
      return { categoria_id: c._id, nombre: c.nombre, productos: prods.length, unidades };
    });

    const movs = db.movimientos.filter((mv) => !sucursalId || mv.sucursal_id === sucursalId);
    const porOrigen = {
      web: movs.filter((mv) => !mv.origen || mv.origen === 'web').length,
      'app-movil': movs.filter((mv) => mv.origen === 'app-movil').length,
      smartwatch: movs.filter((mv) => mv.origen === 'smartwatch').length,
    };

    return send(res, 200, {
      mensaje: 'Resumen ejecutivo consultado',
      resumen: {
        productos_activos: db.productos.filter((p) => p.estado !== false).length,
        sucursales_activas: db.sucursales.filter((s) => s.estado !== false).length,
        unidades_totales: unidadesTotales,
        valor_inventario_costo: Number(valorCosto.toFixed(2)),
        valor_inventario_venta: Number(valorVenta.toFixed(2)),
        alertas_bajo_stock: alertasBajoStock,
        transferencias_en_transito: db.transferencias.filter((t) => t.estado === 'enviada').length,
        transferencias_pendientes: db.transferencias.filter((t) => t.estado === 'pendiente').length,
        total_ventas: Number(totalVentas.toFixed(2)),
        ventas_count: ventasFiltradas.length,
        total_compras: Number(totalCompras.toFixed(2)),
        compras_count: comprasFiltradas.length,
        movimientos_total: movs.length,
        por_sucursal: porSucursal,
        por_categoria: porCategoria,
        por_origen: porOrigen,
      },
    });
  }

  if (req.method === 'GET' && route === '/reportes/exportar') {
    const tipo = q.get('tipo') || 'inventario';
    const sucursalNombre = (id) => db.sucursales.find((s) => s._id === id)?.nombre || '';
    let spec;
    if (tipo === 'movimientos') {
      spec = {
        title: 'Movimientos de inventario',
        sheetName: 'Movimientos',
        columns: [
          { header: 'Fecha', type: 'date' }, { header: 'Tipo' }, { header: 'Origen' }, { header: 'Sucursal' }, { header: 'Producto' },
          { header: 'Cantidad', type: 'int' }, { header: 'Stock anterior', type: 'int' }, { header: 'Stock actual', type: 'int' },
          { header: 'Usuario' }, { header: 'Motivo' },
        ],
        rows: db.movimientos.map((mv) => [mv.fecha, mv.tipo, mv.origen || 'web', mv.sucursal_nombre || sucursalNombre(mv.sucursal_id), mv.producto_nombre, mv.cantidad, mv.stock_anterior, mv.stock_actual, mv.usuario_nombre, mv.motivo]),
      };
    } else if (tipo === 'ventas') {
      spec = {
        title: 'Ventas',
        sheetName: 'Ventas',
        columns: [
          { header: 'Folio' }, { header: 'Fecha', type: 'date' }, { header: 'Sucursal' }, { header: 'Método de pago' },
          { header: 'Subtotal', type: 'money' }, { header: 'Impuestos', type: 'money' }, { header: 'Total', type: 'money' }, { header: 'Estado' },
        ],
        rows: db.ventas.map((v) => [v.folio, v.fecha_venta, sucursalNombre(v.sucursal_id), v.metodo_pago, v.subtotal, v.impuestos, v.total, v.estado]),
      };
    } else if (tipo === 'transferencias') {
      spec = {
        title: 'Transferencias entre sucursales',
        sheetName: 'Transferencias',
        columns: [
          { header: 'Folio' }, { header: 'Origen' }, { header: 'Destino' }, { header: 'Estado' }, { header: 'Productos', width: 50 },
          { header: 'Fecha de creación', type: 'date' }, { header: 'Fecha de recepción', type: 'date' },
        ],
        rows: db.transferencias.map((t) => [t.folio, sucursalNombre(t.sucursal_origen_id), sucursalNombre(t.sucursal_destino_id), t.estado, (t.productos || []).map((p) => `${p.nombre} x${p.cantidad}`).join('; '), t.fecha_creacion, t.fecha_recepcion || '']),
      };
    } else {
      spec = {
        title: 'Inventario por sucursal',
        sheetName: 'Inventario',
        columns: [
          { header: 'Sucursal' }, { header: 'SKU' }, { header: 'Producto' }, { header: 'Existencia', type: 'int' }, { header: 'Stock mínimo', type: 'int' },
          { header: 'Ubicación' }, { header: 'Costo unitario', type: 'money' }, { header: 'Valor total', type: 'money' },
        ],
        rows: db.inventario.map((i) => {
          const p = db.productos.find((x) => x._id === i.producto_id);
          const costo = Number(p?.costo ?? 0);
          return [sucursalNombre(i.sucursal_id), p?.codigo || '', p?.nombre || '', i.existencia, p?.stock_minimo ?? 0, i.ubicacion || '', costo, Number((costo * Number(i.existencia || 0)).toFixed(2))];
        }),
      };
      if (tipo !== 'inventario') return send(res, 400, { mensaje: `Tipo de reporte desconocido: ${tipo}` });
    }
    const xlsx = await buildXlsx(spec);
    return send(res, 200, xlsx, xlsxHeaders(`mi-stock-${tipo}.xlsx`));
  }

  // ==================== 8.16 CONFIGURACIÓN ====================
  if (req.method === 'GET' && route === '/configuracion') {
    return send(res, 200, { mensaje: 'Configuración consultada', configuracion: db.configuracion, empresa: db.empresas[0] });
  }
  if (req.method === 'PATCH' && route === '/configuracion') {
    const body = await readBody(req);
    ['nombre_comercial', 'moneda', 'iva_porcentaje', 'zona_horaria', 'alertas_stock_bajo', 'notificaciones_activas', 'formato_fecha', 'permitir_stock_negativo', 'solo_lectura_movil'].forEach((k) => {
      if (body?.[k] !== undefined) db.configuracion[k] = body[k];
    });
    db.configuracion.fecha_actualizacion = now();
    logAudit(db, req, usuario, { modulo: 'Configuración', accion: 'Editar', descripcion: 'Actualizó preferencias generales del sistema' });
    saveDb();
    sse.broadcast('config', { configuracion: db.configuracion });
    return send(res, 200, { mensaje: 'Configuración guardada en MongoDB', configuracion: db.configuracion });
  }
  if (req.method === 'PATCH' && route === '/configuracion/empresa') {
    const body = await readBody(req);
    const emp = db.empresas[0];
    ['nombre', 'razon_social', 'rfc', 'correo', 'telefono', 'direccion'].forEach((k) => {
      if (body?.[k] !== undefined) emp[k] = body[k];
    });
    emp.fecha_actualizacion = now();
    saveDb();
    return send(res, 200, { mensaje: 'Datos de empresa actualizados', empresa: emp });
  }

  // ==================== 8.17 PLANES Y SUSCRIPCIONES ====================
  if (req.method === 'GET' && route === '/planes') {
    return send(res, 200, { mensaje: 'Planes consultados', planes: db.planes });
  }
  if (req.method === 'GET' && route === '/suscripciones') {
    const sub = db.suscripciones[0];
    const plan = db.planes.find((p) => p._id === sub?.plan_id);
    return send(res, 200, {
      mensaje: 'Suscripciones consultadas',
      suscripciones: db.suscripciones,
      actual: sub ? { ...sub, plan } : null,
      uso: {
        usuarios: db.usuarios.length,
        sucursales: db.sucursales.length,
        productos: db.productos.length,
      },
    });
  }
  if (req.method === 'PATCH' && route === '/suscripciones/cambiar-plan') {
    const body = await readBody(req);
    const plan = db.planes.find((p) => p._id === body?.plan_id);
    if (!plan) return send(res, 404, { mensaje: 'Plan no encontrado' });
    const sub = db.suscripciones[0];
    sub.plan_id = plan._id;
    sub.precio_contratado = plan.precio;
    sub.fecha_actualizacion = now();
    logAudit(db, req, usuario, { modulo: 'Suscripciones', accion: 'Cambiar plan', descripcion: `Actualizó suscripción a ${plan.nombre}` });
    saveDb();
    return send(res, 200, { mensaje: `Plan actualizado a ${plan.nombre}`, suscripcion: { ...sub, plan } });
  }

  // ==================== 8.18 AUDITORÍA ====================
  if (req.method === 'GET' && (route === '/auditoria' || route === '/auditoria/filtrar')) {
    const modulo = q.get('modulo');
    const qText = (q.get('q') || '').toLowerCase();
    const list = db.auditoria.filter((a) => (!modulo || a.modulo === modulo)
      && (!qText || [a.usuario_nombre, a.accion, a.descripcion, a.modulo].some((v) => String(v || '').toLowerCase().includes(qText))));
    return send(res, 200, { mensaje: 'Auditoría consultada', auditoria: list.slice(0, 150) });
  }

  // ==================== 8.19 SESIONES ====================
  if (req.method === 'GET' && route === '/sesiones') {
    const list = db.sesiones.map(({ token: t, ...rest }) => ({ ...rest, es_actual: t === token }));
    return send(res, 200, { mensaje: 'Sesiones consultadas', sesiones: list });
  }
  m = match(/^\/sesiones\/([^/]+)\/cerrar$/);
  if (req.method === 'PATCH' && m) {
    const s = db.sesiones.find((x) => x._id === m[1]);
    if (!s) return send(res, 404, { mensaje: 'Sesión no encontrada' });
    s.activa = false;
    saveDb();
    return send(res, 200, { mensaje: 'Sesión finalizada' });
  }

  // ---- Estado MongoDB, Respaldo JSON e Importación
  if (req.method === 'GET' && route === '/system/mongodb') {
    const status = await getMongoStatus();
    return send(res, 200, { mensaje: 'Estado de MongoDB consultado', mongodb: status });
  }

  if (req.method === 'GET' && route === '/system/backup') {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const exportData = { ...db, sesiones: [] };
    logAudit(db, req, usuario, { modulo: 'Base de Datos', accion: 'Respaldo MongoDB', descripcion: `Descargó respaldo completo JSON de ${db.empresas[0]?.nombre || 'Mi-Stock'}` });
    saveDb();
    return send(res, 200, JSON.stringify(exportData, null, 2), {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="mi-stock-mongodb-${stamp}.json"`,
    });
  }

  if (req.method === 'POST' && route === '/system/import-json') {
    const body = await readBody(req);
    if (!body) return send(res, 400, { mensaje: 'Archivo JSON inválido o demasiado grande' });
    try {
      const result = await importBackupPayload(body);
      logAudit(db, req, usuario, {
        modulo: 'Base de Datos',
        accion: 'Importar JSON',
        descripcion: `Importó respaldo (${result.tipo}) hacia MongoDB`,
        datos_nuevos: result.importados,
      });
      saveDb();
      sse.broadcast('reset', {});
      return send(res, 200, { mensaje: 'Datos importados correctamente en MongoDB', ...result });
    } catch (err) {
      return send(res, 422, { mensaje: err.message });
    }
  }

  // ---- Reset demo data
  if (req.method === 'POST' && route === '/system/reset') {
    const currentSession = { ...sesion };
    await resetDb(currentSession);
    sse.broadcast('reset', {});
    return send(res, 200, { mensaje: 'Datos iniciales restaurados correctamente en MongoDB' });
  }

  return send(res, 404, { mensaje: 'Endpoint no encontrado' });
}

module.exports = { handleApi, getLocalIps };

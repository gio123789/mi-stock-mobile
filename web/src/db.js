'use strict';

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');
const { hashPassword, oid } = require('./auth');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'mistock-db.json');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
const MONGODB_DB = process.env.MONGODB_DB || 'mi_stock';
const EMPRESA_ID = 'e00000000000000000000001';

const ARRAY_COLLECTIONS = [
  'empresas',
  'sucursales',
  'permisos',
  'roles',
  'usuarios',
  'categorias',
  'proveedores',
  'productos',
  'inventario',
  'movimientos',
  'transferencias',
  'conteos',
  'compras',
  'clientes',
  'ventas',
  'tickets',
  'devoluciones',
  'notificaciones',
  'auditoria',
  'planes',
  'suscripciones',
  'sesiones',
];

function hoursAgo(h) {
  return new Date(Date.now() - h * 3600 * 1000).toISOString();
}

function daysAgo(d) {
  return new Date(Date.now() - d * 24 * 3600 * 1000).toISOString();
}

function buildSeedData() {
  const now = new Date().toISOString();

  const empresas = [
    {
      _id: EMPRESA_ID,
      nombre: 'Comercializadora del Centro',
      razon_social: 'Comercializadora del Centro S.A. de C.V.',
      rfc: 'CDC123456ABC',
      correo: 'contacto@comercializadora.com',
      telefono: '3312345678',
      direccion: 'Av. Juárez 123, Zona Centro, Guadalajara, Jalisco, México',
      estado: true,
      fecha_creacion: daysAgo(90),
      fecha_actualizacion: now,
    },
  ];

  const sucursales = [
    {
      _id: 's00000000000000000000001',
      empresa_id: EMPRESA_ID,
      nombre: 'Sucursal Centro',
      codigo: 'SUC-001',
      telefono: '3312345678',
      correo: 'centro@mistock.com',
      direccion: 'Av. Juárez 123, Centro, Guadalajara, Jal.',
      encargado: 'Carlos Ramírez',
      es_matriz: true,
      estado: true,
      fecha_creacion: daysAgo(90),
      fecha_actualizacion: now,
    },
    {
      _id: 's00000000000000000000002',
      empresa_id: EMPRESA_ID,
      nombre: 'Sucursal Norte',
      codigo: 'SUC-002',
      telefono: '3319876543',
      correo: 'norte@mistock.com',
      direccion: 'Blvd. Norte 456, Zapopan, Jal.',
      encargado: 'Laura Méndez',
      es_matriz: false,
      estado: true,
      fecha_creacion: daysAgo(75),
      fecha_actualizacion: now,
    },
    {
      _id: 's00000000000000000000003',
      empresa_id: EMPRESA_ID,
      nombre: 'Sucursal Sur',
      codigo: 'SUC-003',
      telefono: '3315558899',
      correo: 'sur@mistock.com',
      direccion: 'Av. López Mateos Sur 1840, Tlajomulco, Jal.',
      encargado: 'Roberto Silva',
      es_matriz: false,
      estado: true,
      fecha_creacion: daysAgo(60),
      fecha_actualizacion: now,
    },
    {
      _id: 's00000000000000000000004',
      empresa_id: EMPRESA_ID,
      nombre: 'Bodega Central',
      codigo: 'BOD-004',
      telefono: '3314442211',
      correo: 'bodega@mistock.com',
      direccion: 'Parque Industrial El Salto Nave 12, Jalisco',
      encargado: 'Ana Torres',
      es_matriz: false,
      estado: true,
      fecha_creacion: daysAgo(85),
      fecha_actualizacion: now,
    },
  ];

  const permisos = [
    { _id: 'perm00000000000000000001', nombre: 'Consultar productos', codigo: 'productos.consultar', descripcion: 'Ver catálogo de productos y existencias', modulo: 'Productos', accion: 'Consultar', fecha_creacion: daysAgo(90) },
    { _id: 'perm00000000000000000002', nombre: 'Gestionar productos', codigo: 'productos.gestionar', descripcion: 'Crear, editar y desactivar productos (Web)', modulo: 'Productos', accion: 'Editar', fecha_creacion: daysAgo(90) },
    { _id: 'perm00000000000000000003', nombre: 'Movimientos de inventario', codigo: 'inventario.movimientos', descripcion: 'Registrar entradas, salidas y ajustes (Web)', modulo: 'Inventario', accion: 'Registrar', fecha_creacion: daysAgo(90) },
    { _id: 'perm00000000000000000004', nombre: 'Transferencias entre sucursales', codigo: 'inventario.transferencias', descripcion: 'Crear, enviar y recibir transferencias (Web)', modulo: 'Inventario', accion: 'Transferir', fecha_creacion: daysAgo(90) },
    { _id: 'perm00000000000000000005', nombre: 'Conteos físicos', codigo: 'inventario.conteos', descripcion: 'Ejecutar auditorías físicas de inventario (Web)', modulo: 'Inventario', accion: 'Auditar', fecha_creacion: daysAgo(90) },
    { _id: 'perm00000000000000000006', nombre: 'Gestionar compras', codigo: 'compras.gestionar', descripcion: 'Crear y recibir órdenes de compra (Web)', modulo: 'Compras', accion: 'Registrar', fecha_creacion: daysAgo(90) },
    { _id: 'perm00000000000000000007', nombre: 'Gestionar ventas', codigo: 'ventas.gestionar', descripcion: 'Registrar ventas, tickets y devoluciones (Web)', modulo: 'Ventas', accion: 'Registrar', fecha_creacion: daysAgo(90) },
    { _id: 'perm00000000000000000008', nombre: 'Reportes y exportación', codigo: 'reportes.consultar', descripcion: 'Consultar y exportar reportes ejecutivos', modulo: 'Reportes', accion: 'Consultar', fecha_creacion: daysAgo(90) },
    { _id: 'perm00000000000000000009', nombre: 'Administrar usuarios y roles', codigo: 'usuarios.administrar', descripcion: 'Crear cuentas, asignar roles y cerrar sesiones', modulo: 'Usuarios', accion: 'Administrar', fecha_creacion: daysAgo(90) },
    { _id: 'perm00000000000000000010', nombre: 'MongoDB, Auditoría y SaaS', codigo: 'sistema.configurar', descripcion: 'Respaldos MongoDB, bitácora y configuración SaaS', modulo: 'Configuración', accion: 'Administrar', fecha_creacion: daysAgo(90) },
  ];

  const roles = [
    {
      _id: 'r00000000000000000000001',
      empresa_id: EMPRESA_ID,
      nombre: 'Administrador',
      descripcion: 'Control total en la plataforma Web principal (MongoDB): sucursales, inventario, compras, ventas, reportes, auditoría y respaldos.',
      permisos: permisos.map((p) => p._id),
      estado: true,
      fecha_creacion: daysAgo(90),
      fecha_actualizacion: now,
    },
    {
      _id: 'r00000000000000000000002',
      empresa_id: EMPRESA_ID,
      nombre: 'Encargado de Sucursal',
      descripcion: 'Gestión de inventario, transferencias, conteos, compras y ventas de su sucursal desde la plataforma Web.',
      permisos: permisos.slice(0, 8).map((p) => p._id),
      estado: true,
      fecha_creacion: daysAgo(90),
      fecha_actualizacion: now,
    },
    {
      _id: 'r00000000000000000000003',
      empresa_id: EMPRESA_ID,
      nombre: 'Operario (Solo Consulta Móvil/Reloj)',
      descripcion: 'Consulta en tiempo real de stock, códigos de barras, kardex, historial y alertas en la app móvil Android y smartwatch Wear OS.',
      permisos: ['perm00000000000000000001', 'perm00000000000000000008'],
      estado: true,
      fecha_creacion: daysAgo(90),
      fecha_actualizacion: now,
    },
  ];

  const usuarios = [
    {
      _id: 'u00000000000000000000001',
      nombre: 'Juan',
      apellidos: 'Pérez López',
      correo: 'operario@mistock.com',
      password: hashPassword('MiPassword123'),
      empresa_id: EMPRESA_ID,
      sucursal_id: 's00000000000000000000001',
      rol_id: 'r00000000000000000000003',
      rol: 'operario',
      estado: true,
      fecha_creacion: daysAgo(80),
      fecha_actualizacion: now,
    },
    {
      _id: 'u00000000000000000000002',
      nombre: 'Giovanny',
      apellidos: 'Ramírez Huerta',
      correo: 'admin@mistock.com',
      password: hashPassword('Admin123'),
      empresa_id: EMPRESA_ID,
      sucursal_id: 's00000000000000000000001',
      rol_id: 'r00000000000000000000001',
      rol: 'administrador',
      estado: true,
      fecha_creacion: daysAgo(90),
      fecha_actualizacion: now,
    },
    {
      _id: 'u00000000000000000000003',
      nombre: 'Laura',
      apellidos: 'Méndez García',
      correo: 'encargado@mistock.com',
      password: hashPassword('MiPassword123'),
      empresa_id: EMPRESA_ID,
      sucursal_id: 's00000000000000000000002',
      rol_id: 'r00000000000000000000002',
      rol: 'encargado',
      estado: true,
      fecha_creacion: daysAgo(70),
      fecha_actualizacion: now,
    },
    {
      _id: 'u00000000000000000000004',
      nombre: 'Ana',
      apellidos: 'Torres Vega',
      correo: 'bodega@mistock.com',
      password: hashPassword('MiPassword123'),
      empresa_id: EMPRESA_ID,
      sucursal_id: 's00000000000000000000004',
      rol_id: 'r00000000000000000000002',
      rol: 'encargado',
      estado: true,
      fecha_creacion: daysAgo(65),
      fecha_actualizacion: now,
    },
  ];

  const categorias = [
    { _id: 'c00000000000000000000001', empresa_id: EMPRESA_ID, nombre: 'Electrónica', descripcion: 'Periféricos, cables y accesorios electrónicos', estado: true, fecha_creacion: daysAgo(90), fecha_actualizacion: now },
    { _id: 'c00000000000000000000002', empresa_id: EMPRESA_ID, nombre: 'Papelería', descripcion: 'Artículos de oficina, cuadernos y escritura', estado: true, fecha_creacion: daysAgo(90), fecha_actualizacion: now },
    { _id: 'c00000000000000000000003', empresa_id: EMPRESA_ID, nombre: 'Cómputo', descripcion: 'Hardware, almacenamiento y redes', estado: true, fecha_creacion: daysAgo(85), fecha_actualizacion: now },
    { _id: 'c00000000000000000000004', empresa_id: EMPRESA_ID, nombre: 'Ferretería', descripcion: 'Herramientas manuales e insumos técnicos', estado: true, fecha_creacion: daysAgo(80), fecha_actualizacion: now },
    { _id: 'c00000000000000000000005', empresa_id: EMPRESA_ID, nombre: 'Consumibles', descripcion: 'Etiquetas térmicas, tintas y empaques', estado: true, fecha_creacion: daysAgo(70), fecha_actualizacion: now },
  ];

  const proveedores = [
    {
      _id: 'prov00000000000000000001',
      empresa_id: EMPRESA_ID,
      nombre: 'Distribuidora Tecnológica de Occidente',
      rfc: 'DTO980412KL9',
      correo: 'ventas@dto-tech.mx',
      telefono: '3336124500',
      direccion: 'Av. Vallarta 2440, Guadalajara, Jal.',
      contacto: 'Ing. Marcos Delgado',
      estado: true,
      fecha_creacion: daysAgo(88),
      fecha_actualizacion: now,
    },
    {
      _id: 'prov00000000000000000002',
      empresa_id: EMPRESA_ID,
      nombre: 'Papelera Mayorista Jalisco S.A.',
      rfc: 'PMJ050920RT4',
      correo: 'pedidos@papelerajalisco.com',
      telefono: '3338109200',
      direccion: 'Calz. Independencia Sur 890, Guadalajara, Jal.',
      contacto: 'Lic. Patricia Herrera',
      estado: true,
      fecha_creacion: daysAgo(82),
      fecha_actualizacion: now,
    },
    {
      _id: 'prov00000000000000000003',
      empresa_id: EMPRESA_ID,
      nombre: 'Suministros Industriales del Bajío',
      rfc: 'SIB110218MN2',
      correo: 'atencion@sibajio.mx',
      telefono: '3331207788',
      direccion: 'Periférico Sur 5100, Tlaquepaque, Jal.',
      contacto: 'Fernando Castañeda',
      estado: true,
      fecha_creacion: daysAgo(65),
      fecha_actualizacion: now,
    },
  ];

  const productos = [
    { _id: 'p00000000000000000000001', empresa_id: EMPRESA_ID, categoria_id: 'c00000000000000000000001', proveedor_id: 'prov00000000000000000001', nombre: 'Teclado inalámbrico', descripcion: 'Teclado inalámbrico USB 2.4 GHz ergonómico', codigo: 'TEC-001', codigo_barras: '7501234567890', precio_venta: 450, costo: 300, unidad_medida: 'Pieza', stock_minimo: 5, estado: true, fecha_creacion: daysAgo(80), fecha_actualizacion: now },
    { _id: 'p00000000000000000000002', empresa_id: EMPRESA_ID, categoria_id: 'c00000000000000000000001', proveedor_id: 'prov00000000000000000001', nombre: 'Mouse inalámbrico', descripcion: 'Mouse óptico 2.4 GHz 1600 DPI', codigo: 'MOU-001', codigo_barras: '7501234567891', precio_venta: 180, costo: 110, unidad_medida: 'Pieza', stock_minimo: 5, estado: true, fecha_creacion: daysAgo(80), fecha_actualizacion: now },
    { _id: 'p00000000000000000000003', empresa_id: EMPRESA_ID, categoria_id: 'c00000000000000000000001', proveedor_id: 'prov00000000000000000001', nombre: 'Cable HDMI 2 m', descripcion: 'Cable HDMI 2.0 alta velocidad 4K', codigo: 'HDM-002', codigo_barras: '7501234567892', precio_venta: 120, costo: 60, unidad_medida: 'Pieza', stock_minimo: 10, estado: true, fecha_creacion: daysAgo(80), fecha_actualizacion: now },
    { _id: 'p00000000000000000000004', empresa_id: EMPRESA_ID, categoria_id: 'c00000000000000000000002', proveedor_id: 'prov00000000000000000002', nombre: 'Cuaderno profesional', descripcion: 'Cuaderno profesional 100 hojas raya pasta dura', codigo: 'CUA-100', codigo_barras: '7501234567893', precio_venta: 45, costo: 25, unidad_medida: 'Pieza', stock_minimo: 20, estado: true, fecha_creacion: daysAgo(80), fecha_actualizacion: now },
    { _id: 'p00000000000000000000005', empresa_id: EMPRESA_ID, categoria_id: 'c00000000000000000000002', proveedor_id: 'prov00000000000000000002', nombre: 'Bolígrafo azul (caja)', descripcion: 'Caja con 12 piezas punto mediano', codigo: 'BOL-012', codigo_barras: '7501234567894', precio_venta: 60, costo: 35, unidad_medida: 'Caja', stock_minimo: 8, estado: true, fecha_creacion: daysAgo(80), fecha_actualizacion: now },
    { _id: 'p00000000000000000000006', empresa_id: EMPRESA_ID, categoria_id: 'c00000000000000000000003', proveedor_id: 'prov00000000000000000001', nombre: 'SSD NVMe 1 TB', descripcion: 'Unidad de estado sólido M.2 PCIe Gen4', codigo: 'SSD-1TB', codigo_barras: '7501234567895', precio_venta: 1490, costo: 980, unidad_medida: 'Pieza', stock_minimo: 6, estado: true, fecha_creacion: daysAgo(60), fecha_actualizacion: now },
    { _id: 'p00000000000000000000007', empresa_id: EMPRESA_ID, categoria_id: 'c00000000000000000000003', proveedor_id: 'prov00000000000000000001', nombre: 'Router Wi-Fi 6 Dual Band', descripcion: 'Enrutador AX1800 4 antenas Gigabit', codigo: 'RTR-AX6', codigo_barras: '7501234567896', precio_venta: 1250, costo: 820, unidad_medida: 'Pieza', stock_minimo: 4, estado: true, fecha_creacion: daysAgo(55), fecha_actualizacion: now },
    { _id: 'p00000000000000000000008', empresa_id: EMPRESA_ID, categoria_id: 'c00000000000000000000005', proveedor_id: 'prov00000000000000000002', nombre: 'Rollo etiquetas térmicas 50x25', descripcion: 'Rollo con 1000 etiquetas autoadheribles para código de barras', codigo: 'ETQ-050', codigo_barras: '7501234567897', precio_venta: 135, costo: 75, unidad_medida: 'Rollo', stock_minimo: 12, estado: true, fecha_creacion: daysAgo(50), fecha_actualizacion: now },
    { _id: 'p00000000000000000000009', empresa_id: EMPRESA_ID, categoria_id: 'c00000000000000000000004', proveedor_id: 'prov00000000000000000003', nombre: 'Kit destornilladores precisión', descripcion: 'Estuche magnético con 32 puntas para electrónica', codigo: 'HER-032', codigo_barras: '7501234567898', precio_venta: 295, costo: 170, unidad_medida: 'Kit', stock_minimo: 6, estado: true, fecha_creacion: daysAgo(45), fecha_actualizacion: now },
    { _id: 'p00000000000000000000010', empresa_id: EMPRESA_ID, categoria_id: 'c00000000000000000000005', proveedor_id: 'prov00000000000000000002', nombre: 'Resma papel bond carta', descripcion: 'Paquete con 500 hojas 75 g/m² alta blancura', codigo: 'PAP-500', codigo_barras: '7501234567899', precio_venta: 115, costo: 78, unidad_medida: 'Paquete', stock_minimo: 15, estado: true, fecha_creacion: daysAgo(40), fecha_actualizacion: now },
    { _id: 'p00000000000000000000011', empresa_id: EMPRESA_ID, categoria_id: 'c00000000000000000000001', proveedor_id: 'prov00000000000000000001', nombre: 'Lector código de barras USB', descripcion: 'Escáner láser 1D/2D plug & play con base', codigo: 'ESC-2D1', codigo_barras: '7501234567900', precio_venta: 890, costo: 540, unidad_medida: 'Pieza', stock_minimo: 4, estado: true, fecha_creacion: daysAgo(35), fecha_actualizacion: now },
    { _id: 'p00000000000000000000012', empresa_id: EMPRESA_ID, categoria_id: 'c00000000000000000000004', proveedor_id: 'prov00000000000000000003', nombre: 'Cinta canela empaque 48mm', descripcion: 'Cinta adhesiva industrial de 150 metros', codigo: 'CIN-150', codigo_barras: '7501234567901', precio_venta: 42, costo: 22, unidad_medida: 'Rollo', stock_minimo: 25, estado: true, fecha_creacion: daysAgo(30), fecha_actualizacion: now },
  ];

  const seedMatrix = {
    p00000000000000000000001: [12, 30, 9, 65],
    p00000000000000000000002: [3, 15, 11, 48],
    p00000000000000000000003: [25, 4, 18, 90],
    p00000000000000000000004: [40, 18, 22, 120],
    p00000000000000000000005: [6, 22, 14, 75],
    p00000000000000000000006: [8, 12, 3, 35],
    p00000000000000000000007: [5, 7, 2, 24],
    p00000000000000000000008: [16, 9, 20, 110],
    p00000000000000000000009: [9, 11, 8, 40],
    p00000000000000000000010: [24, 30, 12, 150],
    p00000000000000000000011: [6, 5, 4, 18],
    p00000000000000000000012: [38, 42, 19, 180],
  };

  const inventario = [];
  productos.forEach((p, idx) => {
    const row = seedMatrix[p._id];
    sucursales.forEach((s, sIdx) => {
      inventario.push({
        _id: `inv_${p._id.slice(-4)}_${s._id.slice(-4)}`,
        empresa_id: EMPRESA_ID,
        sucursal_id: s._id,
        producto_id: p._id,
        existencia: row[sIdx],
        cantidad_reservada: sIdx === 3 && idx < 3 ? 4 : 0,
        ubicacion: `Pasillo ${String.fromCharCode(65 + sIdx)}${(idx % 3) + 1} · Estante ${String(idx + 1).padStart(2, '0')}`,
        fecha_actualizacion: hoursAgo(idx + sIdx + 1),
      });
    });
  });

  const movimientos = [
    {
      _id: oid(),
      empresa_id: EMPRESA_ID,
      sucursal_id: 's00000000000000000000001',
      sucursal_nombre: 'Sucursal Centro',
      producto_id: 'p00000000000000000000002',
      producto_nombre: 'Mouse inalámbrico',
      usuario_id: 'u00000000000000000000002',
      usuario_nombre: 'Giovanny Ramírez Huerta',
      tipo: 'salida',
      cantidad: 4,
      motivo: 'Despacho mostrador Sucursal Centro',
      observaciones: 'Registrado desde Plataforma Web principal',
      origen: 'web',
      referencia_id: null,
      stock_anterior: 7,
      stock_actual: 3,
      fecha: hoursAgo(1.5),
    },
    {
      _id: oid(),
      empresa_id: EMPRESA_ID,
      sucursal_id: 's00000000000000000000001',
      sucursal_nombre: 'Sucursal Centro',
      producto_id: 'p00000000000000000000001',
      producto_nombre: 'Teclado inalámbrico',
      usuario_id: 'u00000000000000000000002',
      usuario_nombre: 'Giovanny Ramírez Huerta',
      tipo: 'entrada',
      cantidad: 5,
      motivo: 'Reposición de anaquel en almacén',
      observaciones: 'Visible al instante en App Móvil y Smartwatch',
      origen: 'web',
      referencia_id: null,
      stock_anterior: 7,
      stock_actual: 12,
      fecha: hoursAgo(3),
    },
    {
      _id: oid(),
      empresa_id: EMPRESA_ID,
      sucursal_id: 's00000000000000000000002',
      sucursal_nombre: 'Sucursal Norte',
      producto_id: 'p00000000000000000000003',
      producto_nombre: 'Cable HDMI 2 m',
      usuario_id: 'u00000000000000000000003',
      usuario_nombre: 'Laura Méndez García',
      tipo: 'salida',
      cantidad: 8,
      motivo: 'Pedido empresarial sucursal Norte',
      observaciones: 'Generó alerta automática de stock bajo',
      origen: 'web',
      referencia_id: null,
      stock_anterior: 12,
      stock_actual: 4,
      fecha: hoursAgo(5),
    },
    {
      _id: oid(),
      empresa_id: EMPRESA_ID,
      sucursal_id: 's00000000000000000000004',
      sucursal_nombre: 'Bodega Central',
      producto_id: 'p00000000000000000000006',
      producto_nombre: 'SSD NVMe 1 TB',
      usuario_id: 'u00000000000000000000002',
      usuario_nombre: 'Giovanny Ramírez Huerta',
      tipo: 'entrada',
      cantidad: 20,
      motivo: 'Recepción de orden de compra OC-0001',
      observaciones: 'Lote verificado en Bodega Central',
      origen: 'web',
      referencia_id: 'comp00000000000000000001',
      stock_anterior: 15,
      stock_actual: 35,
      fecha: hoursAgo(12),
    },
    {
      _id: oid(),
      empresa_id: EMPRESA_ID,
      sucursal_id: 's00000000000000000000003',
      sucursal_nombre: 'Sucursal Sur',
      producto_id: 'p00000000000000000000007',
      producto_nombre: 'Router Wi-Fi 6 Dual Band',
      usuario_id: 'u00000000000000000000002',
      usuario_nombre: 'Giovanny Ramírez Huerta',
      tipo: 'salida',
      cantidad: 3,
      motivo: 'Venta VTA-0002',
      observaciones: 'Entrega en mostrador Sucursal Sur',
      origen: 'web',
      referencia_id: 'vta00000000000000000002',
      stock_anterior: 5,
      stock_actual: 2,
      fecha: hoursAgo(22),
    },
    {
      _id: oid(),
      empresa_id: EMPRESA_ID,
      sucursal_id: 's00000000000000000000001',
      sucursal_nombre: 'Sucursal Centro',
      producto_id: 'p00000000000000000000004',
      producto_nombre: 'Cuaderno profesional',
      usuario_id: 'u00000000000000000000004',
      usuario_nombre: 'Ana Torres Vega',
      tipo: 'transferencia',
      cantidad: 15,
      motivo: 'Recepción transferencia TRF-0001 desde Bodega Central',
      observaciones: 'Abasto semanal',
      origen: 'web',
      referencia_id: 'trf00000000000000000001',
      stock_anterior: 25,
      stock_actual: 40,
      fecha: daysAgo(1),
    },
  ];

  const transferencias = [
    {
      _id: 'trf00000000000000000001',
      folio: 'TRF-0001',
      empresa_id: EMPRESA_ID,
      sucursal_origen_id: 's00000000000000000000004',
      sucursal_destino_id: 's00000000000000000000001',
      usuario_id: 'u00000000000000000000002',
      usuario_nombre: 'Giovanny Ramírez Huerta',
      productos: [{ producto_id: 'p00000000000000000000004', nombre: 'Cuaderno profesional', codigo: 'CUA-100', cantidad: 15 }],
      estado: 'recibida',
      observaciones: 'Abasto semanal de papelería desde Bodega Central',
      fecha_creacion: daysAgo(2),
      fecha_envio: daysAgo(2),
      fecha_recepcion: daysAgo(1),
    },
    {
      _id: 'trf00000000000000000002',
      folio: 'TRF-0002',
      empresa_id: EMPRESA_ID,
      sucursal_origen_id: 's00000000000000000000004',
      sucursal_destino_id: 's00000000000000000000002',
      usuario_id: 'u00000000000000000000004',
      usuario_nombre: 'Ana Torres Vega',
      productos: [
        { producto_id: 'p00000000000000000000003', nombre: 'Cable HDMI 2 m', codigo: 'HDM-002', cantidad: 20 },
        { producto_id: 'p00000000000000000000008', nombre: 'Rollo etiquetas térmicas 50x25', codigo: 'ETQ-050', cantidad: 15 },
      ],
      estado: 'enviada',
      observaciones: 'En tránsito por mensajería interna hacia Sucursal Norte (alerta de stock bajo)',
      fecha_creacion: hoursAgo(6),
      fecha_envio: hoursAgo(4),
      fecha_recepcion: null,
    },
    {
      _id: 'trf00000000000000000003',
      folio: 'TRF-0003',
      empresa_id: EMPRESA_ID,
      sucursal_origen_id: 's00000000000000000000004',
      sucursal_destino_id: 's00000000000000000000001',
      usuario_id: 'u00000000000000000000002',
      usuario_nombre: 'Giovanny Ramírez Huerta',
      productos: [
        { producto_id: 'p00000000000000000000002', nombre: 'Mouse inalámbrico', codigo: 'MOU-001', cantidad: 15 },
        { producto_id: 'p00000000000000000000005', nombre: 'Bolígrafo azul (caja)', codigo: 'BOL-012', cantidad: 10 },
      ],
      estado: 'pendiente',
      observaciones: 'Reposición urgente por alertas en Sucursal Centro',
      fecha_creacion: hoursAgo(1),
      fecha_envio: null,
      fecha_recepcion: null,
    },
  ];

  const conteos = [
    {
      _id: 'cnt00000000000000000001',
      folio: 'CNT-0001',
      empresa_id: EMPRESA_ID,
      sucursal_id: 's00000000000000000000001',
      usuario_id: 'u00000000000000000000002',
      usuario_nombre: 'Giovanny Ramírez Huerta',
      productos: [
        { producto_id: 'p00000000000000000000001', nombre: 'Teclado inalámbrico', existencia_sistema: 12, existencia_fisica: 12, diferencia: 0 },
        { producto_id: 'p00000000000000000000002', nombre: 'Mouse inalámbrico', existencia_sistema: 4, existencia_fisica: 3, diferencia: -1 },
      ],
      estado: 'finalizado',
      observaciones: 'Revisión cíclica de electrónica en Sucursal Centro; se detectó 1 unidad dañada.',
      fecha_inicio: daysAgo(1),
      fecha_finalizacion: daysAgo(1),
    },
  ];

  const compras = [
    {
      _id: 'comp00000000000000000001',
      folio: 'OC-0001',
      empresa_id: EMPRESA_ID,
      sucursal_id: 's00000000000000000000004',
      proveedor_id: 'prov00000000000000000001',
      usuario_id: 'u00000000000000000000002',
      productos: [
        { producto_id: 'p00000000000000000000006', nombre: 'SSD NVMe 1 TB', cantidad: 20, costo_unitario: 980, subtotal: 19600 },
        { producto_id: 'p00000000000000000000001', nombre: 'Teclado inalámbrico', cantidad: 25, costo_unitario: 300, subtotal: 7500 },
      ],
      total: 27100,
      estado: 'recibida',
      observaciones: 'Abastecimiento trimestral de cómputo en Bodega Central',
      fecha_compra: daysAgo(3),
      fecha_creacion: daysAgo(3),
    },
    {
      _id: 'comp00000000000000000002',
      folio: 'OC-0002',
      empresa_id: EMPRESA_ID,
      sucursal_id: 's00000000000000000000002',
      proveedor_id: 'prov00000000000000000002',
      usuario_id: 'u00000000000000000000003',
      productos: [
        { producto_id: 'p00000000000000000000004', nombre: 'Cuaderno profesional', cantidad: 50, costo_unitario: 25, subtotal: 1250 },
        { producto_id: 'p00000000000000000000008', nombre: 'Rollo etiquetas térmicas 50x25', cantidad: 30, costo_unitario: 75, subtotal: 2250 },
      ],
      total: 3500,
      estado: 'pendiente',
      observaciones: 'Pedido en espera de entrega para Sucursal Norte',
      fecha_compra: hoursAgo(8),
      fecha_creacion: hoursAgo(8),
    },
  ];

  const clientes = [
    { _id: 'cli000000000000000000001', empresa_id: EMPRESA_ID, nombre: 'Sofía', apellidos: 'Castellanos Ruiz', correo: 'sofia.castellanos@despacho.mx', telefono: '3314567890', direccion: 'Av. Américas 1450, Guadalajara, Jal.', rfc: 'CARS920514AB1', estado: true, fecha_creacion: daysAgo(60), fecha_actualizacion: now },
    { _id: 'cli000000000000000000002', empresa_id: EMPRESA_ID, nombre: 'Alejandro', apellidos: 'Navarro Paredes', correo: 'compras@colegiohorizonte.edu.mx', telefono: '3318902345', direccion: 'Av. Patria 880, Zapopan, Jal.', rfc: 'CHOR081103DF8', estado: true, fecha_creacion: daysAgo(45), fecha_actualizacion: now },
    { _id: 'cli000000000000000000003', empresa_id: EMPRESA_ID, nombre: 'Público', apellidos: 'General Mostrador', correo: 'mostrador@mistock.com', telefono: '3312345678', direccion: 'Guadalajara, Jalisco', rfc: 'XAXX010101000', estado: true, fecha_creacion: daysAgo(90), fecha_actualizacion: now },
  ];

  const ventas = [
    {
      _id: 'vta00000000000000000001',
      folio: 'VTA-0001',
      empresa_id: EMPRESA_ID,
      sucursal_id: 's00000000000000000000001',
      cliente_id: 'cli000000000000000000001',
      usuario_id: 'u00000000000000000000002',
      productos: [
        { producto_id: 'p00000000000000000000001', nombre: 'Teclado inalámbrico', cantidad: 3, precio_unitario: 450, descuento: 0, subtotal: 1350 },
        { producto_id: 'p00000000000000000000002', nombre: 'Mouse inalámbrico', cantidad: 3, precio_unitario: 180, descuento: 0, subtotal: 540 },
      ],
      subtotal: 1890,
      impuestos: 302.4,
      descuento_total: 0,
      total: 2192.4,
      metodo_pago: 'Tarjeta',
      estado: 'completada',
      fecha_venta: daysAgo(1),
    },
    {
      _id: 'vta00000000000000000002',
      folio: 'VTA-0002',
      empresa_id: EMPRESA_ID,
      sucursal_id: 's00000000000000000000003',
      cliente_id: 'cli000000000000000000002',
      usuario_id: 'u00000000000000000000002',
      productos: [
        { producto_id: 'p00000000000000000000007', nombre: 'Router Wi-Fi 6 Dual Band', cantidad: 3, precio_unitario: 1250, descuento: 0, subtotal: 3750 },
        { producto_id: 'p00000000000000000000003', nombre: 'Cable HDMI 2 m', cantidad: 5, precio_unitario: 120, descuento: 0, subtotal: 600 },
      ],
      subtotal: 4350,
      impuestos: 696,
      descuento_total: 0,
      total: 5046,
      metodo_pago: 'Transferencia',
      estado: 'completada',
      fecha_venta: hoursAgo(22),
    },
  ];

  const tickets = ventas.map((v, i) => ({
    _id: `tck0000000000000000000${i + 1}`,
    empresa_id: EMPRESA_ID,
    sucursal_id: v.sucursal_id,
    venta_id: v._id,
    folio: `TCK-${String(i + 1).padStart(4, '0')}`,
    contenido: `Comprobante digital de venta ${v.folio}`,
    subtotal: v.subtotal,
    impuestos: v.impuestos,
    descuento: v.descuento_total,
    total: v.total,
    fecha_emision: v.fecha_venta,
    formato: 'HTML/PDF',
    archivo_url: `/api/v1/ventas/${v._id}/ticket`,
  }));

  const auditoria = [
    {
      _id: oid(),
      empresa_id: EMPRESA_ID,
      usuario_id: 'u00000000000000000000002',
      usuario_nombre: 'Giovanny Ramírez Huerta',
      modulo: 'Base de Datos',
      accion: 'Conexión MongoDB',
      descripcion: `Inicializó base de datos NoSQL ${MONGODB_DB} con índices únicos (sku, barcode, email, folio)`,
      registro_id: null,
      datos_anteriores: null,
      datos_nuevos: { database: MONGODB_DB },
      direccion_ip: '127.0.0.1',
      fecha: hoursAgo(1),
    },
    {
      _id: oid(),
      empresa_id: EMPRESA_ID,
      usuario_id: 'u00000000000000000000004',
      usuario_nombre: 'Ana Torres Vega',
      modulo: 'Transferencias',
      accion: 'Enviar',
      descripcion: 'Despachó transferencia TRF-0002 desde Bodega Central hacia Sucursal Norte',
      registro_id: 'trf00000000000000000002',
      datos_anteriores: { estado: 'pendiente' },
      datos_nuevos: { estado: 'enviada' },
      direccion_ip: '192.168.1.15',
      fecha: hoursAgo(4),
    },
    {
      _id: oid(),
      empresa_id: EMPRESA_ID,
      usuario_id: 'u00000000000000000000002',
      usuario_nombre: 'Giovanny Ramírez Huerta',
      modulo: 'Compras',
      accion: 'Recibir',
      descripcion: 'Recibió orden OC-0001 por $27,100.00 MXN en Bodega Central',
      registro_id: 'comp00000000000000000001',
      datos_anteriores: { estado: 'pendiente' },
      datos_nuevos: { estado: 'recibida' },
      direccion_ip: '127.0.0.1',
      fecha: hoursAgo(12),
    },
  ];

  const configuracion = {
    _id: 'cfg000000000000000000001',
    empresa_id: EMPRESA_ID,
    nombre_comercial: 'Mi-Stock · Comercializadora del Centro',
    logo: '/assets/logo.svg',
    moneda: 'MXN',
    iva_porcentaje: 16,
    zona_horaria: 'America/Mexico_City',
    alertas_stock_bajo: true,
    notificaciones_activas: true,
    formato_fecha: 'DD/MM/YYYY',
    permitir_stock_negativo: false,
    solo_lectura_movil: false, // Mantiene todas las funciones de mi-stock-mobile (GitHub) activas
    fecha_creacion: daysAgo(90),
    fecha_actualizacion: now,
  };

  const planes = [
    {
      _id: 'plan00000000000000000001',
      nombre: 'Plan Básico',
      descripcion: 'Ideal para comercios con una sola sucursal.',
      precio: 199,
      moneda: 'MXN',
      periodo: 'mensual',
      limite_usuarios: 3,
      limite_sucursales: 1,
      limite_productos: 500,
      funcionalidades: ['Gestión de productos', 'Control de inventario', 'Alertas de stock bajo', 'Reportes básicos'],
      estado: true,
      fecha_creacion: daysAgo(120),
      fecha_actualizacion: now,
    },
    {
      _id: 'plan00000000000000000002',
      nombre: 'Plan Profesional Multi-Sucursal',
      descripcion: 'Plataforma Web principal conectada a MongoDB + App Móvil Android y Smartwatch Wear OS de consulta.',
      precio: 599,
      moneda: 'MXN',
      periodo: 'mensual',
      limite_usuarios: 25,
      limite_sucursales: 20,
      limite_productos: 5000,
      funcionalidades: ['Sucursales interconectadas en MongoDB', 'Transferencias entre sucursales', 'App Móvil + Wear OS en tiempo real', 'Compras, Ventas y Tickets', 'Respaldos MongoDB JSON desde el panel', 'Auditoría y exportación a Excel'],
      estado: true,
      fecha_creacion: daysAgo(120),
      fecha_actualizacion: now,
    },
    {
      _id: 'plan00000000000000000003',
      nombre: 'Plan Empresarial SaaS',
      descripcion: 'Operación ilimitada con MongoDB Atlas dedicado y SLA prioritario.',
      precio: 1499,
      moneda: 'MXN',
      periodo: 'mensual',
      limite_usuarios: 200,
      limite_sucursales: 100,
      limite_productos: 50000,
      funcionalidades: ['Sucursales y usuarios ilimitados', 'Sincronización SSE en vivo', 'Respaldos automáticos en la nube', 'Soporte dedicado 24/7'],
      estado: true,
      fecha_creacion: daysAgo(120),
      fecha_actualizacion: now,
    },
  ];

  const suscripciones = [
    {
      _id: 'sub000000000000000000001',
      empresa_id: EMPRESA_ID,
      plan_id: 'plan00000000000000000002',
      fecha_inicio: daysAgo(20),
      fecha_fin: new Date(Date.now() + 10 * 24 * 3600 * 1000).toISOString(),
      estado: 'activa',
      metodo_pago: 'Tarjeta',
      precio_contratado: 599,
      renovacion_automatica: true,
      fecha_ultimo_pago: daysAgo(20),
      fecha_creacion: daysAgo(20),
      fecha_actualizacion: now,
    },
  ];

  const notificaciones = [];
  for (const inv of inventario) {
    const p = productos.find((x) => x._id === inv.producto_id);
    const s = sucursales.find((x) => x._id === inv.sucursal_id);
    if (p && inv.existencia <= p.stock_minimo) {
      notificaciones.push({
        _id: oid(),
        empresa_id: EMPRESA_ID,
        usuario_id: null,
        tipo: 'inventario',
        titulo: 'Stock bajo',
        mensaje: `${p.nombre} tiene ${inv.existencia} ${p.unidad_medida.toLowerCase()}(s) en ${s ? s.nombre : 'sucursal'}; mínimo ${p.stock_minimo}.`,
        referencia_id: p._id,
        producto_nombre: p.nombre,
        existencia: inv.existencia,
        stock_minimo: p.stock_minimo,
        sucursal_id: inv.sucursal_id,
        sucursal_nombre: s ? s.nombre : null,
        ruta: '/inventario/productos',
        leida: false,
        fecha_creacion: hoursAgo(2),
      });
    }
  }

  return {
    meta: { version: 2, created_at: now, updated_at: now },
    empresas,
    sucursales,
    permisos,
    roles,
    usuarios,
    categorias,
    proveedores,
    productos,
    inventario,
    movimientos,
    transferencias,
    conteos,
    compras,
    clientes,
    ventas,
    tickets,
    devoluciones: [],
    notificaciones,
    auditoria,
    configuracion,
    planes,
    suscripciones,
    sesiones: [],
  };
}

let db = null;
let mongoClient = null;
let mongoDb = null;
let mongoConnected = false;
let mongoError = null;
let syncQueue = Promise.resolve();

function sanitizeUriForDisplay(uri) {
  return String(uri || '').replace(/\/\/([^:]+):([^@]+)@/, '//$1:***@');
}

async function ensureMongoIndexes(mdb) {
  const safeIndex = async (col, spec, opts = {}) => {
    try {
      await mdb.collection(col).createIndex(spec, opts);
    } catch (e) {
      console.warn(`[MongoDB] Índice omitido en ${col}:`, e.message);
    }
  };
  await safeIndex('productos', { codigo: 1 }, { unique: true, sparse: true, name: 'sku_1' });
  await safeIndex('productos', { codigo_barras: 1 }, { unique: true, sparse: true, name: 'barcode_1' });
  await safeIndex('ventas', { folio: 1 }, { unique: true, sparse: true, name: 'reference_1' });
  await safeIndex('usuarios', { correo: 1 }, { unique: true, name: 'email_1' });
  await safeIndex('sesiones', { token: 1 }, { unique: true, sparse: true, name: 'api_token_1' });
  await safeIndex('inventario', { sucursal_id: 1, producto_id: 1 }, { unique: true, name: 'branch_product_1' });
  await safeIndex('movimientos', { fecha: -1 }, { name: 'fecha_desc_1' });
  await safeIndex('auditoria', { fecha: -1 }, { name: 'audit_fecha_desc_1' });
}

async function writeAllToMongo(snapshot) {
  if (!mongoConnected || !mongoDb) return;
  for (const colName of ARRAY_COLLECTIONS) {
    const col = mongoDb.collection(colName);
    const docs = Array.isArray(snapshot[colName]) ? snapshot[colName] : [];
    const ids = docs.map((d) => d._id).filter(Boolean);
    if (docs.length) {
      const ops = docs.map((doc) => ({
        replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true },
      }));
      await col.bulkWrite(ops, { ordered: false });
    }
    await col.deleteMany(ids.length ? { _id: { $nin: ids } } : {});
  }
  if (snapshot.configuracion) {
    await mongoDb.collection('configuracion').replaceOne(
      { _id: snapshot.configuracion._id },
      snapshot.configuracion,
      { upsert: true }
    );
  }
}

async function readAllFromMongo(mdb) {
  const loaded = { meta: { version: 2, updated_at: new Date().toISOString() } };
  for (const colName of ARRAY_COLLECTIONS) {
    const cursor = mdb.collection(colName).find({});
    if (['movimientos', 'auditoria', 'ventas', 'compras', 'transferencias', 'notificaciones', 'sesiones'].includes(colName)) {
      cursor.sort({ fecha: -1, fecha_creacion: -1, fecha_venta: -1, fecha_compra: -1, fecha_inicio: -1 });
    }
    loaded[colName] = await cursor.toArray();
  }
  const cfgDoc = await mdb.collection('configuracion').findOne({});
  loaded.configuracion = cfgDoc || buildSeedData().configuracion;
  if (loaded.configuracion.solo_lectura_movil === undefined) {
    loaded.configuracion.solo_lectura_movil = false;
  }
  return loaded;
}

function writeJsonBackupFile(snapshot) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DB_FILE, JSON.stringify(snapshot, null, 2), 'utf8');
  } catch {
    /* ignore local fallback errors */
  }
}

async function initDb() {
  try {
    const isLocal = /127\.0\.0\.1|localhost/.test(MONGODB_URI);
    mongoClient = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: isLocal ? 3500 : 15000 });
    await mongoClient.connect();
    await mongoClient.db(MONGODB_DB).command({ ping: 1 });
    mongoDb = mongoClient.db(MONGODB_DB);
    mongoConnected = true;
    mongoError = null;
    await ensureMongoIndexes(mongoDb);

    const existingCompanies = await mongoDb.collection('empresas').countDocuments();
    const existingProducts = await mongoDb.collection('productos').countDocuments();

    if (existingCompanies === 0 || existingProducts === 0) {
      db = buildSeedData();
      await writeAllToMongo(db);
      writeJsonBackupFile(db);
      console.log(`[MongoDB] Conectado a ${sanitizeUriForDisplay(MONGODB_URI)}/${MONGODB_DB} (datos iniciales cargados)`);
    } else {
      db = await readAllFromMongo(mongoDb);
      console.log(`[MongoDB] Conectado a ${sanitizeUriForDisplay(MONGODB_URI)}/${MONGODB_DB} (${existingProducts} productos, ${db.sucursales.length} sucursales)`);
    }
    return db;
  } catch (err) {
    mongoConnected = false;
    mongoError = err.message;
    console.warn(`[MongoDB] No disponible (${err.message}). Usando respaldo local JSON en ${DB_FILE}`);
    if (fs.existsSync(DB_FILE)) {
      try {
        db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
        if (db.configuracion && db.configuracion.solo_lectura_movil === undefined) {
          db.configuracion.solo_lectura_movil = true;
        }
        return db;
      } catch { /* fall through */ }
    }
    db = buildSeedData();
    writeJsonBackupFile(db);
    return db;
  }
}

function saveDb() {
  if (!db) return;
  db.meta = { ...(db.meta || {}), version: 2, updated_at: new Date().toISOString() };
  const snapshot = JSON.parse(JSON.stringify(db));
  writeJsonBackupFile(snapshot);
  if (mongoConnected && mongoDb) {
    syncQueue = syncQueue
      .then(() => writeAllToMongo(snapshot))
      .catch((err) => {
        console.error('[MongoDB] Error al sincronizar:', err.message);
      });
  }
}

async function flushDb() {
  await syncQueue;
}

async function resetDb(keepSession = null) {
  db = buildSeedData();
  if (keepSession) db.sesiones.unshift(keepSession);
  saveDb();
  await flushDb();
  return db;
}

async function getMongoStatus() {
  const counts = {};
  for (const colName of ARRAY_COLLECTIONS) {
    counts[colName] = Array.isArray(db?.[colName]) ? db[colName].length : 0;
  }
  let indexes = [];
  if (mongoConnected && mongoDb) {
    for (const colName of ['productos', 'ventas', 'usuarios', 'sesiones', 'inventario']) {
      try {
        const list = await mongoDb.collection(colName).indexes();
        list.forEach((idx) => {
          if (idx.name !== '_id_') {
            indexes.push({ coleccion: colName, nombre: idx.name, campos: Object.keys(idx.key).join(', '), unico: Boolean(idx.unique), sparse: Boolean(idx.sparse) });
          }
        });
      } catch { /* ignore */ }
    }
  }
  return {
    connected: mongoConnected,
    engine: mongoConnected ? 'MongoDB' : 'JSON Local (Fallback)',
    uri: sanitizeUriForDisplay(MONGODB_URI),
    db_name: MONGODB_DB,
    error: mongoError,
    colecciones: counts,
    total_documentos: Object.values(counts).reduce((a, b) => a + b, 0) + 1,
    indices: indexes,
  };
}

/**
 * Importa tanto un respaldo nativo de Mi-Stock Web como el archivo oficial
 * `mi-stock-mongodb-2026-08-17-21-27-11.json` (colecciones Usuarios, Sucursales, Productos, etc.)
 * directamente hacia MongoDB.
 */
async function importBackupPayload(payload) {
  if (!payload || typeof payload !== 'object') throw new Error('Archivo JSON inválido');
  const now = new Date().toISOString();

  // Caso 1: Respaldo nativo de Mi-Stock Web
  if (Array.isArray(payload.productos) && Array.isArray(payload.sucursales)) {
    const activeSessions = db.sesiones.filter((s) => s.activa);
    for (const col of ARRAY_COLLECTIONS) {
      if (Array.isArray(payload[col])) db[col] = payload[col];
    }
    if (payload.configuracion) db.configuracion = payload.configuracion;
    // Conservar sesiones activas actuales para no desconectar al admin
    activeSessions.forEach((s) => {
      if (!db.sesiones.some((x) => x.token === s.token)) db.sesiones.unshift(s);
    });
    saveDb();
    await flushDb();
    return { tipo: 'respaldo_nativo', importados: { productos: db.productos.length, sucursales: db.sucursales.length } };
  }

  // Caso 2: Archivo oficial del reporte MongoDB (mi-stock-mongodb-*.json con claves en español y campos en inglés)
  if (Array.isArray(payload.Productos) || Array.isArray(payload.Sucursales)) {
    let addedCat = 0;
    let addedProv = 0;
    let addedSuc = 0;
    let addedProd = 0;
    let addedCli = 0;

    if (Array.isArray(payload['Categorías'])) {
      for (const c of payload['Categorías'].slice(0, 15)) {
        const id = c.id || c._id || oid();
        if (!db.categorias.some((x) => x._id === id)) {
          db.categorias.push({ _id: id, empresa_id: EMPRESA_ID, nombre: c.name || 'Categoría', descripcion: c.description || '', estado: true, fecha_creacion: c.created_at || now, fecha_actualizacion: now });
          addedCat++;
        }
      }
    }

    if (Array.isArray(payload.Proveedores)) {
      for (const pr of payload.Proveedores.slice(0, 20)) {
        const id = pr.id || pr._id || oid();
        if (!db.proveedores.some((x) => x._id === id)) {
          db.proveedores.push({ _id: id, empresa_id: EMPRESA_ID, nombre: pr.name || 'Proveedor', rfc: pr.code || '', correo: pr.email || '', telefono: pr.phone || '', direccion: (pr.address || '').replace(/\n/g, ', '), contacto: pr.notes ? pr.notes.slice(0, 40) : '', estado: true, fecha_creacion: pr.created_at || now, fecha_actualizacion: now });
          addedProv++;
        }
      }
    }

    if (Array.isArray(payload.Sucursales)) {
      for (const s of payload.Sucursales.slice(0, 8)) {
        const id = s.id || s._id || oid();
        if (!db.sucursales.some((x) => x._id === id)) {
          db.sucursales.push({ _id: id, empresa_id: EMPRESA_ID, nombre: s.name || 'Sucursal', codigo: s.code || `SUC-${db.sucursales.length + 1}`, telefono: s.phone || '', correo: '', direccion: (s.address || '').replace(/\n/g, ', '), encargado: 'Asignado', es_matriz: Boolean(s.is_main), estado: true, fecha_creacion: s.created_at || now, fecha_actualizacion: now });
          addedSuc++;
        }
      }
    }

    if (Array.isArray(payload.Clientes)) {
      for (const cl of payload.Clientes.slice(0, 20)) {
        const id = cl.id || cl._id || oid();
        if (!db.clientes.some((x) => x._id === id)) {
          db.clientes.push({ _id: id, empresa_id: EMPRESA_ID, nombre: cl.name || 'Cliente', apellidos: '', correo: cl.email || '', telefono: cl.phone || '', direccion: (cl.address || '').replace(/\n/g, ', '), rfc: cl.tax_id || '', estado: true, fecha_creacion: cl.created_at || now, fecha_actualizacion: now });
          addedCli++;
        }
      }
    }

    if (Array.isArray(payload.Productos)) {
      for (const p of payload.Productos.slice(0, 30)) {
        const id = p.id || p._id || oid();
        const sku = String(p.sku || `SKU-${id.slice(-5)}`).toUpperCase();
        const barcode = String(p.barcode || `750${id.slice(-10)}`);
        if (!db.productos.some((x) => x._id === id || x.codigo === sku || x.codigo_barras === barcode)) {
          db.productos.push({
            _id: id,
            empresa_id: EMPRESA_ID,
            categoria_id: db.categorias.some((c) => c._id === p.category_id) ? p.category_id : db.categorias[0]._id,
            proveedor_id: db.proveedores.some((pr) => pr._id === p.supplier_id) ? p.supplier_id : db.proveedores[0]._id,
            nombre: p.name || sku,
            descripcion: p.description || '',
            codigo: sku,
            codigo_barras: barcode,
            precio_venta: Number(p.price || 50),
            costo: Number(p.cost || 30),
            unidad_medida: p.unit === 'pcs' ? 'Pieza' : (p.unit || 'Pieza'),
            stock_minimo: 5,
            estado: true,
            fecha_creacion: p.created_at || now,
            fecha_actualizacion: now,
          });
          // Crear stock inicial en sucursales
          db.sucursales.forEach((s, idx) => {
            db.inventario.push({
              _id: `inv_${id.slice(-6)}_${s._id.slice(-4)}`,
              empresa_id: EMPRESA_ID,
              sucursal_id: s._id,
              producto_id: id,
              existencia: ((idx + 1) * 7) % 28 + 3,
              cantidad_reservada: 0,
              ubicacion: `Pasillo M${idx + 1} · Rack 01`,
              fecha_actualizacion: now,
            });
          });
          addedProd++;
        }
      }
    }

    saveDb();
    await flushDb();
    return {
      tipo: 'dump_oficial_mongodb',
      importados: { categorias: addedCat, proveedores: addedProv, sucursales: addedSuc, clientes: addedCli, productos: addedProd },
    };
  }

  throw new Error('Formato JSON no reconocido. Usa un respaldo de Mi-Stock o mi-stock-mongodb-*.json.');
}

function getDb() {
  if (!db) {
    db = buildSeedData();
  }
  return db;
}

module.exports = {
  initDb,
  getDb,
  saveDb,
  flushDb,
  resetDb,
  getMongoStatus,
  importBackupPayload,
  EMPRESA_ID,
  DB_FILE,
  MONGODB_DB,
};

# Mi-Stock Web (Vue 3 + Vite) — Plataforma SaaS de Almacén Interconectado entre Sucursales

Plataforma Web administrativa construida en **Vue.js 3 (`<script setup>`) + Vite** con **API REST unificada (`/api/v1`)** del sistema **Mi-Stock** (Proyecto Integrador · Grupo Lazarus · UTZMG · IDGS 9no), diseñada para trabajar en tiempo real junto con la aplicación móvil Android y el smartwatch Wear OS del repositorio:

- Repositorio móvil y reloj: **https://github.com/gio123789/mi-stock-mobile**

## Cómo ejecutar y conectar con `mi-stock-mobile`

1. **Configura MongoDB**:
   Copia `.env.example` a `.env` y define tu conexión (`mongodb://127.0.0.1:27017` para MongoDB local o tu URI de **MongoDB Atlas**):
   ```env
   PORT=3000
   MONGODB_URI=mongodb://127.0.0.1:27017
   MONGODB_DB=mi_stock
   ```

2. **Instala dependencias y compila el frontend Vue 3** (solo la primera vez):
   ```powershell
   npm install
   npm run build
   ```

3. **Inicia el servidor unificado (Vue 3 compilado + MongoDB + API REST `/api/v1`)**:
   ```powershell
   npm start
   ```
   *(Para desarrollo con recarga en caliente HMR de Vue: corre `npm run dev:api` en una terminal y `npm run dev:web` en otra en `http://localhost:5173`, que hace proxy automático a `/api/v1`).*

   Al iniciar `npm start`, imprime en consola:
   - **Web App (Vue 3)**: `http://localhost:3000`
   - **API Emulador Android**: `http://10.0.2.2:3000/api/v1`
   - **API Red Local (LAN Wi-Fi)**: `http://<IP-DE-TU-PC>:3000/api/v1`

2. **Conecta la app móvil (`gio123789/mi-stock-mobile`)**:
   - Abre la app Android y en la pantalla de inicio de sesión toca **Servidor**.
   - Escribe `http://<IP-DE-TU-PC>:3000/api/v1` (o `http://10.0.2.2:3000/api/v1` si usas emulador).
   - Inicia sesión con el usuario de prueba de la app móvil: **`operario@mistock.com`** / **`MiPassword123`**.
   - Al elegir una sucursal, `WearSync.java` enviará automáticamente el token, la sucursal y esta misma URL al smartwatch Wear OS.
   - Todo movimiento registrado en la app móvil o el reloj actualiza la web en vivo mediante **Server-Sent Events (`/api/v1/stream`)**.

## Credenciales incluidas

| Rol | Correo | Contraseña | Uso principal |
| --- | --- | --- | --- |
| **Administrador** | `admin@mistock.com` | `Admin123` | Gestión completa Web SaaS |
| **Operario (Móvil / Reloj)** | `operario@mistock.com` | `MiPassword123` | Compatible con auto-login debug de `mi-stock-mobile` |
| **Encargado Sucursal Norte** | `encargado@mistock.com` | `MiPassword123` | Operación y recepción en Sucursal Norte |

## Módulos implementados (según Documentación Técnica de APIs REST)

- **Dashboard Ejecutivo**: KPIs multi-sucursal, gráficas SVG por sucursal/categoría/dispositivo y feed en vivo.
- **Red de Sucursales Interconectadas**: Matriz global de existencias entre sucursales (`SUC-001` Centro, `SUC-002` Norte, `SUC-003` Sur, `BOD-004` Bodega Central) con sugerencias automáticas de traspaso.
- **Inventario & Kardex**: Entradas, salidas, ajustes, consulta por código de barras (`7501234567890`–`7501234567901`), soporte `Idempotency-Key` y Kardex por producto.
- **Transferencias entre Sucursales**: Ciclo completo `pendiente → enviada → recibida / cancelada` con actualización automática de existencias y movimientos.
- **Conteos Físicos**: Auditoría de existencia sistema vs física con ajuste automático opcional.
- **Productos & Categorías**: Catálogo maestro, etiqueta QR por producto y exportación a Excel (.xlsx).
- **Compras & Proveedores**: Órdenes de compra con recepción automática al inventario de la sucursal.
- **Ventas, Tickets & Clientes**: Punto de venta con cálculo de IVA, ticket digital imprimible (`TCK-XXXX`), cancelación y devoluciones.
- **Reportes, Usuarios/Roles, Sesiones, Auditoría y Configuración SaaS**: Exportación a Excel (.xlsx), control RBAC, revocación de sesiones, bitácora inmutable y planes SaaS.
- **Hub App Móvil & Smartwatch**: URLs listas para copiar, contrato `/api/v1` y simulador en vivo de movimientos desde Android / Wear OS.

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import BaseModal from '../components/BaseModal.vue';
import ProductQr from '../components/ProductQr.vue';
import IonIcon from '../components/IonIcon.vue';
import { api, fmtMoney, fmtNum, fmtDate } from '../services/api';
import { useStore } from '../composables/useStore';

const { state } = useStore();

const tab = ref('stock');
const items = ref([]);
const movs = ref([]);
const search = ref('');
const onlyLow = ref(false);
const typeFilter = ref('');

const kardexOpen = ref(false);
const kardexTitle = ref('');
const kardexList = ref([]);

const barcodeOpen = ref(false);
const barcodeCode = ref('7501234567890');
const barcodeResult = ref(null);
const barcodeError = ref('');
const sampleCodes = ['7501234567890', '7501234567891', '7501234567892', '7501234567893', '7501234567894'];

async function load() {
  const [iRes, mRes] = await Promise.all([
    api.get('/inventario', { sucursal_id: state.branchId }),
    api.get('/inventario/movimientos', { sucursal_id: state.branchId, limite: 80 }),
  ]);
  items.value = iRes.inventario || [];
  movs.value = mRes.movimientos || [];
}

onMounted(load);
watch(() => [state.branchId, state.refreshTick], load);

const filteredStock = computed(() => {
  const q = search.value.toLowerCase();
  return items.value.filter((i) => {
    const low = i.existencia <= i.stock_minimo;
    return (
      (!onlyLow.value || low) &&
      (!q || [i.producto_nombre, i.codigo, i.codigo_barras, i.ubicacion, i.sucursal_nombre].some((v) => String(v || '').toLowerCase().includes(q)))
    );
  });
});

const filteredMovs = computed(() =>
  movs.value.filter((m) => !typeFilter.value || m.tipo === typeFilter.value)
);

async function openKardex(productoId, nombre) {
  kardexTitle.value = `Kardex · ${nombre}`;
  const res = await api.get(`/inventario/kardex/${productoId}`, { sucursal_id: state.branchId });
  kardexList.value = res.movimientos || [];
  kardexOpen.value = true;
}

async function lookupBarcode(code) {
  if (code) barcodeCode.value = code;
  barcodeError.value = '';
  barcodeResult.value = null;
  try {
    const res = await api.get('/productos/buscar', { codigo_barras: barcodeCode.value.trim(), sucursal_id: state.branchId });
    const p = (res.productos || [])[0];
    if (!p) barcodeError.value = 'No se encontró ningún producto con ese código de barras.';
    else barcodeResult.value = p;
  } catch (err) {
    barcodeError.value = err.message;
  }
}

function openBarcodeModal() {
  barcodeOpen.value = true;
  lookupBarcode(barcodeCode.value);
}
</script>

<template>
  <div>
    <div class="page-header">
      <div>
        <h1>Inventario</h1>
        <p>Existencias por sucursal, entradas, salidas y ajustes</p>
      </div>
      <div class="header-actions">
        <button class="btn btn-secondary" @click="openBarcodeModal">
          <IonIcon name="barcode" :size="15" />
          <span>Buscar código</span>
        </button>
        <button class="btn btn-success" @click="state.quickModal = { type: 'movement', payload: { tipo: 'entrada' } }">Entrada</button>
        <button class="btn btn-danger" @click="state.quickModal = { type: 'movement', payload: { tipo: 'salida' } }">Salida</button>
        <button class="btn btn-secondary" @click="state.quickModal = { type: 'movement', payload: { tipo: 'ajuste' } }">Ajuste</button>
      </div>
    </div>

    <div class="tabs" style="margin-bottom: 16px;">
      <button class="tab-btn" :class="{ active: tab === 'stock' }" @click="tab = 'stock'">Existencias ({{ items.length }})</button>
      <button class="tab-btn" :class="{ active: tab === 'movs' }" @click="tab = 'movs'">Historial de Movimientos ({{ movs.length }})</button>
    </div>

    <div v-if="tab === 'stock'" class="card">
      <div class="toolbar">
        <input v-model="search" class="input" placeholder="Buscar producto, SKU o ubicación..." />
        <label style="display: flex; align-items: center; gap: 6px; font-size: 12.5px; cursor: pointer;">
          <input v-model="onlyLow" type="checkbox" /> Solo stock bajo
        </label>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Producto</th>
              <th>Sucursal</th>
              <th>Ubicación</th>
              <th>Existencia</th>
              <th>Mínimo</th>
              <th>Estado</th>
              <th>Acciones</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="i in filteredStock" :key="i._id">
              <td>
                <strong>{{ i.producto_nombre }}</strong>
                <div class="mono" style="font-size: 11px; color: var(--text-2);">{{ i.codigo }} · {{ i.codigo_barras }}</div>
              </td>
              <td>{{ i.sucursal_nombre }}</td>
              <td style="font-size: 12px; color: var(--text-2);">{{ i.ubicacion || '—' }}</td>
              <td class="num">
                <strong :style="{ fontSize: '16px', color: i.existencia <= i.stock_minimo ? 'var(--danger)' : 'var(--success)' }">{{ fmtNum(i.existencia) }}</strong>
                <small style="margin-left: 4px;">{{ i.unidad_medida }}</small>
              </td>
              <td class="num">{{ i.stock_minimo }}</td>
              <td>
                <span class="badge" :class="i.existencia <= i.stock_minimo ? 'badge-danger' : 'badge-success'">
                  {{ i.existencia <= i.stock_minimo ? 'Stock bajo' : 'Óptimo' }}
                </span>
              </td>
              <td>
                <div style="display: flex; gap: 5px;">
                  <button class="btn btn-success btn-xs" @click="state.quickModal = { type: 'movement', payload: { tipo: 'entrada', producto_id: i.producto_id, sucursal_id: i.sucursal_id } }">+</button>
                  <button class="btn btn-danger btn-xs" @click="state.quickModal = { type: 'movement', payload: { tipo: 'salida', producto_id: i.producto_id, sucursal_id: i.sucursal_id } }">-</button>
                  <button class="btn btn-secondary btn-xs" @click="openKardex(i.producto_id, i.producto_nombre)">Kardex</button>
                </div>
              </td>
            </tr>
            <tr v-if="!filteredStock.length">
              <td colspan="7" class="empty-state">Sin registros de inventario</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-else class="card">
      <div class="toolbar">
        <select v-model="typeFilter" class="input" style="max-width: 190px;">
          <option value="">Todos los tipos</option>
          <option value="entrada">Entradas</option>
          <option value="salida">Salidas</option>
          <option value="ajuste">Ajustes</option>
          <option value="transferencia">Transferencias</option>
        </select>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Producto</th>
              <th>Sucursal</th>
              <th>Tipo</th>
              <th>Cant.</th>
              <th>Anterior → Actual</th>
              <th>Responsable / Motivo</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="m in filteredMovs" :key="m._id">
              <td style="font-size: 12px; white-space: nowrap;">{{ fmtDate(m.fecha) }}</td>
              <td><strong>{{ m.producto_nombre }}</strong></td>
              <td>{{ m.sucursal_nombre }}</td>
              <td><span class="badge" :class="m.tipo === 'entrada' ? 'badge-success' : m.tipo === 'salida' ? 'badge-danger' : 'badge-info'">{{ m.tipo }}</span></td>
              <td class="num"><strong>{{ fmtNum(m.cantidad) }}</strong></td>
              <td class="num">{{ fmtNum(m.stock_anterior) }} → <strong>{{ fmtNum(m.stock_actual) }}</strong></td>
              <td>
                <div style="font-size: 12px;"><strong>{{ m.usuario_nombre }}</strong></div>
                <div style="font-size: 11.5px; color: var(--text2);">{{ m.motivo }}</div>
              </td>
            </tr>
            <tr v-if="!filteredMovs.length">
              <td colspan="7" class="empty-state">Sin movimientos</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Modal Kardex -->
    <BaseModal :open="kardexOpen" :title="kardexTitle" wide @close="kardexOpen = false">
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>Fecha</th><th>Sucursal</th><th>Tipo</th><th>Cant.</th><th>Anterior → Actual</th><th>Usuario / Motivo</th></tr>
          </thead>
          <tbody>
            <tr v-for="m in kardexList" :key="m._id">
              <td style="font-size: 12px;">{{ fmtDate(m.fecha) }}</td>
              <td>{{ m.sucursal_nombre }}</td>
              <td><span class="badge" :class="m.tipo === 'entrada' ? 'badge-success' : m.tipo === 'salida' ? 'badge-danger' : 'badge-info'">{{ m.tipo }}</span></td>
              <td class="num"><strong>{{ fmtNum(m.cantidad) }}</strong></td>
              <td class="num">{{ fmtNum(m.stock_anterior) }} → <strong>{{ fmtNum(m.stock_actual) }}</strong></td>
              <td><div>{{ m.usuario_nombre }}</div><small style="color: var(--text2);">{{ m.motivo }}</small></td>
            </tr>
            <tr v-if="!kardexList.length">
              <td colspan="6" class="empty-state">Este producto no tiene movimientos registrados aún.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </BaseModal>

    <!-- Modal Código de Barras -->
    <BaseModal :open="barcodeOpen" title="Buscar por código de barras" @close="barcodeOpen = false">
      <div class="form-group">
        <label class="field-label">Escanea o escribe el código de barras (EAN-13)</label>
        <div style="display: flex; gap: 8px;">
          <input v-model="barcodeCode" class="input mono" placeholder="Ej. 7501234567890" @keydown.enter="lookupBarcode()" />
          <button class="btn btn-primary" @click="lookupBarcode()">Buscar</button>
        </div>
        <div style="margin-top: 8px; display: flex; flex-wrap: wrap; gap: 6px;">
          <button v-for="c in sampleCodes" :key="c" type="button" class="btn btn-secondary btn-xs mono" @click="lookupBarcode(c)">{{ c }}</button>
        </div>
      </div>

      <div v-if="barcodeError" class="badge badge-danger">{{ barcodeError }}</div>

      <div v-if="barcodeResult" class="card" style="background: var(--bg-deep); margin-top: 14px;">
        <div style="display: flex; justify-content: space-between; align-items: start; gap: 14px; flex-wrap: wrap;">
          <div>
            <h4 style="font-size: 17px;">{{ barcodeResult.nombre }}</h4>
            <div class="mono" style="font-size: 12px; color: var(--cyan); margin: 4px 0;">SKU: {{ barcodeResult.codigo }} · {{ barcodeResult.categoria }}</div>
            <div style="font-size: 13px; margin-top: 8px;">
              Stock {{ state.branchId ? 'en sucursal' : 'total red' }}:
              <strong style="color: var(--mint); font-size: 16px;">{{ fmtNum(barcodeResult.stock) }}</strong>
              · Mínimo: {{ barcodeResult.stock_minimo }} · Precio: {{ fmtMoney(barcodeResult.precio_venta) }}
            </div>
          </div>
          <ProductQr :code="barcodeResult.codigo_barras" :size="120" />
        </div>
        <div style="display: flex; gap: 8px; margin-top: 14px;">
          <button class="btn btn-success btn-sm" @click="barcodeOpen = false; state.quickModal = { type: 'movement', payload: { tipo: 'entrada', producto_id: barcodeResult._id } }">Entrada</button>
          <button class="btn btn-danger btn-sm" @click="barcodeOpen = false; state.quickModal = { type: 'movement', payload: { tipo: 'salida', producto_id: barcodeResult._id } }">Salida</button>
        </div>
      </div>
    </BaseModal>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api, downloadFile, fmtDate, statusMeta } from '../services/api';
import IonIcon from '../components/IonIcon.vue';
import { useStore } from '../composables/useStore';

const { state, toast, refreshBadges, triggerRefresh } = useStore();

const list = ref([]);
const stateFilter = ref('');

async function load() {
  const res = await api.get('/inventario/transferencias', { sucursal_id: state.branchId });
  list.value = res.transferencias || [];
}

onMounted(load);
watch(() => [state.branchId, state.refreshTick], load);

const rows = computed(() => list.value.filter((t) => !stateFilter.value || t.estado === stateFilter.value));

async function act(id, accion) {
  try {
    const res = await api.patch(`/inventario/transferencias/${id}/${accion}`);
    toast(res.mensaje, 'success');
    await refreshBadges();
    triggerRefresh();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function exportExcel() {
  downloadFile('/reportes/exportar', 'mi-stock-transferencias.xlsx', { tipo: 'transferencias' });
}
</script>

<template>
  <div>
    <div class="page-header">
      <div>
        <h1>Transferencias</h1>
        <p>Traslado de mercancía entre sucursales</p>
      </div>
      <div class="header-actions">
        <button class="btn btn-secondary" @click="exportExcel">
          <IonIcon name="download" :size="15" />
          <span>Exportar Excel</span>
        </button>
        <button class="btn btn-primary" @click="state.quickModal = { type: 'transfer', payload: {} }">
          <IonIcon name="swap" :size="15" />
          <span>Nueva transferencia</span>
        </button>
      </div>
    </div>

    <div class="card">
      <div class="toolbar">
        <select v-model="stateFilter" class="input" style="max-width: 210px;">
          <option value="">Todos los estados</option>
          <option value="pendiente">Pendiente</option>
          <option value="enviada">En tránsito (Enviada)</option>
          <option value="recibida">Recibida</option>
          <option value="cancelada">Cancelada</option>
        </select>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Folio</th>
              <th>Ruta (Origen → Destino)</th>
              <th>Productos</th>
              <th>Estado</th>
              <th>Fechas</th>
              <th>Responsable</th>
              <th>Acciones</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="t in rows" :key="t._id">
              <td class="mono"><strong>{{ t.folio }}</strong></td>
              <td>
                <div><strong>{{ t.sucursal_origen_nombre }}</strong></div>
                <div style="color: var(--mint); font-size: 12px;">↳ {{ t.sucursal_destino_nombre }}</div>
                <div style="font-size: 11px; color: var(--text-2);">{{ t.observaciones }}</div>
              </td>
              <td>
                <div v-for="p in t.productos" :key="p.producto_id" style="font-size: 12.5px;">
                  • {{ p.nombre }} <strong class="num">×{{ p.cantidad }}</strong>
                </div>
              </td>
              <td><span class="badge" :class="statusMeta(t.estado).cls">{{ statusMeta(t.estado).label }}</span></td>
              <td style="font-size: 11.5px; color: var(--text-2);">
                Creada: {{ fmtDate(t.fecha_creacion) }}<br />
                {{ t.fecha_recepcion ? `Recibida: ${fmtDate(t.fecha_recepcion)}` : t.fecha_envio ? `Enviada: ${fmtDate(t.fecha_envio)}` : 'Sin despacho' }}
              </td>
              <td style="font-size: 12px;">{{ t.usuario_nombre || '—' }}</td>
              <td>
                <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                  <button v-if="t.estado === 'pendiente'" class="btn btn-primary btn-xs" @click="act(t._id, 'enviar')">Despachar</button>
                  <button v-if="t.estado === 'enviada'" class="btn btn-success btn-xs" @click="act(t._id, 'recibir')">Confirmar recepción</button>
                  <button v-if="t.estado === 'pendiente' || t.estado === 'enviada'" class="btn btn-danger btn-xs" @click="act(t._id, 'cancelar')">Cancelar</button>
                </div>
              </td>
            </tr>
            <tr v-if="!rows.length">
              <td colspan="7" class="empty-state">No hay transferencias registradas</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

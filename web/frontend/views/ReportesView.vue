<script setup>
import { onMounted, ref, watch } from 'vue';
import BranchChart from '../components/BranchChart.vue';
import CategoryDonut from '../components/CategoryDonut.vue';
import IonIcon from '../components/IonIcon.vue';
import { api, downloadFile, fmtMoney, fmtNum } from '../services/api';
import { useStore } from '../composables/useStore';

const { state } = useStore();
const r = ref(null);

async function load() {
  const res = await api.get('/reportes/resumen', { sucursal_id: state.branchId });
  r.value = res.resumen;
}

onMounted(load);
watch(() => [state.branchId, state.refreshTick], load);

function exp(tipo) {
  downloadFile('/reportes/exportar', `mi-stock-${tipo}.xlsx`, { tipo });
}
</script>

<template>
  <div v-if="r">
    <div class="page-header">
      <div>
        <h1>Reportes</h1>
        <p>Resumen financiero y exportación a Excel</p>
      </div>
      <div class="header-actions">
        <button class="btn btn-secondary" @click="exp('inventario')"><IonIcon name="download" :size="14" /><span>Inventario</span></button>
        <button class="btn btn-secondary" @click="exp('movimientos')"><IonIcon name="download" :size="14" /><span>Movimientos</span></button>
        <button class="btn btn-secondary" @click="exp('ventas')"><IonIcon name="download" :size="14" /><span>Ventas</span></button>
        <button class="btn btn-primary" @click="exp('transferencias')"><IonIcon name="download" :size="14" /><span>Transferencias</span></button>
      </div>
    </div>

    <div class="grid grid-4" style="margin-bottom: 18px;">
      <div class="kpi-card" style="--kpi-accent: var(--mint);">
        <div class="kpi-label">Valor Inventario (Costo)</div>
        <div class="kpi-value num" style="margin-top: 8px;">{{ fmtMoney(r.valor_inventario_costo) }}</div>
        <div class="kpi-sub">{{ fmtNum(r.unidades_totales) }} unidades en stock</div>
      </div>
      <div class="kpi-card" style="--kpi-accent: var(--primary-light);">
        <div class="kpi-label">Potencial Comercial</div>
        <div class="kpi-value num" style="margin-top: 8px;">{{ fmtMoney(r.valor_inventario_venta) }}</div>
        <div class="kpi-sub">Utilidad bruta estimada {{ fmtMoney(r.valor_inventario_venta - r.valor_inventario_costo) }}</div>
      </div>
      <div class="kpi-card" style="--kpi-accent: var(--success);">
        <div class="kpi-label">Ventas Completadas</div>
        <div class="kpi-value num" style="margin-top: 8px;">{{ fmtMoney(r.total_ventas) }}</div>
        <div class="kpi-sub">{{ r.ventas_count }} operación(es) registrada(s)</div>
      </div>
      <div class="kpi-card" style="--kpi-accent: var(--warning);">
        <div class="kpi-label">Compras Recibidas</div>
        <div class="kpi-value num" style="margin-top: 8px;">{{ fmtMoney(r.total_compras) }}</div>
        <div class="kpi-sub">{{ r.compras_count }} orden(es) ingresada(s)</div>
      </div>
    </div>

    <div class="grid grid-2">
      <div class="card">
        <div class="card-header"><div class="card-title">Inventario por sucursal</div></div>
        <BranchChart :branches="r.por_sucursal" />
      </div>
      <div class="card">
        <div class="card-header"><div class="card-title">Distribución por categoría</div></div>
        <CategoryDonut :categories="r.por_categoria" />
      </div>
    </div>
  </div>
</template>

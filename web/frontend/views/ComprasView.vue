<script setup>
import { onMounted, reactive, ref, watch } from 'vue';
import BaseModal from '../components/BaseModal.vue';
import IonIcon from '../components/IonIcon.vue';
import { api, fmtMoney, fmtDate, statusMeta } from '../services/api';
import { useStore } from '../composables/useStore';

const { state, toast, triggerRefresh } = useStore();

const tab = ref('compras');
const compras = ref([]);
const proveedores = ref([]);
const productos = ref([]);

const compraModal = ref(false);
const compraForm = reactive({
  proveedor_id: '',
  sucursal_id: '',
  producto_id: '',
  cantidad: 15,
  costo_unitario: 100,
  observaciones: '',
  recibir_inmediatamente: false,
});

const provModal = ref(false);
const provForm = reactive({ nombre: '', rfc: '', contacto: '', telefono: '', correo: '', direccion: '' });
const editingProvId = ref(null);

async function load() {
  const [cRes, prRes, pRes] = await Promise.all([
    api.get('/compras', { sucursal_id: state.branchId }),
    api.get('/proveedores'),
    api.get('/productos', { limite: 200 }),
  ]);
  compras.value = cRes.compras || [];
  proveedores.value = prRes.proveedores || [];
  productos.value = pRes.productos || [];
}

onMounted(load);
watch(() => [state.branchId, state.refreshTick], load);

function openCompraModal() {
  const firstProd = productos.value[0];
  Object.assign(compraForm, {
    proveedor_id: proveedores.value[0]?._id || '',
    sucursal_id: state.branchId || state.branches[0]?._id || '',
    producto_id: firstProd?._id || '',
    cantidad: 15,
    costo_unitario: firstProd?.costo || 100,
    observaciones: '',
    recibir_inmediatamente: false,
  });
  compraModal.value = true;
}

function onSelectProd() {
  const p = productos.value.find((x) => x._id === compraForm.producto_id);
  if (p) compraForm.costo_unitario = p.costo;
}

async function submitCompra() {
  try {
    const res = await api.post('/compras', {
      proveedor_id: compraForm.proveedor_id,
      sucursal_id: compraForm.sucursal_id,
      productos: [{ producto_id: compraForm.producto_id, cantidad: Number(compraForm.cantidad), costo_unitario: Number(compraForm.costo_unitario) }],
      observaciones: compraForm.observaciones,
      recibir_inmediatamente: compraForm.recibir_inmediatamente,
    });
    toast(res.mensaje, 'success');
    compraModal.value = false;
    triggerRefresh();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function compraAct(id, accion) {
  try {
    const res = await api.patch(`/compras/${id}/${accion}`);
    toast(res.mensaje, 'success');
    triggerRefresh();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function openNewProv() {
  editingProvId.value = null;
  Object.assign(provForm, { nombre: '', rfc: '', contacto: '', telefono: '', correo: '', direccion: '' });
  provModal.value = true;
}

function openEditProv(p) {
  editingProvId.value = p._id;
  Object.assign(provForm, {
    nombre: p.nombre || '',
    rfc: p.rfc || '',
    contacto: p.contacto || '',
    telefono: p.telefono || '',
    correo: p.correo || '',
    direccion: p.direccion || '',
  });
  provModal.value = true;
}

async function submitProv() {
  try {
    if (editingProvId.value) {
      await api.patch(`/proveedores/${editingProvId.value}`, { ...provForm });
      toast('Proveedor actualizado', 'success');
    } else {
      await api.post('/proveedores', { ...provForm });
      toast('Proveedor registrado correctamente', 'success');
    }
    Object.assign(provForm, { nombre: '', rfc: '', contacto: '', telefono: '', correo: '', direccion: '' });
    editingProvId.value = null;
    provModal.value = false;
    triggerRefresh();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function removeProv(p) {
  if (!confirm(`¿Dar de baja al proveedor ${p.nombre}? Se conservará su historial de compras.`)) return;
  try {
    await api.del(`/proveedores/${p._id}`);
    toast('Proveedor dado de baja', 'success');
    triggerRefresh();
  } catch (err) {
    toast(err.message, 'error');
  }
}
</script>

<template>
  <div>
    <div class="page-header">
      <div>
        <h1>Compras</h1>
        <p>Órdenes de compra y proveedores</p>
      </div>
      <div class="header-actions">
        <button class="btn btn-secondary" @click="openNewProv">Nuevo proveedor</button>
        <button class="btn btn-primary" @click="openCompraModal">
          <IonIcon name="add" :size="15" />
          <span>Nueva compra</span>
        </button>
      </div>
    </div>

    <div class="tabs" style="margin-bottom: 16px;">
      <button class="tab-btn" :class="{ active: tab === 'compras' }" @click="tab = 'compras'">Órdenes de Compra ({{ compras.length }})</button>
      <button class="tab-btn" :class="{ active: tab === 'proveedores' }" @click="tab = 'proveedores'">Proveedores ({{ proveedores.length }})</button>
    </div>

    <div v-if="tab === 'compras'" class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>Folio</th><th>Proveedor</th><th>Sucursal Destino</th><th>Artículos</th><th>Total</th><th>Estado</th><th>Fecha</th><th>Acciones</th></tr>
          </thead>
          <tbody>
            <tr v-for="c in compras" :key="c._id">
              <td class="mono"><strong>{{ c.folio }}</strong></td>
              <td><strong>{{ c.proveedor_nombre }}</strong></td>
              <td>{{ c.sucursal_nombre }}</td>
              <td>
                <div v-for="p in c.productos" :key="p.producto_id" style="font-size: 12px;">
                  • {{ p.nombre }} ×{{ p.cantidad }} ({{ fmtMoney(p.costo_unitario) }})
                </div>
              </td>
              <td class="num"><strong>{{ fmtMoney(c.total) }}</strong></td>
              <td><span class="badge" :class="statusMeta(c.estado).cls">{{ statusMeta(c.estado).label }}</span></td>
              <td style="font-size: 12px;">{{ fmtDate(c.fecha_compra) }}</td>
              <td>
                <div v-if="c.estado === 'pendiente'" style="display: flex; gap: 5px;">
                  <button class="btn btn-success btn-xs" @click="compraAct(c._id, 'recibir')">Recibir</button>
                  <button class="btn btn-danger btn-xs" @click="compraAct(c._id, 'cancelar')">Cancelar</button>
                </div>
                <span v-else style="font-size: 11.5px; color: var(--text-2);">Finalizada</span>
              </td>
            </tr>
            <tr v-if="!compras.length"><td colspan="8" class="empty-state">No hay órdenes de compra</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-else class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Proveedor</th><th>RFC</th><th>Contacto</th><th>Teléfono / Correo</th><th>Dirección</th><th>Órdenes</th><th>Acciones</th></tr></thead>
          <tbody>
            <tr v-for="p in proveedores" :key="p._id">
              <td><strong>{{ p.nombre }}</strong></td>
              <td class="mono" style="font-size: 12px;">{{ p.rfc || '—' }}</td>
              <td>{{ p.contacto || '—' }}</td>
              <td style="font-size: 12px;">{{ p.telefono }}<br /><span style="color: var(--cyan);">{{ p.correo }}</span></td>
              <td style="font-size: 12px; color: var(--text-2);">{{ p.direccion || '—' }}</td>
              <td class="num"><span class="badge badge-info">{{ p.compras_count }}</span></td>
              <td>
                <div style="display: flex; gap: 5px;">
                  <button class="btn btn-secondary btn-xs" @click="openEditProv(p)">Editar</button>
                  <button class="btn btn-danger btn-xs" @click="removeProv(p)">Baja</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <BaseModal :open="compraModal" title="Nueva Orden de Compra" @close="compraModal = false">
      <form @submit.prevent="submitCompra">
        <div class="form-row">
          <div class="form-group">
            <label class="field-label">Proveedor *</label>
            <select v-model="compraForm.proveedor_id" class="input" required>
              <option v-for="p in proveedores" :key="p._id" :value="p._id">{{ p.nombre }}</option>
            </select>
          </div>
          <div class="form-group">
            <label class="field-label">Sucursal que recibe *</label>
            <select v-model="compraForm.sucursal_id" class="input" required>
              <option v-for="b in state.branches" :key="b._id" :value="b._id">{{ b.nombre }}</option>
            </select>
          </div>
        </div>
        <div class="form-row-3">
          <div class="form-group" style="grid-column: span 2;">
            <label class="field-label">Producto *</label>
            <select v-model="compraForm.producto_id" class="input" required @change="onSelectProd">
              <option v-for="p in productos" :key="p._id" :value="p._id">{{ p.nombre }} ({{ p.codigo }})</option>
            </select>
          </div>
          <div class="form-group">
            <label class="field-label">Cantidad *</label>
            <input v-model.number="compraForm.cantidad" class="input" type="number" min="1" required />
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="field-label">Costo unitario (MXN)</label>
            <input v-model.number="compraForm.costo_unitario" class="input" type="number" step="0.01" required />
          </div>
          <div class="form-group">
            <label class="field-label">Observaciones</label>
            <input v-model="compraForm.observaciones" class="input" placeholder="Ej. Reabasto programado" />
          </div>
        </div>
        <label style="display: flex; align-items: center; gap: 8px; margin-bottom: 14px; cursor: pointer;">
          <input v-model="compraForm.recibir_inmediatamente" type="checkbox" />
          Marcar como recibida ahora mismo e ingresar existencias al inventario
        </label>
        <div style="display: flex; justify-content: flex-end; gap: 10px;">
          <button type="button" class="btn btn-secondary" @click="compraModal = false">Cancelar</button>
          <button type="submit" class="btn btn-primary">Crear orden de compra</button>
        </div>
      </form>
    </BaseModal>

    <BaseModal :open="provModal" :title="editingProvId ? 'Editar Proveedor' : 'Registrar Nuevo Proveedor'" @close="provModal = false">
      <form @submit.prevent="submitProv">
        <div class="form-row">
          <div class="form-group"><label class="field-label">Nombre / Razón social *</label><input v-model="provForm.nombre" class="input" required /></div>
          <div class="form-group"><label class="field-label">RFC</label><input v-model="provForm.rfc" class="input mono" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label class="field-label">Contacto</label><input v-model="provForm.contacto" class="input" /></div>
          <div class="form-group"><label class="field-label">Teléfono</label><input v-model="provForm.telefono" class="input" /></div>
        </div>
        <div class="form-group"><label class="field-label">Correo</label><input v-model="provForm.correo" class="input" type="email" /></div>
        <div class="form-group"><label class="field-label">Dirección</label><input v-model="provForm.direccion" class="input" /></div>
        <div style="display: flex; justify-content: flex-end; gap: 10px;">
          <button type="button" class="btn btn-secondary" @click="provModal = false">Cancelar</button>
          <button type="submit" class="btn btn-primary">{{ editingProvId ? 'Guardar cambios' : 'Guardar proveedor' }}</button>
        </div>
      </form>
    </BaseModal>
  </div>
</template>

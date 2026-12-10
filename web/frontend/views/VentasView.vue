<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import BaseModal from '../components/BaseModal.vue';
import TicketModal from '../components/TicketModal.vue';
import IonIcon from '../components/IonIcon.vue';
import { api, downloadFile, fmtMoney, fmtDate, statusMeta } from '../services/api';
import { useStore } from '../composables/useStore';

const { state, toast, triggerRefresh } = useStore();

const tab = ref('ventas');
const ventas = ref([]);
const clientes = ref([]);
const productos = ref([]);

const ticketOpen = ref(false);
const ticketData = ref(null);

const saleModal = ref(false);
const saleBranch = ref('');
const saleClient = ref('');
const salePay = ref('Efectivo');
const addProdId = ref('');
const addQty = ref(1);
const cart = ref([]);

const cliModal = ref(false);
const cliForm = reactive({ nombre: '', apellidos: '', correo: '', telefono: '', rfc: '', direccion: '' });
const editingCliId = ref(null);

async function load() {
  const [vRes, cRes, pRes] = await Promise.all([
    api.get('/ventas', { sucursal_id: state.branchId }),
    api.get('/clientes'),
    api.get('/productos', { sucursal_id: state.branchId, limite: 200 }),
  ]);
  ventas.value = vRes.ventas || [];
  clientes.value = cRes.clientes || [];
  productos.value = pRes.productos || [];
}

onMounted(load);
watch(() => [state.branchId, state.refreshTick], load);

const subtotal = computed(() => cart.value.reduce((a, x) => a + x.cantidad * x.precio_unitario, 0));
const iva = computed(() => subtotal.value * 0.16);
const grandTotal = computed(() => subtotal.value + iva.value);

function openSaleModal() {
  saleBranch.value = state.branchId || state.branches[0]?._id || '';
  saleClient.value = clientes.value[0]?._id || '';
  salePay.value = 'Efectivo';
  addProdId.value = productos.value[0]?._id || '';
  addQty.value = 1;
  cart.value = [];
  saleModal.value = true;
}

function addToCart() {
  const p = productos.value.find((x) => x._id === addProdId.value);
  if (!p) return;
  const qty = Math.max(1, Number(addQty.value || 1));
  const ex = cart.value.find((x) => x.producto_id === p._id);
  if (ex) ex.cantidad += qty;
  else cart.value.push({ producto_id: p._id, nombre: p.nombre, cantidad: qty, precio_unitario: p.precio_venta });
}

async function submitSale() {
  if (!cart.value.length) return toast('Agrega al menos un producto al carrito', 'warning');
  try {
    const res = await api.post('/ventas', {
      sucursal_id: saleBranch.value,
      cliente_id: saleClient.value,
      metodo_pago: salePay.value,
      productos: cart.value,
    });
    toast(res.mensaje, 'success');
    saleModal.value = false;
    triggerRefresh();
    await openTicket(res.venta._id);
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function openTicket(ventaId) {
  ticketData.value = await api.get(`/ventas/${ventaId}/ticket`);
  ticketOpen.value = true;
}

async function cancelSale(id) {
  if (!confirm('¿Cancelar esta venta y reintegrar el stock a la sucursal?')) return;
  try {
    const res = await api.patch(`/ventas/${id}/cancelar`);
    toast(res.mensaje, 'success');
    triggerRefresh();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function returnSale(id) {
  const motivo = prompt('Motivo de devolución:', 'Producto defectuoso o cambio');
  if (!motivo) return;
  try {
    const res = await api.post(`/ventas/${id}/devoluciones`, { motivo, reincorporar: true });
    toast(res.mensaje, 'success');
    triggerRefresh();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function openNewClient() {
  editingCliId.value = null;
  Object.assign(cliForm, { nombre: '', apellidos: '', correo: '', telefono: '', rfc: '', direccion: '' });
  cliModal.value = true;
}

function openEditClient(c) {
  editingCliId.value = c._id;
  Object.assign(cliForm, {
    nombre: c.nombre || '',
    apellidos: c.apellidos || '',
    correo: c.correo || '',
    telefono: c.telefono || '',
    rfc: c.rfc || '',
    direccion: c.direccion || '',
  });
  cliModal.value = true;
}

async function saveClient() {
  try {
    if (editingCliId.value) {
      await api.patch(`/clientes/${editingCliId.value}`, { ...cliForm });
      toast('Cliente actualizado', 'success');
    } else {
      await api.post('/clientes', { ...cliForm });
      toast('Cliente registrado', 'success');
    }
    Object.assign(cliForm, { nombre: '', apellidos: '', correo: '', telefono: '', rfc: '', direccion: '' });
    editingCliId.value = null;
    cliModal.value = false;
    triggerRefresh();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function removeClient(c) {
  if (!confirm(`¿Dar de baja a ${c.nombre} ${c.apellidos || ''}? Se conservará su historial de ventas.`)) return;
  try {
    await api.del(`/clientes/${c._id}`);
    toast('Cliente dado de baja', 'success');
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
        <h1>Ventas</h1>
        <p>Registro de ventas, tickets y clientes</p>
      </div>
      <div class="header-actions">
        <button class="btn btn-secondary" @click="downloadFile('/reportes/exportar', 'mi-stock-ventas.xlsx', { tipo: 'ventas' })">
          <IonIcon name="download" :size="15" />
          <span>Exportar Excel</span>
        </button>
        <button class="btn btn-secondary" @click="openNewClient">Nuevo cliente</button>
        <button class="btn btn-primary" @click="openSaleModal">
          <IonIcon name="receipt" :size="15" />
          <span>Nueva venta</span>
        </button>
      </div>
    </div>

    <div class="tabs" style="margin-bottom: 16px;">
      <button class="tab-btn" :class="{ active: tab === 'ventas' }" @click="tab = 'ventas'">Historial de Ventas ({{ ventas.length }})</button>
      <button class="tab-btn" :class="{ active: tab === 'clientes' }" @click="tab = 'clientes'">Clientes ({{ clientes.length }})</button>
    </div>

    <div v-if="tab === 'ventas'" class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>Folio</th><th>Sucursal</th><th>Cliente</th><th>Artículos</th><th>Pago</th><th>Total (IVA inc.)</th><th>Estado</th><th>Acciones</th></tr>
          </thead>
          <tbody>
            <tr v-for="v in ventas" :key="v._id">
              <td class="mono"><strong>{{ v.folio }}</strong><div style="font-size: 11px; color: var(--text-2);">{{ fmtDate(v.fecha_venta) }}</div></td>
              <td>{{ v.sucursal_nombre }}</td>
              <td>{{ v.cliente_nombre }}</td>
              <td><div v-for="p in v.productos" :key="p.producto_id" style="font-size: 12px;">• {{ p.nombre }} ×{{ p.cantidad }}</div></td>
              <td><span class="badge badge-muted">{{ v.metodo_pago }}</span></td>
              <td class="num"><strong style="color: var(--primary-light);">{{ fmtMoney(v.total) }}</strong></td>
              <td><span class="badge" :class="statusMeta(v.estado).cls">{{ statusMeta(v.estado).label }}</span></td>
              <td>
                <div style="display: flex; gap: 5px; flex-wrap: wrap;">
                  <button class="btn btn-secondary btn-xs" @click="openTicket(v._id)">Ticket</button>
                  <button v-if="v.estado === 'completada'" class="btn btn-warning btn-xs" @click="returnSale(v._id)">Devolución</button>
                  <button v-if="v.estado === 'completada'" class="btn btn-danger btn-xs" @click="cancelSale(v._id)">Cancelar</button>
                </div>
              </td>
            </tr>
            <tr v-if="!ventas.length"><td colspan="8" class="empty-state">No hay ventas registradas</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-else class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Nombre</th><th>RFC</th><th>Correo</th><th>Teléfono</th><th>Dirección</th><th>Compras</th><th>Acciones</th></tr></thead>
          <tbody>
            <tr v-for="c in clientes" :key="c._id">
              <td><strong>{{ c.nombre }} {{ c.apellidos }}</strong></td>
              <td class="mono" style="font-size: 12px;">{{ c.rfc || '—' }}</td>
              <td style="color: var(--cyan);">{{ c.correo || '—' }}</td>
              <td>{{ c.telefono || '—' }}</td>
              <td style="font-size: 12px; color: var(--text-2);">{{ c.direccion || '—' }}</td>
              <td class="num"><span class="badge badge-info">{{ c.ventas_count }}</span></td>
              <td>
                <div style="display: flex; gap: 5px;">
                  <button class="btn btn-secondary btn-xs" @click="openEditClient(c)">Editar</button>
                  <button v-if="c.rfc !== 'XAXX010101000'" class="btn btn-danger btn-xs" @click="removeClient(c)">Baja</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Modal POS Venta -->
    <BaseModal :open="saleModal" title="Registrar Venta (POS Multi-Sucursal)" wide @close="saleModal = false">
      <div class="form-row-3">
        <div class="form-group">
          <label class="field-label">Sucursal *</label>
          <select v-model="saleBranch" class="input">
            <option v-for="b in state.branches" :key="b._id" :value="b._id">{{ b.nombre }}</option>
          </select>
        </div>
        <div class="form-group">
          <label class="field-label">Cliente</label>
          <select v-model="saleClient" class="input">
            <option v-for="c in clientes" :key="c._id" :value="c._id">{{ c.nombre }} {{ c.apellidos }}</option>
          </select>
        </div>
        <div class="form-group">
          <label class="field-label">Método de pago</label>
          <select v-model="salePay" class="input">
            <option>Efectivo</option><option>Tarjeta</option><option>Transferencia</option>
          </select>
        </div>
      </div>

      <div style="display: flex; gap: 8px; margin-bottom: 14px;">
        <select v-model="addProdId" class="input" style="flex: 1;">
          <option v-for="p in productos" :key="p._id" :value="p._id">{{ p.nombre }} · {{ fmtMoney(p.precio_venta) }}</option>
        </select>
        <input v-model.number="addQty" class="input" type="number" min="1" style="width: 90px;" />
        <button type="button" class="btn btn-primary" @click="addToCart">Agregar</button>
      </div>

      <div class="table-wrap" style="margin-bottom: 14px;">
        <table>
          <thead><tr><th>Producto</th><th>Cant.</th><th>P. Unitario</th><th>Subtotal</th><th></th></tr></thead>
          <tbody>
            <tr v-for="(item, idx) in cart" :key="item.producto_id">
              <td><strong>{{ item.nombre }}</strong></td>
              <td class="num">{{ item.cantidad }}</td>
              <td class="num">{{ fmtMoney(item.precio_unitario) }}</td>
              <td class="num"><strong>{{ fmtMoney(item.cantidad * item.precio_unitario) }}</strong></td>
              <td><button class="btn btn-danger btn-xs" @click="cart.splice(idx, 1)">Quitar</button></td>
            </tr>
            <tr v-if="!cart.length"><td colspan="5" class="empty-state" style="padding: 18px;">Agrega productos al carrito</td></tr>
          </tbody>
        </table>
      </div>

      <div style="display: flex; justify-content: space-between; align-items: center; padding: 12px 16px; background: var(--bg-deep); border-radius: 10px; border: 1px solid var(--border); margin-bottom: 14px;">
        <div style="font-size: 13px; color: var(--text-2);">Subtotal: {{ fmtMoney(subtotal) }} · IVA (16%): {{ fmtMoney(iva) }}</div>
        <div class="num" style="font-size: 20px; font-weight: 800; color: var(--primary-light);">{{ fmtMoney(grandTotal) }}</div>
      </div>

      <div style="display: flex; justify-content: flex-end; gap: 10px;">
        <button type="button" class="btn btn-secondary" @click="saleModal = false">Cancelar</button>
        <button type="button" class="btn btn-primary" @click="submitSale">Completar venta</button>
      </div>
    </BaseModal>

    <!-- Modal Cliente (alta y edición) -->
    <BaseModal :open="cliModal" :title="editingCliId ? 'Editar Cliente' : 'Registrar Nuevo Cliente'" @close="cliModal = false">
      <form @submit.prevent="saveClient">
        <div class="form-row">
          <div class="form-group"><label class="field-label">Nombre *</label><input v-model="cliForm.nombre" class="input" required /></div>
          <div class="form-group"><label class="field-label">Apellidos</label><input v-model="cliForm.apellidos" class="input" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label class="field-label">Correo</label><input v-model="cliForm.correo" class="input" type="email" /></div>
          <div class="form-group"><label class="field-label">Teléfono</label><input v-model="cliForm.telefono" class="input" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label class="field-label">RFC</label><input v-model="cliForm.rfc" class="input mono" /></div>
          <div class="form-group"><label class="field-label">Dirección</label><input v-model="cliForm.direccion" class="input" /></div>
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 10px;">
          <button type="button" class="btn btn-secondary" @click="cliModal = false">Cancelar</button>
          <button type="submit" class="btn btn-primary">{{ editingCliId ? 'Guardar cambios' : 'Guardar cliente' }}</button>
        </div>
      </form>
    </BaseModal>

    <TicketModal :open="ticketOpen" :data="ticketData" @close="ticketOpen = false" />
  </div>
</template>

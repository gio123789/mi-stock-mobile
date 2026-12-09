<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import BaseModal from '../components/BaseModal.vue';
import ProductQr from '../components/ProductQr.vue';
import IonIcon from '../components/IonIcon.vue';
import { api, downloadCsv, fmtMoney, fmtNum } from '../services/api';
import { printQrLabel } from '../services/qr';
import { useStore } from '../composables/useStore';

const { state, toast, triggerRefresh } = useStore();

const tab = ref('productos');
const productos = ref([]);
const categorias = ref([]);
const proveedores = ref([]);
const search = ref('');
const catFilter = ref('');

const prodModalOpen = ref(false);
const editingId = ref(null);
const prodForm = reactive({
  nombre: '',
  codigo: '',
  codigo_barras: '',
  unidad_medida: 'Pieza',
  categoria_id: '',
  proveedor_id: '',
  precio_venta: 150,
  costo: 90,
  stock_minimo: 5,
  stock_inicial: 15,
  sucursal_id: '',
  descripcion: '',
});

const catModalOpen = ref(false);
const catForm = reactive({ nombre: '', descripcion: '' });

const barcodeProduct = ref(null);

async function load() {
  if (state.pendingSearch) {
    search.value = state.pendingSearch;
    state.pendingSearch = '';
  }
  const [pRes, cRes, prRes] = await Promise.all([
    api.get('/productos', { sucursal_id: state.branchId, limite: 200 }),
    api.get('/categorias'),
    api.get('/proveedores'),
  ]);
  productos.value = pRes.productos || [];
  categorias.value = cRes.categorias || [];
  proveedores.value = prRes.proveedores || [];
}

onMounted(load);
watch(() => [state.branchId, state.refreshTick, state.pendingSearch], load);

const filteredProds = computed(() => {
  const q = search.value.toLowerCase();
  return productos.value.filter(
    (p) =>
      (!catFilter.value || p.categoria_id === catFilter.value) &&
      (!q || [p.nombre, p.codigo, p.codigo_barras, p.categoria].some((v) => String(v || '').toLowerCase().includes(q)))
  );
});

function openCreateProduct() {
  editingId.value = null;
  Object.assign(prodForm, {
    nombre: '',
    codigo: '',
    codigo_barras: '',
    unidad_medida: 'Pieza',
    categoria_id: categorias.value[0]?._id || '',
    proveedor_id: proveedores.value[0]?._id || '',
    precio_venta: 150,
    costo: 90,
    stock_minimo: 5,
    stock_inicial: 15,
    sucursal_id: state.branchId || state.branches[0]?._id || '',
    descripcion: '',
  });
  prodModalOpen.value = true;
}

function openEditProduct(p) {
  editingId.value = p._id;
  Object.assign(prodForm, {
    nombre: p.nombre,
    codigo: p.codigo,
    codigo_barras: p.codigo_barras,
    unidad_medida: p.unidad_medida || 'Pieza',
    categoria_id: p.categoria_id || '',
    proveedor_id: p.proveedor_id || '',
    precio_venta: p.precio_venta,
    costo: p.costo,
    stock_minimo: p.stock_minimo,
    descripcion: p.descripcion || '',
  });
  prodModalOpen.value = true;
}

async function saveProduct() {
  try {
    if (editingId.value) {
      await api.patch(`/productos/${editingId.value}`, { ...prodForm });
      toast('Producto actualizado correctamente', 'success');
    } else {
      const res = await api.post('/productos', { ...prodForm });
      toast('Producto registrado. Imprime su etiqueta QR para escanearlo con la app.', 'success');
      if (res && res.producto) barcodeProduct.value = res.producto;
    }
    prodModalOpen.value = false;
    triggerRefresh();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function printLabel(p) {
  try {
    await printQrLabel(p);
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function deactivateProduct(id) {
  if (!confirm('¿Desactivar este producto? Se conservará su historial de movimientos y ventas.')) return;
  try {
    await api.del(`/productos/${id}`);
    toast('Producto desactivado correctamente', 'success');
    triggerRefresh();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function saveCategory() {
  try {
    await api.post('/categorias', { ...catForm });
    toast('Categoría registrada', 'success');
    catForm.nombre = '';
    catForm.descripcion = '';
    catModalOpen.value = false;
    triggerRefresh();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function marginOf(p) {
  return p.precio_venta > 0 ? Math.round(((p.precio_venta - p.costo) / p.precio_venta) * 100) : 0;
}
</script>

<template>
  <div>
    <div class="page-header">
      <div>
        <h1>Productos</h1>
        <p>Catálogo de productos y categorías</p>
      </div>
      <div class="header-actions">
        <button class="btn btn-secondary" @click="downloadCsv('/productos/exportar', 'mi-stock-productos.csv')">
          <IonIcon name="download" :size="15" />
          <span>Exportar CSV</span>
        </button>
        <button class="btn btn-secondary" @click="catModalOpen = true">Nueva categoría</button>
        <button class="btn btn-primary" @click="openCreateProduct">
          <IonIcon name="add" :size="15" />
          <span>Nuevo producto</span>
        </button>
      </div>
    </div>

    <div class="tabs" style="margin-bottom: 16px;">
      <button class="tab-btn" :class="{ active: tab === 'productos' }" @click="tab = 'productos'">Productos ({{ productos.length }})</button>
      <button class="tab-btn" :class="{ active: tab === 'categorias' }" @click="tab = 'categorias'">Categorías ({{ categorias.length }})</button>
    </div>

    <div v-if="tab === 'productos'" class="card">
      <div class="toolbar">
        <input v-model="search" class="input" placeholder="Buscar nombre, SKU o código de barras..." />
        <select v-model="catFilter" class="input" style="max-width: 210px;">
          <option value="">Todas las categorías</option>
          <option v-for="c in categorias" :key="c._id" :value="c._id">{{ c.nombre }}</option>
        </select>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Producto / SKU</th>
              <th>Código de Barras</th>
              <th>Categoría</th>
              <th>Costo / Venta</th>
              <th>Stock {{ state.branchId ? '(Sucursal)' : '(Red)' }}</th>
              <th>Mín.</th>
              <th>Acciones</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in filteredProds" :key="p._id">
              <td>
                <strong>{{ p.nombre }}</strong>
                <div class="mono" style="font-size: 11px; color: var(--cyan);">{{ p.codigo }} · {{ p.unidad_medida }}</div>
              </td>
              <td class="mono" style="font-size: 12px;">{{ p.codigo_barras }}</td>
              <td><span class="badge badge-muted">{{ p.categoria || 'General' }}</span></td>
              <td class="num">
                <div>{{ fmtMoney(p.precio_venta) }}</div>
                <small style="color: var(--text-2);">Costo {{ fmtMoney(p.costo) }} · {{ marginOf(p) }}% mg</small>
              </td>
              <td class="num">
                <strong :style="{ fontSize: '15px', color: p.stock <= p.stock_minimo ? 'var(--danger)' : 'var(--success)' }">{{ fmtNum(p.stock) }}</strong>
              </td>
              <td class="num">{{ p.stock_minimo }}</td>
              <td>
                <div style="display: flex; gap: 5px;">
                  <button class="btn btn-secondary btn-xs" title="Ver etiqueta QR" @click="barcodeProduct = p">
                    <IonIcon name="qr" :size="13" />
                  </button>
                  <button class="btn btn-secondary btn-xs" @click="openEditProduct(p)">Editar</button>
                  <button class="btn btn-danger btn-xs" @click="deactivateProduct(p._id)">Baja</button>
                </div>
              </td>
            </tr>
            <tr v-if="!filteredProds.length">
              <td colspan="7" class="empty-state">No se encontraron productos</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-else class="card">
      <div class="grid grid-3">
        <div v-for="c in categorias" :key="c._id" class="card" style="background: var(--bg-deep); padding: 16px;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <strong>{{ c.nombre }}</strong>
            <span class="badge badge-info">{{ c.productos_count }} producto(s)</span>
          </div>
          <p style="font-size: 12.5px; color: var(--text-2); margin-top: 6px;">{{ c.descripcion || 'Sin descripción' }}</p>
        </div>
      </div>
    </div>

    <!-- Modal Producto -->
    <BaseModal :open="prodModalOpen" :title="editingId ? 'Editar Producto' : 'Registrar Nuevo Producto'" @close="prodModalOpen = false">
      <form @submit.prevent="saveProduct">
        <div class="form-row">
          <div class="form-group">
            <label class="field-label">Nombre del producto *</label>
            <input v-model="prodForm.nombre" class="input" required placeholder="Ej. Monitor LED 24 pulgadas" />
          </div>
          <div class="form-group">
            <label class="field-label">SKU / Código interno *</label>
            <input v-model="prodForm.codigo" class="input mono" required placeholder="Ej. MON-024" />
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="field-label">Código de barras (EAN-13)</label>
            <input v-model="prodForm.codigo_barras" class="input mono" placeholder="Automático si se deja vacío" />
          </div>
          <div class="form-group">
            <label class="field-label">Unidad de medida</label>
            <select v-model="prodForm.unidad_medida" class="input">
              <option v-for="u in ['Pieza', 'Caja', 'Paquete', 'Rollo', 'Kit', 'Litro', 'Kg']" :key="u">{{ u }}</option>
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="field-label">Categoría</label>
            <select v-model="prodForm.categoria_id" class="input">
              <option v-for="c in categorias" :key="c._id" :value="c._id">{{ c.nombre }}</option>
            </select>
          </div>
          <div class="form-group">
            <label class="field-label">Proveedor</label>
            <select v-model="prodForm.proveedor_id" class="input">
              <option v-for="pr in proveedores" :key="pr._id" :value="pr._id">{{ pr.nombre }}</option>
            </select>
          </div>
        </div>
        <div class="form-row-3">
          <div class="form-group"><label class="field-label">Precio venta *</label><input v-model.number="prodForm.precio_venta" class="input" type="number" step="0.01" min="0" required /></div>
          <div class="form-group"><label class="field-label">Costo *</label><input v-model.number="prodForm.costo" class="input" type="number" step="0.01" min="0" required /></div>
          <div class="form-group"><label class="field-label">Stock mínimo *</label><input v-model.number="prodForm.stock_minimo" class="input" type="number" min="0" required /></div>
        </div>
        <div v-if="!editingId" class="form-row">
          <div class="form-group"><label class="field-label">Stock inicial</label><input v-model.number="prodForm.stock_inicial" class="input" type="number" min="0" /></div>
          <div class="form-group">
            <label class="field-label">Sucursal inicial</label>
            <select v-model="prodForm.sucursal_id" class="input">
              <option v-for="b in state.branches" :key="b._id" :value="b._id">{{ b.nombre }}</option>
            </select>
          </div>
        </div>
        <div class="form-group">
          <label class="field-label">Descripción</label>
          <textarea v-model="prodForm.descripcion" class="input" rows="2" />
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 10px;">
          <button type="button" class="btn btn-secondary" @click="prodModalOpen = false">Cancelar</button>
          <button type="submit" class="btn btn-primary">{{ editingId ? 'Guardar cambios' : 'Registrar producto' }}</button>
        </div>
      </form>
    </BaseModal>

    <!-- Modal Categoría -->
    <BaseModal :open="catModalOpen" title="Nueva Categoría" @close="catModalOpen = false">
      <form @submit.prevent="saveCategory">
        <div class="form-group"><label class="field-label">Nombre *</label><input v-model="catForm.nombre" class="input" required placeholder="Ej. Redes y Telecomunicaciones" /></div>
        <div class="form-group"><label class="field-label">Descripción</label><textarea v-model="catForm.descripcion" class="input" rows="2" /></div>
        <div style="display: flex; justify-content: flex-end; gap: 10px;">
          <button type="button" class="btn btn-secondary" @click="catModalOpen = false">Cancelar</button>
          <button type="submit" class="btn btn-primary">Guardar</button>
        </div>
      </form>
    </BaseModal>

    <!-- Modal Etiqueta QR -->
    <BaseModal :open="!!barcodeProduct" :title="`Etiqueta QR · ${barcodeProduct?.codigo || ''}`" @close="barcodeProduct = null">
      <div v-if="barcodeProduct" style="text-align: center; padding: 12px;">
        <h3 style="margin-bottom: 6px;">{{ barcodeProduct.nombre }}</h3>
        <p style="color: var(--text-2); margin-bottom: 16px;">{{ barcodeProduct.descripcion }} · <strong>{{ fmtMoney(barcodeProduct.precio_venta) }}</strong></p>
        <ProductQr :code="barcodeProduct.codigo_barras" :size="200" />
        <p style="font-size: 12px; color: var(--text-2); margin-top: 16px;">
          Escanéalo con la app Mi-Stock para abrir este producto.
        </p>
        <button type="button" class="btn btn-primary" style="margin-top: 8px;" @click="printLabel(barcodeProduct)">Imprimir etiqueta</button>
      </div>
    </BaseModal>
  </div>
</template>

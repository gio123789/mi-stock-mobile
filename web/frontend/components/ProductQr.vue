<script setup>
import { ref, watchEffect } from 'vue';
import { qrSvg } from '../services/qr';

const props = defineProps({
  code: { type: String, default: '' },
  size: { type: Number, default: 180 },
});

const svg = ref('');

watchEffect(async () => {
  const value = String(props.code || '').trim();
  if (!value) {
    svg.value = '';
    return;
  }
  const result = await qrSvg(value);
  // Si el código cambió mientras se generaba, se descarta este resultado.
  if (value === String(props.code || '').trim()) svg.value = result;
});
</script>

<template>
  <div class="qr-box">
    <!-- SVG generado por la librería qrcode a partir del código; no contiene texto del usuario. -->
    <div v-if="svg" class="qr-img" :style="{ width: `${size}px`, height: `${size}px` }" v-html="svg" />
    <div v-else class="qr-empty" :style="{ width: `${size}px`, height: `${size}px` }">Sin código</div>
    <div class="mono" style="font-size: 12px; letter-spacing: 1px; margin-top: 4px;">{{ code }}</div>
  </div>
</template>

<style scoped>
.qr-img :deep(svg) { width: 100%; height: 100%; display: block; }
.qr-empty { display: flex; align-items: center; justify-content: center; font-size: 12px; color: #666; border: 1px dashed #bbb; }
</style>

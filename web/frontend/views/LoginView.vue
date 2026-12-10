<script setup>
import { ref } from 'vue';
import BaseModal from '../components/BaseModal.vue';
import IonIcon from '../components/IonIcon.vue';
import { api, saveSession } from '../services/api';
import { useStore } from '../composables/useStore';

const { enterApp, toast } = useStore();

const email = ref('');
const password = ref('');
const showPass = ref(false);
const error = ref('');
const busy = ref(false);

const recoverOpen = ref(false);
const recoverEmail = ref('');
const recoverMsg = ref('');
const recoverErr = ref('');

async function submitLogin() {
  error.value = '';
  busy.value = true;
  try {
    const res = await api.post('/auth/login', { correo: email.value.trim(), password: password.value }, { auth: false });
    saveSession(res.token, res.usuario);
    toast(`Bienvenido, ${res.usuario.nombre}`, 'success');
    await enterApp(res.usuario);
  } catch (err) {
    error.value = err.message;
  } finally {
    busy.value = false;
  }
}

async function submitRecover() {
  recoverMsg.value = '';
  recoverErr.value = '';
  try {
    const res = await api.post('/auth/recuperar-password', { correo: recoverEmail.value }, { auth: false });
    recoverMsg.value = `${res.mensaje} (Código: ${res.codigo_demo})`;
  } catch (err) {
    recoverErr.value = err.message;
  }
}
</script>

<template>
  <section class="login-page">
    <div class="login-container">
      <div class="auth-header">
        <div class="logo-circle">
          <IonIcon name="cube" :size="40" />
        </div>
        <h1 class="app-title">Mi-Stock</h1>
        <p class="app-tagline">Gestión de inventario inteligente</p>
      </div>

      <div class="login-card">
        <h2>Iniciar Sesión</h2>
        <p class="subtitle">Ingresa tus credenciales para continuar</p>

        <form @submit.prevent="submitLogin">
          <div class="form-group">
            <label class="field-label" for="loginEmail">Correo electrónico</label>
            <div class="input-box">
              <span class="left-icon"><IonIcon name="mail" :size="18" /></span>
              <input
                id="loginEmail"
                v-model="email"
                type="email"
                placeholder="correo@ejemplo.com"
                required
                autocomplete="email"
              />
            </div>
          </div>

          <div class="form-group">
            <label class="field-label" for="loginPassword">Contraseña</label>
            <div class="input-box">
              <span class="left-icon"><IonIcon name="lock" :size="18" /></span>
              <input
                id="loginPassword"
                v-model="password"
                :type="showPass ? 'text' : 'password'"
                placeholder="Ingresa tu contraseña"
                required
                autocomplete="current-password"
              />
              <button type="button" class="eye" :title="showPass ? 'Ocultar' : 'Mostrar'" @click="showPass = !showPass">
                <IonIcon :name="showPass ? 'eyeOff' : 'eye'" :size="18" />
              </button>
            </div>
          </div>

          <div v-if="error" class="badge badge-danger" style="width: 100%; justify-content: center; padding: 8px; margin-bottom: 12px;">
            {{ error }}
          </div>

          <button type="submit" class="btn btn-primary" style="width: 100%; height: 48px; font-size: 15px;" :disabled="busy">
            {{ busy ? 'Ingresando...' : 'Ingresar' }}
          </button>
        </form>

        <div style="text-align: right; margin-top: 12px;">
          <button type="button" style="font-size: 12.5px; color: var(--primary-light);" @click="recoverOpen = true">
            ¿Olvidaste tu contraseña?
          </button>
        </div>

      </div>

      <div class="auth-footer">
        <IonIcon name="shield" :size="14" />
        <span>Acceso seguro a tu inventario</span>
      </div>
    </div>

    <BaseModal :open="recoverOpen" title="Recuperar contraseña" @close="recoverOpen = false">
      <form @submit.prevent="submitRecover">
        <p style="font-size: 13px; color: var(--text2); margin-bottom: 14px;">
          Ingresa tu correo registrado para recibir un código temporal de recuperación.
        </p>
        <div class="form-group">
          <label class="field-label">Correo electrónico</label>
          <input v-model="recoverEmail" class="input" type="email" required placeholder="correo@ejemplo.com" />
        </div>
        <div v-if="recoverMsg" class="badge badge-success" style="white-space: normal; padding: 8px; margin-bottom: 12px;">{{ recoverMsg }}</div>
        <div v-if="recoverErr" class="badge badge-danger" style="margin-bottom: 12px;">{{ recoverErr }}</div>
        <div style="display: flex; justify-content: flex-end; gap: 10px;">
          <button type="button" class="btn btn-secondary" @click="recoverOpen = false">Cerrar</button>
          <button type="submit" class="btn btn-primary">Enviar</button>
        </div>
      </form>
    </BaseModal>
  </section>
</template>

# Mi-Stock Mobile (Android nativa)

App Android para operarios de Mi-Stock, basada en el proyecto StockPro (Java + WebView). La interfaz es la de la app Expo anterior: mismas pantallas, colores (`theme.js`: `#0A1628`, `#1E88E5`...) e íconos Ionicons. La parte nativa en Java hace lo que el navegador no puede: llamadas a la API, guardar el token cifrado, escanear códigos y mandar la sesión al reloj.

Reemplaza a la app Expo: mismas rutas y nombres de campos de la API (documentación del equipo web), mismo flujo y mismo contrato con el smartwatch de `../smartwatch/`.

## Qué hace

Aviso de privacidad (solo la primera vez) → inicio de sesión → elegir sucursal → inicio con:

- Sucursal activa (Cambiar) y estado del reloj (Sincronizar).
- Acciones rápidas: Escanear (escáner de Google Play services), Entrada, Salida, Historial, y Buscar manualmente.
- Stock bajo (alertas no leídas), detalle del producto, registrar entradas y salidas, alertas y kardex por producto.

## Estructura

```
mobile/
├─ app/build.gradle                 applicationId com.mistock.mobile, URL de la API, firma
├─ app/debug.keystore               copia de smartwatch/app/debug.keystore (ver "Reloj")
├─ app/src/main/assets/fonts/       Ionicons.ttf (de @expo/vector-icons, licencia MIT)
└─ app/src/main/
   ├─ assets/                       interfaz (HTML/CSS/JS)
   │  ├─ index.html, style.css      pantallas y estilos de Mi-Stock
   │  └─ js/
   │     ├─ api.js                  rutas, parámetros, errores y normalizadores de la API
   │     ├─ bridge.js               puente con Java (y modo navegador para pruebas)
   │     └─ app.js                  navegación y lógica de pantallas
   └─ java/com/mistock/mobile/
      ├─ MainActivity.java          WebView, márgenes del sistema y botón Atrás
      ├─ NativeBridge.java          HTTP, sesión, escáner, vibración, reloj
      ├─ SecureStore.java           token/usuario/sucursal cifrados con Android Keystore
      ├─ WearSync.java              envía la sesión al reloj (Data Layer)
      └─ MiStockWearableService.java responde el ping de diagnóstico del reloj
```

Las rutas de la API están en `assets/js/api.js` (`ENDPOINTS` y `QUERY`). Si cambian, cámbialas también en `smartwatch/app/src/main/java/com/mistock/mobile/wear/ApiRoutes.kt`.

## Compilar e instalar

Requisitos: JDK 17 o más nuevo, Android SDK con la plataforma 37 (Android Studio lo instala al abrir la carpeta `mobile/`).

```powershell
cd mobile
.\gradlew.bat assembleDebug          # APK: app\build\outputs\apk\debug\app-debug.apk
.\gradlew.bat installDebug           # instala en el teléfono conectado por USB
```

O abre la carpeta `mobile/` en Android Studio y presiona Run.

## URL de la API

- La app trae la URL de `gradle.properties` (`MISTOCK_API_BASE_URL`, por defecto `https://api.mi-stock.com/api/v1`).
- La build debug usa, si existe, `mistock.debugApiBaseUrl` de `mobile/local.properties` (archivo local, no se sube): por ejemplo `mistock.debugApiBaseUrl=http://192.168.0.142:3000/api/v1`.
- Para compilar con otra: `.\gradlew.bat assembleDebug -PMISTOCK_API_BASE_URL=http://192.168.1.50:3000/api/v1`
- **Sin recompilar:** en la pantalla de inicio de sesión toca **Servidor: …** y escribe la URL. "Predeterminado" vuelve a la de la compilación.

La app manda esta misma URL al reloj, así que el reloj siempre usa el mismo servidor que el teléfono.

## Probar con el backend simulado

El teléfono y la PC deben estar en la misma red Wi-Fi (si Windows pregunta por Node.js en el firewall, permite redes privadas).

```powershell
node mock-server/server.js           # desde la raíz del repo; imprime la IP de tu PC
```

En la app: **Servidor** → `http://IP-DE-TU-PC:3000/api/v1` (emulador: `http://10.0.2.2:3000/api/v1`) → usuario `operario@mistock.com` / `MiPassword123`.

**Vista previa en el navegador** (sin teléfono): sirve la carpeta `app/src/main/assets` (por ejemplo `python -m http.server 8090` dentro de ella) y abre `http://localhost:8090` (o `http://localhost:8090/?demo` para entrar solo) con la vista móvil del navegador. Usa `http://localhost:3000/api/v1`, el escáner pide el código con un cuadro de texto y el reloj aparece como no disponible.

## Reloj (Samsung Galaxy Watch6 y otros Wear OS)

Al elegir sucursal, y cada vez que tocas **Sincronizar**, la app publica token, sucursal, usuario y URL de la API en `/mistock/v1/session`. El reloj la recibe aunque esté apagado en ese momento. Al cerrar sesión, o si la API responde 401, el reloj también pierde la sesión.

Para que funcione:

1. **Mismo applicationId y misma firma** en teléfono y reloj (`com.mistock.mobile` y `app/debug.keystore`, copia de `smartwatch/app/debug.keystore`). Si se firman distinto, el reloj no recibe nada. Para release firma ambas apps con el mismo keystore de producción.
2. **Reloj emparejado** con el teléfono: el Galaxy Watch6 se empareja con la app **Galaxy Wearable** (en teléfonos que no son Samsung, instala Galaxy Wearable y el plugin del Watch6 desde Play Store). Otros relojes Wear OS usan la app Wear OS by Google.
3. **App del reloj instalada** en el reloj (`smartwatch/`). En el Galaxy Watch6:
   - Ajustes → Información del reloj → Información del software → toca 7 veces **Versión de software** para activar Opciones de desarrollador.
   - Ajustes → Opciones de desarrollador → activa **Depuración ADB** y **Depuración inalámbrica** (reloj y PC en la misma red Wi-Fi).
   - En Depuración inalámbrica → **Vincular nuevo dispositivo**, y en la PC:
     ```powershell
     adb pair IP-DEL-RELOJ:PUERTO-DE-VINCULACION    # escribe el código que muestra el reloj
     adb connect IP-DEL-RELOJ:PUERTO                 # el puerto que aparece en Depuración inalámbrica
     adb -s IP-DEL-RELOJ:PUERTO install -r smartwatch\app\build\outputs\apk\debug\app-debug.apk
     ```

Luego inicia sesión en el teléfono y elige sucursal: en Inicio debe aparecer "Reloj: Galaxy Watch6 … · sesión enviada" y el reloj muestra el usuario y la sucursal. Desde el diagnóstico del reloj, "ping con el teléfono" debe responder.

## Notificaciones de stock bajo (teléfono y reloj)

La app publica una notificación de Android por cada alerta nueva de `/notificaciones/no-leidas` de la sucursal activa (`AlertNotifier.java`). Revisa al abrir la app, cada 30 s mientras está en Inicio, después de cada movimiento y, con la app cerrada, cada ~15 min (`AlertJobService.java`; Android puede retrasarlo para ahorrar batería). Tocar la notificación abre Alertas; marcar una alerta como leída quita su notificación.

**En el reloj** las muestra Galaxy Wearable, que reenvía las notificaciones del teléfono (la app del reloj no cambia):

- En Android 13+ acepta el permiso de notificaciones la primera vez que entras.
- Galaxy Wearable → Configuración del reloj → Notificaciones → **Mi-Stock** activado.
- El Galaxy Watch solo muestra notificaciones del teléfono cuando **no** lo estás usando (pantalla apagada), salvo que actives "Mostrar notificaciones del teléfono en el reloj · Incluso mientras usas el teléfono" en esa misma sección.

## Notas

- `android:usesCleartextTraffic="true"` existe para el backend simulado por `http` en la red local. Con el backend real (`https`) no hace falta.
- El token nunca pasa por `fetch` ni por `localStorage`: se guarda cifrado en Java y solo se agrega a peticiones hacia la URL de la API configurada.
- La app Expo anterior está en el historial de git (`master`, carpeta `mobile/`).

package com.mistock.mobile.wear

import android.content.Context
import android.net.Uri
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject

/** Cliente HTTP del reloj. Usa el token, la sucursal y la URL que envió el teléfono. */
object ApiClient {
    private val executor = Executors.newFixedThreadPool(2)
    private val JSON = "application/json; charset=utf-8".toMediaType()
    private val http = OkHttpClient.Builder()
        .connectTimeout(60, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        // Un POST de inventario nunca se reintenta solo: evita movimientos duplicados.
        .retryOnConnectionFailure(false)
        .build()

    // Las consultas (GET) sí se reintentan: si el servidor cerró una conexión inactiva
    // (Node lo hace a los 5 s), OkHttp abre otra en vez de fallar con
    // "unexpected end of stream". Comparte el pool de conexiones con `http`.
    private val httpRead = http.newBuilder()
        .retryOnConnectionFailure(true)
        .build()

    data class Result(val body: String, val status: Int)

    /** Error HTTP con el código para que la pantalla decida qué hacer. */
    class ApiException(val status: Int, message: String) : IOException(message)

    fun list(
        context: Context,
        path: String,
        params: Map<String, String> = emptyMap(),
        callback: (Result?, String?) -> Unit,
    ) = request(context, "GET", path, params, null, emptyMap()) { result, error ->
        callback(result, error?.message)
    }

    fun patch(context: Context, path: String, callback: (Result?, Exception?) -> Unit) =
        request(context, "PATCH", path, emptyMap(), JSONObject(), emptyMap(), callback)

    /** Ejecuta en segundo plano. El callback también corre en segundo plano: usa runOnUiThread. */
    fun request(
        context: Context,
        method: String,
        path: String,
        params: Map<String, String>,
        body: JSONObject?,
        headers: Map<String, String>,
        callback: (Result?, Exception?) -> Unit,
    ) {
        val appContext = context.applicationContext
        executor.execute {
            try {
                callback(execute(appContext, method, path, params, body, headers), null)
            } catch (error: Exception) {
                callback(null, error)
            }
        }
    }

    private fun execute(
        context: Context,
        method: String,
        path: String,
        params: Map<String, String>,
        body: JSONObject?,
        headers: Map<String, String>,
    ): Result {
        val token = SessionStore.token(context)
        val branchId = SessionStore.branchId(context)
        if (token == null || branchId == null) {
            throw IOException("Inicia sesión y elige sucursal en la app Mi-Stock del teléfono.")
        }
        val base = SessionStore.apiBaseUrl(context)
        if (base.isBlank()) throw IOException("El teléfono no envió la URL de la API.")

        val query = LinkedHashMap(params)
        if (method == "GET") query.putIfAbsent(ApiRoutes.Q_BRANCH, branchId)
        val uri = Uri.parse(base + path).buildUpon()
            .also { b -> query.forEach { (k, v) -> b.appendQueryParameter(k, v) } }
            .build()

        val requestBody = body?.toString()?.toRequestBody(JSON)
            ?: if (method == "GET") null else ByteArray(0).toRequestBody(null)
        val request = Request.Builder()
            .url(uri.toString())
            .method(method, requestBody)
            .header("Accept", "application/json")
            .header("Authorization", "Bearer $token")
            .apply { headers.forEach { (k, v) -> header(k, v) } }
            .build()

        val client = if (method == "GET") httpRead else http
        client.newCall(request).execute().use { response ->
            val status = response.code
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                val serverMessage = try { JSONObject(text).optString("mensaje", "") } catch (_: Exception) { "" }
                if (status == 401) SessionStore.clear(context)
                throw ApiException(status, when (status) {
                    401 -> "La sesión venció. Vuelve a iniciar sesión en el teléfono."
                    403 -> "No tienes permiso para esta operación."
                    404 -> serverMessage.ifBlank { "Recurso no encontrado." }
                    else -> serverMessage.ifBlank { "La API respondió HTTP $status." }
                })
            }
            return Result(text, status)
        }
    }

    /** Extrae el arreglo de {productos:[..]}, {notificaciones:[..]}, {data:[..]} o [..]. */
    fun parseList(body: String): List<JSONObject> {
        val trimmed = body.trim()
        val array: JSONArray = if (trimmed.startsWith("[")) {
            JSONArray(trimmed)
        } else {
            val root = JSONObject(trimmed)
            val preferred = listOf("productos", "notificaciones", "movimientos", "inventario", "data", "items", "results")
                .firstNotNullOfOrNull { key ->
                    root.optJSONArray(key) ?: root.optJSONObject(key)?.optJSONArray("data")
                }
            preferred ?: root.keys().asSequence().mapNotNull { root.optJSONArray(it) }.firstOrNull() ?: JSONArray()
        }
        return (0 until array.length()).mapNotNull { array.optJSONObject(it) }
    }

    /** Primer valor no vacío entre varias claves (nombres de la documentación y alternativos). */
    fun JSONObject.text(vararg keys: String): String =
        keys.firstNotNullOfOrNull { key -> optString(key, "").takeIf { it.isNotBlank() && it != "null" } }.orEmpty()

    fun JSONObject.value(vararg keys: String): Any? =
        keys.firstNotNullOfOrNull { key -> opt(key)?.takeIf { it != JSONObject.NULL } }

    fun JSONObject.id(): String = text("_id", "id")
}

package com.lap.agent

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * ADR-0012 — the 32-byte data key that seals sensitive columns in the device database.
 *
 * The key never exists on disk in the clear. A random data key is generated once, wrapped with an
 * AES-GCM key that lives in the Android Keystore (hardware-backed where the device has it, and not
 * exportable either way), and only the wrapped form is stored. The WebView receives the data key
 * once per launch and keeps it in memory, because sealing a column per bridge call would cost a
 * JNI round trip per value.
 *
 * Destroying the wrapping key (remote wipe, sign-out) makes the stored blob and every sealed
 * value in the database permanently unreadable, which is the point.
 */
interface KeyWrapper {
    fun wrap(plain: ByteArray): ByteArray
    fun unwrap(wrapped: ByteArray): ByteArray
    fun destroy()
}

/** Wraps with an AES-GCM key held by the Android Keystore. Needs a real device or emulator. */
class AndroidKeystoreWrapper(private val alias: String = "lap-device-key-v1") : KeyWrapper {

    private fun keyStore(): KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun wrappingKey(): SecretKey {
        val store = keyStore()
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(
                alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build(),
        )
        return generator.generateKey()
    }

    override fun wrap(plain: ByteArray): ByteArray {
        val cipher = Cipher.getInstance(TRANSFORM).apply { init(Cipher.ENCRYPT_MODE, wrappingKey()) }
        return cipher.iv + cipher.doFinal(plain)
    }

    override fun unwrap(wrapped: ByteArray): ByteArray {
        val cipher = Cipher.getInstance(TRANSFORM).apply {
            init(
                Cipher.DECRYPT_MODE, wrappingKey(),
                GCMParameterSpec(TAG_BITS, wrapped, 0, IV_BYTES),
            )
        }
        return cipher.doFinal(wrapped, IV_BYTES, wrapped.size - IV_BYTES)
    }

    override fun destroy() {
        val store = keyStore()
        if (store.containsAlias(alias)) store.deleteEntry(alias)
    }

    private companion object {
        const val TRANSFORM = "AES/GCM/NoPadding"
        const val IV_BYTES = 12
        const val TAG_BITS = 128
    }
}

class DeviceKeyStore(
    private val prefs: SharedPreferences,
    private val wrapper: KeyWrapper,
    private val random: SecureRandom = SecureRandom(),
) {
    /**
     * The data key as base64, created on first use. Returns null when the Keystore cannot supply
     * it (a broken or reset keystore): the app then runs without sealing and says so (I-13),
     * rather than inventing a key that will not survive the next launch.
     */
    @Synchronized
    fun dataKeyBase64(): String? = try {
        val stored = prefs.getString(PREF_KEY, null)
        val key = if (stored != null) {
            wrapper.unwrap(Base64.decode(stored, Base64.NO_WRAP))
        } else {
            ByteArray(KEY_BYTES).also { random.nextBytes(it) }.also { fresh ->
                // commit(), not apply(): the key must be durable before anything is sealed with it.
                check(prefs.edit().putString(PREF_KEY, Base64.encodeToString(wrapper.wrap(fresh), Base64.NO_WRAP)).commit())
            }
        }
        Base64.encodeToString(key, Base64.NO_WRAP)
    } catch (e: Exception) {
        null
    }

    /** Remote wipe: forget the wrapped key and destroy the wrapping key. Idempotent. */
    @Synchronized
    fun destroy(): Boolean = try {
        val removed = prefs.edit().remove(PREF_KEY).commit()
        wrapper.destroy()
        removed
    } catch (e: Exception) {
        false
    }

    companion object {
        private const val PREF_KEY = "wrapped_data_key"
        private const val KEY_BYTES = 32

        fun forContext(context: Context): DeviceKeyStore = DeviceKeyStore(
            context.getSharedPreferences("lap_device_key", Context.MODE_PRIVATE),
            AndroidKeystoreWrapper(),
        )
    }
}

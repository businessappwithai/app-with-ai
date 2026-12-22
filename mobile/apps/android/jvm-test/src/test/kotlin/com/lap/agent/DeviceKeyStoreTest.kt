package com.lap.agent

import android.app.Activity
import android.content.Context
import android.util.Base64
import android.webkit.WebView
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * ADR-0012. Runs the key-handling logic that ships, with a JCE AES-GCM wrapper standing in for the
 * Android Keystore. Robolectric has no `AndroidKeyStore` provider, so what this proves is the
 * lifecycle (create once, survive a restart, destroy on wipe, degrade when the wrapper fails) and
 * what reaches the bridge. It does NOT prove hardware backing or that the real Keystore accepts
 * `AndroidKeystoreWrapper`'s parameters; only a device can.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class DeviceKeyStoreTest {

    /** Wraps like the Keystore wrapper does (iv || ciphertext) but with an in-memory key. */
    private class JceWrapper : KeyWrapper {
        var key: SecretKey? = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        var broken = false

        override fun wrap(plain: ByteArray): ByteArray {
            check(!broken)
            val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key) }
            return c.iv + c.doFinal(plain)
        }

        override fun unwrap(wrapped: ByteArray): ByteArray {
            check(!broken)
            val k = key ?: error("key destroyed")
            val c = Cipher.getInstance("AES/GCM/NoPadding").apply {
                init(Cipher.DECRYPT_MODE, k, GCMParameterSpec(128, wrapped, 0, 12))
            }
            return c.doFinal(wrapped, 12, wrapped.size - 12)
        }

        override fun destroy() { key = null }
    }

    private lateinit var context: Context
    private lateinit var wrapper: JceWrapper

    @Before
    fun setUp() {
        context = Robolectric.buildActivity(Activity::class.java).setup().get()
        context.getSharedPreferences("lap_device_key", Context.MODE_PRIVATE).edit().clear().commit()
        wrapper = JceWrapper()
    }

    private fun store() = DeviceKeyStore(
        context.getSharedPreferences("lap_device_key", Context.MODE_PRIVATE), wrapper, SecureRandom(),
    )

    @Test
    fun `creates a 32 byte key and returns the same one on every later launch`() {
        val first = store().dataKeyBase64()!!
        assertEquals(32, Base64.decode(first, Base64.NO_WRAP).size)
        assertEquals(first, store().dataKeyBase64())      // a fresh instance is a restarted app
    }

    @Test
    fun `never writes the key in the clear`() {
        val key = store().dataKeyBase64()!!
        val stored = context.getSharedPreferences("lap_device_key", Context.MODE_PRIVATE)
            .getString("wrapped_data_key", null)!!
        assertNotEquals(key, stored)
        assertFalse(stored.contains(key))
        assertArrayEquals(
            Base64.decode(key, Base64.NO_WRAP), wrapper.unwrap(Base64.decode(stored, Base64.NO_WRAP)),
        )
    }

    @Test
    fun `different installs get different keys`() {
        val a = store().dataKeyBase64()
        context.getSharedPreferences("lap_device_key", Context.MODE_PRIVATE).edit().clear().commit()
        assertNotEquals(a, store().dataKeyBase64())
    }

    @Test
    fun `wipe destroys the wrapping key and the stored blob so the old key cannot come back`() {
        val before = store().dataKeyBase64()!!
        assertTrue(store().destroy())
        assertNull(
            context.getSharedPreferences("lap_device_key", Context.MODE_PRIVATE)
                .getString("wrapped_data_key", null),
        )
        assertNull(wrapper.key)
        // The wrapper is gone, so there is no way to produce the old key again: the data is lost.
        wrapper.key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        assertNotEquals(before, store().dataKeyBase64())
    }

    @Test
    fun `degrades to no key when the keystore fails instead of throwing`() {
        wrapper.broken = true
        assertNull(store().dataKeyBase64())
        assertTrue(store().destroy())      // a wipe still removes the stored blob
    }

    @Test
    fun `a wrapped blob that was tampered with is not accepted as a key`() {
        store().dataKeyBase64()
        val prefs = context.getSharedPreferences("lap_device_key", Context.MODE_PRIVATE)
        val blob = Base64.decode(prefs.getString("wrapped_data_key", null), Base64.NO_WRAP)
        blob[blob.size - 1] = (blob[blob.size - 1].toInt() xor 1).toByte()
        prefs.edit().putString("wrapped_data_key", Base64.encodeToString(blob, Base64.NO_WRAP)).commit()
        assertNull(store().dataKeyBase64())
    }

    @Test
    fun `the bridge hands the key to JS and wipes it on request`() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val webView = WebView(activity).also { activity.setContentView(it) }
        val bridge = AgentBridge(activity, webView, lazyOf(store()))
        val key = bridge.deviceKey()
        assertEquals(32, Base64.decode(key, Base64.NO_WRAP).size)
        assertEquals(key, bridge.deviceKey())
        assertTrue(bridge.wipeDeviceKey())
        wrapper.broken = true
        assertEquals("", bridge.deviceKey())      // no key is reported as empty, never as an error
        bridge.shutdown()
    }
}

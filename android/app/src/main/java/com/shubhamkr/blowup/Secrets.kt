package com.shubhamkr.blowup

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Bridge URL and secret; the secret is encrypted with an AES-GCM key that never leaves Android Keystore. */
object Secrets {
    private const val ALIAS = "bridge-secret"

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build())
        }.generateKey()
    }

    private fun prefs(c: Context) = c.getSharedPreferences("bridge", Context.MODE_PRIVATE)

    fun save(c: Context, url: String, secret: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        val enc = cipher.doFinal(secret.toByteArray())
        val b64 = Base64.getEncoder()
        prefs(c).edit().putString("url", url).putString("iv", b64.encodeToString(cipher.iv))
            .putString("secret", b64.encodeToString(enc)).apply()
    }

    /** URL and secret, or null when not saved (or the key was lost, e.g. after clearing app data). */
    fun load(c: Context): Pair<String, String>? = runCatching {
        val p = prefs(c)
        val url = p.getString("url", null) ?: return null
        val b64 = Base64.getDecoder()
        val iv = b64.decode(p.getString("iv", null) ?: return null)
        val enc = b64.decode(p.getString("secret", null) ?: return null)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv)) }
        url to String(cipher.doFinal(enc))
    }.getOrNull()
}

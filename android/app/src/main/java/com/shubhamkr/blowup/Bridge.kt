package com.shubhamkr.blowup

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** Only an Apps Script web app gets the secret. */
fun bridgeUrlOk(u: String): Boolean = runCatching {
    val url = URL(u)
    url.protocol == "https" && url.host == "script.google.com" && url.path.startsWith("/macros/s/") && url.path.endsWith("/exec")
}.getOrDefault(false)

/** Apps Script answers from script.googleusercontent.com (or script.google.com); any other redirect is refused. */
fun redirectOk(u: String): Boolean = runCatching {
    val url = URL(u)
    url.protocol == "https" && url.host in setOf("script.googleusercontent.com", "script.google.com")
}.getOrDefault(false)

/** The sheet bridge (docs/superpowers/specs/2026-12-05-sheet-bridge-design.md). Call off the main thread. */
class Bridge(private val url: String, private val secret: String) : Send {
    fun setup(): JSONObject = call(JSONObject().put("op", "setup"))

    override fun append(tab: String, rows: List<List<Any>>): Reply = try {
        parseReply(call(JSONObject().put("op", "append").put("tab", tab).put("rows", JSONArray(rows.map(::JSONArray)))))
    } catch (e: IOException) {
        Reply.Retry("network: ${e.message}")
    } catch (e: JSONException) {
        Reply.Retry("unreadable reply")
    }

    private fun call(body: JSONObject): JSONObject {
        if (!bridgeUrlOk(url)) throw IOException("not an Apps Script web app URL")
        body.put("secret", secret)
        var c = open(url).apply {
            requestMethod = "POST"
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
        }
        c.outputStream.use { it.write(body.toString().toByteArray()) }
        // Apps Script runs doPost, then answers 302 to a URL that serves the result to a plain GET.
        if (c.responseCode in 300..399) {
            val next = c.getHeaderField("Location") ?: throw IOException("redirect without Location")
            if (!redirectOk(next)) throw IOException("redirect to an unexpected host")
            c.disconnect()
            c = open(next)
        }
        try {
            return c.inputStream.bufferedReader().use { JSONObject(it.readText()) }
        } finally {
            c.disconnect()
        }
    }

    private fun open(u: String) = (URL(u).openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = 20_000
        readTimeout = 60_000
    }
}

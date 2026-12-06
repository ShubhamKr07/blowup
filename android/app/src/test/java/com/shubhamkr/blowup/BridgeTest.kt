package com.shubhamkr.blowup

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeTest {
    @Test
    fun secretGoesOnlyToAnAppsScriptWebApp() {
        assertTrue(bridgeUrlOk("https://script.google.com/macros/s/AKfyEXAMPLE/exec"))
        assertFalse(bridgeUrlOk("http://script.google.com/macros/s/AKfyEXAMPLE/exec"))
        assertFalse(bridgeUrlOk("https://script.google.com.evil.example/macros/s/x/exec"))
        assertFalse(bridgeUrlOk("https://evil.example/macros/s/x/exec"))
        assertFalse(bridgeUrlOk("https://script.google.com/home"))
        assertFalse(bridgeUrlOk("not a url"))
    }

    @Test
    fun redirectMustStayOnAppsScriptHosts() {
        assertTrue(redirectOk("https://script.googleusercontent.com/macros/echo?user_content_key=x"))
        assertFalse(redirectOk("https://evil.example/echo"))
        assertFalse(redirectOk("http://script.googleusercontent.com/macros/echo"))
    }
}

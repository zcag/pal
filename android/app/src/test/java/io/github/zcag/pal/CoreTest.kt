package io.github.zcag.pal

import org.junit.Assert.*
import org.junit.Test

class CoreTest {
    private val ca = "ab".repeat(32)

    @Test fun addresses() {
        assertEquals("https://pal.example", serverUrl(" pal.example/ "))
        assertEquals("http://100.64.0.1:7373", serverUrl("http://100.64.0.1:7373/x?y"))
        for (bad in listOf("", "ftp://a", "https://me@a.example", "two words")) assertNull(bad, serverUrl(bad))
    }

    @Test fun pairings() {
        val want = Pairing("https://pal.example", ca, "0123456789")
        assertEquals(want, Pairing.parse("https://pal.example/app#ca=$ca&token=0123456789"))
        assertEquals(want, Pairing.parse("pal://pair?url=https%3A%2F%2Fpal.example&ca=$ca&token=0123456789"))
        assertEquals(Pairing("http://box:7373", null, null), Pairing.parse("http://box:7373/app"))
        for (bad in listOf("https://pal.example/", "pal://open/a/b", "pal://pair?url=nope%20x", "https://pal.example/app#ca=12", "https://pal.example/app#token=a%3Bb%3Bc%3Bd%3B")) assertNull(bad, Pairing.parse(bad))
    }

    @Test fun releases() {
        val r = Release.parse("""{"versionCode":9,"versionName":"0.9","apk":"/app/pal.apk","sha256":"AB","notes":[{"v":9,"text":"new"},{"v":7,"text":"old"}]}""")
        assertEquals(listOf("new"), r.changes(7))
        assertEquals("ab", r.sha256)
        assertThrows(IllegalArgumentException::class.java) { Release.parse("""{"versionCode":9,"apk":"//evil.example/a.apk","sha256":"ab"}""") }
        assertNull(apkProblem("a", setOf("k"), "a", setOf("k")))
        assertNotNull(apkProblem("a", setOf("k"), "b", setOf("k")))
        assertNotNull(apkProblem("a", setOf("k"), "a", setOf("other")))
        assertNotNull(apkProblem("a", emptySet(), "a", emptySet()))
    }

    @Test fun cards() {
        val c = Card.parse("""{"cards":[{"label":"Weather","value":"6","urgent":false,"link":"pal://bar/weather/now"}]}""").single()
        assertEquals("6", c.value)
        assertNull(c.sub)
        assertEquals(emptyList<Card>(), Card.parse("nonsense"))
        assertEquals(2 to 0, cardGrid(240, 40))
        assertEquals(2 to 1, cardGrid(240, 134))
        assertEquals(1 to 3, cardGrid(110, 282))
    }

    @Test fun `a link that acts is told from one that opens a place`() {
        for (l in listOf("pal://run/a/b/c", "pal://hue/off", "pal://bar/a/b?action=x", "pal://copy?text=a")) assertEquals(l, true, acts(l))
        for (l in listOf("pal://open/a/b?q=x", "pal://bar/a/b", "pal://settings/general", "pal://open", "")) assertFalse(l, acts(l))
        assertEquals(true, opens("https://pal.example"))
        assertFalse(opens("intent://x#Intent;end"))
    }

    @Test fun `only the server's own origins hold the bridge`() {
        assertEquals(setOf("https://pal.example"), bridgeOrigins("https://pal.example"))
        assertEquals(setOf("http://box:7373", "https://box"), bridgeOrigins("http://box:7373"))
        assertFalse(Gate(Any(), "s").startScript(setOf("https://pal.example")).contains("https://other"))
    }
}

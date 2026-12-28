package io.github.zcag.pal

import android.content.Context
import kotlin.properties.ReadWriteProperty
import kotlin.reflect.KProperty

class Prefs(c: Context) {
    private val p = c.getSharedPreferences("pal", Context.MODE_PRIVATE)

    var server by string()
    var pin by string()
    var lookDark by string()
    var lookLight by string()
    var lookPinned by string()
    var release by string()
    var checkedAt by string()
    var seenAt by string()
    var cards by string()
    var cardsTag by string()
    var cardsAt by string()
    var chips by string()
    var tiles by string()
    /** The bar items widgets show, `{ widgetId: { key, title } }`, and their cards. */
    var items by string()
    var itemCards by string()

    fun pinFor(host: String?) = pin?.split(" ")?.takeIf { it[0] == host }?.get(1)

    private fun string() = object : ReadWriteProperty<Any, String?> {
        override fun getValue(thisRef: Any, property: KProperty<*>) = p.getString(property.name, null)
        override fun setValue(thisRef: Any, property: KProperty<*>, value: String?) =
            p.edit().putString(property.name, value).apply()
    }
}

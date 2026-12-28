package io.github.zcag.pal

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import kotlin.concurrent.thread

/** What pal does out of sight: the widget's cards, and its own update. */
class Keep : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        thread {
            CardsWidget.refresh(this)
            if (Updater.due(this)) Updater.checkNow(this)
            val away = System.currentTimeMillis() - (Prefs(this).seenAt?.toLongOrNull() ?: 0)
            jobFinished(params, false)
            if (!MainActivity.shown && away > AWAY) Updater.install(applicationContext, asked = false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters) = false

    companion object {
        private const val AWAY = 10 * 60_000L

        fun schedule(c: Context) {
            val widgets = AppWidgetManager.getInstance(c).getAppWidgetIds(ComponentName(c, CardsWidget::class.java)).isNotEmpty()
            val every = if (widgets) 15 * 60_000L else 3 * 3600_000L
            val jobs = c.getSystemService(JobScheduler::class.java)
            if (jobs.getPendingJob(1)?.intervalMillis == every) return
            jobs.schedule(JobInfo.Builder(1, ComponentName(c, Keep::class.java)).setPeriodic(every).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build())
        }
    }
}

/** This app was just updated: its jobs and its widget go on. */
class Replaced : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        if (i.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        Keep.schedule(c)
        CardsWidget.draw(c)
    }
}

class SearchTile : TileService() {
    override fun onStartListening() {
        qsTile?.apply { state = Tile.STATE_INACTIVE; updateTile() }
    }

    @android.annotation.SuppressLint("StartActivityAndCollapseDeprecated")
    override fun onClick() {
        val i = MainActivity.search(this)
        if (Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(PendingIntent.getActivity(this, 1, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        else @Suppress("DEPRECATION") startActivityAndCollapse(i)
    }
}

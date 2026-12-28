package io.github.zcag.pal

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import kotlin.concurrent.thread

/** What pal does out of sight: the widget's cards, and fetching its own update. */
class Keep : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        thread {
            CardsWidget.refresh(this)
            ItemWidget.refresh(this)
            if (Updater.due(this)) Updater.checkNow(this)
            jobFinished(params, false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters) = false

    companion object {
        fun schedule(c: Context) {
            val widgets = listOf(CardsWidget::class.java, ItemWidget::class.java).any { AppWidgetManager.getInstance(c).getAppWidgetIds(ComponentName(c, it)).isNotEmpty() }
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
        SearchWidget.draw(c)
        ItemWidget.draw(c)
    }
}

class SearchTile : TileService() {
    override fun onStartListening() {
        qsTile?.apply { state = Tile.STATE_INACTIVE; updateTile() }
    }

    override fun onClick() = openFromTile(MainActivity.search(this), 1)
}

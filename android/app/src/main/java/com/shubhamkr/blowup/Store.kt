package com.shubhamkr.blowup

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray

data class RunInfo(val id: String, val prospects: List<String>, val region: String, val planned: Int)
data class Counts(val done: Int, val failed: Int)

/** Runs, their checks, and the outbox of bridge rows (spec 6). A check's rows are saved with its state in one transaction. */
class Store(c: Context) : SQLiteOpenHelper(c, "runs.db", null, 1), Queue {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE run(id TEXT PRIMARY KEY, prospects TEXT, region TEXT, planned INTEGER, ended INTEGER DEFAULT 0)")
        db.execSQL("CREATE TABLE chk(id INTEGER PRIMARY KEY AUTOINCREMENT, run TEXT, pos INTEGER, label TEXT, " +
            "state TEXT DEFAULT 'pending', reason TEXT DEFAULT '')")
        db.execSQL("CREATE TABLE outbox(id INTEGER PRIMARY KEY AUTOINCREMENT, chk INTEGER, tab TEXT, row TEXT, sent INTEGER DEFAULT 0)")
    }

    override fun onUpgrade(db: SQLiteDatabase, old: Int, new: Int) {}

    /** Saves the run and its planned checks; returns the check ids in plan order. */
    fun startRun(info: RunInfo, labels: List<String>): List<Long> = tx { db ->
        db.insertOrThrow("run", null, ContentValues().apply {
            put("id", info.id); put("prospects", info.prospects.joinToString("; ")); put("region", info.region)
            put("planned", info.planned)
        })
        labels.mapIndexed { i, label ->
            db.insertOrThrow("chk", null, ContentValues().apply { put("run", info.id); put("pos", i); put("label", label) })
        }
    }

    /** Marks a pending check done, flagged or failed and queues its rows, atomically. A finished check is never changed. */
    fun finish(checkId: Long, state: String, reason: String, rows: List<Pair<String, List<Any>>>): Boolean = tx { db ->
        val n = db.update("chk", ContentValues().apply { put("state", state); put("reason", reason) },
            "id=? AND state='pending'", arrayOf("$checkId"))
        if (n == 1) rows.forEach { (tab, row) -> queue(db, checkId, tab, row) }
        n == 1
    }

    /** A complete sweep in one transaction: the run, its checks all done, and their rows. Nothing is kept if any part fails. */
    fun saveComplete(info: RunInfo, labels: List<String>, rows: List<List<Pair<String, List<Any>>>>) = tx {
        startRun(info, labels).forEachIndexed { i, id -> check(finish(id, "done", "", rows[i])) { "check $id not saved" } }
    }

    fun queueRunRow(row: List<Any>) = tx { db -> queue(db, 0, RUNS, row) }

    fun runRowQueued(runId: String): Boolean = readableDatabase.rawQuery(
        "SELECT 1 FROM outbox WHERE tab=? AND row LIKE ?", arrayOf(RUNS, "[\"$runId\"%")).use { it.moveToFirst() }

    /** The newest run not yet closed, if any. */
    fun openRun(): RunInfo? = readableDatabase.rawQuery(
        "SELECT id, prospects, region, planned FROM run WHERE ended=0 ORDER BY id DESC LIMIT 1", null).use {
        if (!it.moveToFirst()) null
        else RunInfo(it.getString(0), it.getString(1).split("; "), it.getString(2), it.getInt(3))
    }

    fun endRun(runId: String) = tx { db -> db.update("run", ContentValues().apply { put("ended", 1) }, "id=?", arrayOf(runId)) }

    /** Done counts checks whose rows were accepted (done or flagged); failed counts failed checks. */
    fun counts(runId: String): Counts = readableDatabase.rawQuery(
        "SELECT SUM(state IN ('done','flagged')), SUM(state='failed') FROM chk WHERE run=?", arrayOf(runId)).use {
        it.moveToFirst(); Counts(it.getInt(0), it.getInt(1))
    }

    fun lastRun(): String? = readableDatabase.rawQuery("SELECT id FROM run ORDER BY id DESC LIMIT 1", null).use {
        if (it.moveToFirst()) it.getString(0) else null
    }

    /** "label: reason" for every flagged or failed check, in plan order. */
    fun problems(runId: String): List<String> = readableDatabase.rawQuery(
        "SELECT label, state, reason FROM chk WHERE run=? AND state IN ('flagged','failed') ORDER BY pos", arrayOf(runId)).use {
        generateSequence { if (it.moveToNext()) "${it.getString(1)} ${it.getString(0)}: ${it.getString(2)}" else null }.toList()
    }

    override fun pending(): List<Pending> = readableDatabase.rawQuery(
        "SELECT id, chk, tab, row FROM outbox WHERE sent=0 ORDER BY id", null).use {
        generateSequence {
            if (!it.moveToNext()) null
            else JSONArray(it.getString(3)).let { a ->
                Pending(it.getLong(0), it.getLong(1), it.getString(2), (0 until a.length()).map(a::get))
            }
        }.toList()
    }

    override fun sent(ids: Collection<Long>) = tx { db ->
        ids.forEach { db.update("outbox", ContentValues().apply { put("sent", 1) }, "id=?", arrayOf("$it")) }
    }

    override fun refuse(checkIds: Collection<Long>, reason: String) = tx { db ->
        checkIds.forEach { id ->
            db.delete("outbox", "chk=? AND sent=0", arrayOf("$id"))
            db.update("chk", ContentValues().apply { put("state", "failed"); put("reason", reason) }, "id=?", arrayOf("$id"))
        }
    }

    private fun queue(db: SQLiteDatabase, checkId: Long, tab: String, row: List<Any>) {
        db.insertOrThrow("outbox", null, ContentValues().apply {
            put("chk", checkId); put("tab", tab); put("row", JSONArray(row).toString())
        })
    }

    private fun <T> tx(block: (SQLiteDatabase) -> T): T {
        val db = writableDatabase
        db.beginTransaction()
        try {
            return block(db).also { db.setTransactionSuccessful() }
        } finally {
            db.endTransaction()
        }
    }
}

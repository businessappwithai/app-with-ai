package com.lap.agent

import android.telecom.Call
import android.telecom.CallScreeningService
import android.util.Log

/**
 * Part II §137 — the telephony seam.
 *
 * Cellular call automation depends on device, OEM and carrier capabilities, so this service does
 * the one thing that is portable: it identifies an incoming call and hands the number to the
 * agent as a *caller subject*, so memory and context are already warm if the user answers. It
 * does not answer calls itself — that is the Phase 7 spike, and the Agent Runtime stays
 * channel-independent either way.
 */
class AgentCallScreeningService : CallScreeningService() {

    override fun onScreenCall(callDetails: Call.Details) {
        val number = callDetails.handle?.schemeSpecificPart
        Log.i(TAG, "incoming call from ${number ?: "unknown"}")

        // Never silence or reject: screening here is for context, not for filtering.
        respondToCall(callDetails, CallResponse.Builder().build())

        if (number != null) CallerContext.remember(number)
    }

    private companion object {
        const val TAG = "LapTelecom"
    }
}

/** Shared with the WebView payload at session start (`subjectId`), so the caller's memory scope
 *  is populated before the first word (Part II §14, §131). */
object CallerContext {
    @Volatile
    private var lastCaller: String? = null

    fun remember(number: String) {
        lastCaller = number
    }

    fun consume(): String? {
        val value = lastCaller
        lastCaller = null
        return value
    }
}

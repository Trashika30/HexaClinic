import { NextRequest, NextResponse } from "next/server";
import { getState, updateState, addAuditLog } from "@/lib/store";
import { getCurrentUser } from "@/lib/auth";
import { readDb } from "@/lib/db";

export async function GET() {
  const state = getState();
  const db = readDb();

  // Merge in-memory logs and persistent DB logs (deduped by id, sorted newest first)
  const mergedMap = new Map<string, any>();
  for (const log of state.auditLogs) mergedMap.set(log.id, log);
  for (const log of db.auditLogs || []) {
    if (!mergedMap.has(log.id)) mergedMap.set(log.id, log);
  }

  const combinedLogs = Array.from(mergedMap.values())
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 200);

  return NextResponse.json({
    logs: combinedLogs,
    settings: {
      currentHospital: db.hospitalName || state.currentHospital,
      isTestMode: state.isTestMode,
      emailApproved: state.emailApprovalStatus,
      emailApprovedBy: state.emailApprovedBy,
      lastUpload: state.lastUploadTimestamp,
      lastScoring: db.lastScoredTimestamp || state.lastScoredTimestamp,
    },
  });
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    const actor = user?.username || "Authorized Staff";
    const body = await req.json();

    if (body.hospitalName) {
      updateState({ currentHospital: body.hospitalName });
      addAuditLog(actor, "SETTINGS_UPDATE", `Updated default hospital name to '${body.hospitalName}'`);
    }

    if (typeof body.isTestMode === "boolean") {
      updateState({ isTestMode: body.isTestMode });
      addAuditLog(actor, "SETTINGS_UPDATE", `Toggled test mode to ${body.isTestMode}`);
    }

    return NextResponse.json({ success: true, settings: getState() });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, canCoordinateCare } from "@/lib/auth";
import { applyCoordinationAction } from "@/lib/db";
import { getCaseUrgencyMetrics } from "@/lib/readmission-engine";
import { addAuditLog } from "@/lib/store";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  if (!canCoordinateCare(user.role)) {
    return NextResponse.json(
      { success: false, error: `Role '${user.role}' is read-only and cannot perform coordination actions.` },
      { status: 403 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { case_id, action, ...rest } = body;

    if (!case_id || !action) {
      return NextResponse.json(
        { success: false, error: "Both case_id and action are required." },
        { status: 400 }
      );
    }

    const result = applyCoordinationAction(
      case_id,
      { action, ...rest },
      user.username,
      user.role
    );

    if (!result.success || !result.caseRecord) {
      return NextResponse.json(
        { success: false, error: result.error || "Action failed" },
        { status: 404 }
      );
    }

    addAuditLog(
      user.username,
      "SETTINGS_UPDATE",
      `Readmission care coordination action '${action}' on ${result.caseRecord.patient_id} (${case_id}).`
    );

    return NextResponse.json({
      success: true,
      caseRecord: {
        ...result.caseRecord,
        urgency: getCaseUrgencyMetrics(result.caseRecord),
      },
      cases: result.cases.map((c) => ({ ...c, urgency: getCaseUrgencyMetrics(c) })),
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || "Coordination update failed" },
      { status: 500 }
    );
  }
}

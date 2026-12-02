import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, canConfigureThresholds } from "@/lib/auth";
import { saveReadmissionThresholds } from "@/lib/db";
import { getCaseUrgencyMetrics } from "@/lib/readmission-engine";
import { addAuditLog } from "@/lib/store";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  if (!canConfigureThresholds(user.role)) {
    return NextResponse.json(
      {
        success: false,
        error: `Forbidden: Role '${user.role}' cannot modify hospital risk thresholds. Requires CLINICAL_TRIAGE_LEAD or CLINIC_ADMIN.`,
      },
      { status: 403 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const highRiskMin = Number(body.highRiskMin);
    const mediumRiskMin = Number(body.mediumRiskMin);

    if (
      Number.isNaN(highRiskMin) ||
      Number.isNaN(mediumRiskMin) ||
      mediumRiskMin < 5 ||
      highRiskMin > 95 ||
      mediumRiskMin >= highRiskMin
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Thresholds must satisfy: 5 <= mediumRiskMin < highRiskMin <= 95.",
        },
        { status: 400 }
      );
    }

    const { thresholds, cases } = saveReadmissionThresholds(
      highRiskMin,
      mediumRiskMin,
      user.username
    );

    addAuditLog(
      user.username,
      "SETTINGS_UPDATE",
      `Updated readmission thresholds: High >= ${highRiskMin}, Medium >= ${mediumRiskMin}.`
    );

    return NextResponse.json({
      success: true,
      thresholds,
      cases: cases.map((c) => ({ ...c, urgency: getCaseUrgencyMetrics(c) })),
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || "Failed to update thresholds" },
      { status: 500 }
    );
  }
}

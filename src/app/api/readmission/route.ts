import { NextRequest, NextResponse } from "next/server";
import {
  getCurrentUser,
  canCoordinateCare,
  canConfigureThresholds,
  canViewUnmaskedPhi,
} from "@/lib/auth";
import {
  getReadmissionData,
  enrollOrUpdateReadmissionCase,
  searchPatientForDischargeIntake,
  seedClinicalTestScenariosInDb,
} from "@/lib/db";
import { getCaseUrgencyMetrics } from "@/lib/readmission-engine";
import { addAuditLog } from "@/lib/store";

function maskPhone(phone?: string | null): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (trimmed.length <= 4) return "****";
  return `***-***-${trimmed.slice(-4)}`;
}

function maskEmail(email?: string | null): string | null {
  if (!email || !email.includes("@")) return email ? "***" : null;
  const [local, domain] = email.split("@");
  return `${local[0] || "*"}***@${domain}`;
}

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const lookupQuery = searchParams.get("search_patient");
  if (lookupQuery !== null) {
    const matches = searchPatientForDischargeIntake(lookupQuery);
    return NextResponse.json({ success: true, matches });
  }

  const { cases, thresholds, hospital } = getReadmissionData();
  const canUnmask = canViewUnmaskedPhi(user.role);

  const enrichedCases = cases.map((c) => {
    const urgency = getCaseUrgencyMetrics(c);
    return {
      ...c,
      // Keep contact info masked when user lacks PHI view permission
      patient_phone: canUnmask ? c.patient_phone : maskPhone(c.patient_phone),
      patient_email: canUnmask ? c.patient_email : maskEmail(c.patient_email),
      masked_phone: maskPhone(c.patient_phone),
      masked_email: maskEmail(c.patient_email),
      urgency,
    };
  });

  const activeCases = enrichedCases.filter((c) => c.follow_up_status !== "completed");
  const summary = {
    total_cases: enrichedCases.length,
    active_cases: activeCases.length,
    high_risk_count: activeCases.filter((c) => c.risk_assessment.risk_category === "High").length,
    medium_risk_count: activeCases.filter((c) => c.risk_assessment.risk_category === "Medium").length,
    low_risk_count: activeCases.filter((c) => c.risk_assessment.risk_category === "Low").length,
    overdue_count: activeCases.filter((c) => c.urgency.is_overdue).length,
    escalated_count: activeCases.filter((c) => c.follow_up_status === "escalated").length,
    completed_count: enrichedCases.filter((c) => c.follow_up_status === "completed").length,
    incomplete_chart_count: activeCases.filter((c) => c.risk_assessment.missing_fields.length > 0).length,
    avg_completeness: enrichedCases.length
      ? Math.round(
          enrichedCases.reduce((acc, c) => acc + c.risk_assessment.completeness_percentage, 0) /
            enrichedCases.length
        )
      : 100,
  };

  return NextResponse.json({
    success: true,
    hospital,
    thresholds,
    summary,
    cases: enrichedCases,
    permissions: {
      username: user.username,
      name: user.name,
      role: user.role,
      canCoordinateCare: canCoordinateCare(user.role),
      canConfigureThresholds: canConfigureThresholds(user.role),
      canViewUnmaskedPhi: canUnmask,
    },
  });
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  if (!canCoordinateCare(user.role)) {
    return NextResponse.json(
      { success: false, error: `Role '${user.role}' has read-only access and cannot modify discharge records.` },
      { status: 403 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));

    if (body.action === "load_test_scenarios") {
      const { cases, thresholds } = seedClinicalTestScenariosInDb(user.username);
      addAuditLog(
        user.username,
        "SETTINGS_UPDATE",
        `Loaded 5 labeled clinical test scenarios into 30-day readmission coordination module.`
      );
      return NextResponse.json({
        success: true,
        message: "Loaded 5 clinical test scenarios (including high-risk, overdue, and incomplete-chart cases).",
        cases: cases.map((c) => ({ ...c, urgency: getCaseUrgencyMetrics(c) })),
        thresholds,
      });
    }

    if (!body.patient_id || !String(body.patient_id).trim()) {
      return NextResponse.json(
        { success: false, error: "Patient ID is required." },
        { status: 400 }
      );
    }

    if (!body.discharge_date) {
      return NextResponse.json(
        { success: false, error: "Discharge date is required." },
        { status: 400 }
      );
    }

    const { caseRecord, cases, thresholds } = enrollOrUpdateReadmissionCase(
      body,
      user.username,
      user.role
    );

    addAuditLog(
      user.username,
      "RUN_SCORING",
      `Evaluated 30-day readmission risk for ${caseRecord.patient_id} (${caseRecord.patient_name}): ${caseRecord.risk_assessment.score}/100 (${caseRecord.risk_assessment.risk_category} Risk).`
    );

    return NextResponse.json({
      success: true,
      message: `Saved post-discharge record for ${caseRecord.patient_name} (${caseRecord.patient_id}). Observed risk: ${caseRecord.risk_assessment.score}/100 (${caseRecord.risk_assessment.risk_category} Risk).`,
      caseRecord: { ...caseRecord, urgency: getCaseUrgencyMetrics(caseRecord) },
      cases: cases.map((c) => ({ ...c, urgency: getCaseUrgencyMetrics(c) })),
      thresholds,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || "Failed to process readmission record." },
      { status: 500 }
    );
  }
}

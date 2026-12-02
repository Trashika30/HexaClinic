import {
  ReadmissionCase,
  ReadmissionCaseInput,
  ReadmissionFactorContribution,
  ReadmissionRiskAssessment,
  ReadmissionRiskCategory,
  ReadmissionRiskThresholds,
  CoordinationTask,
} from "./types";

export const DEFAULT_READMISSION_THRESHOLDS: ReadmissionRiskThresholds = {
  highRiskMin: 60,
  mediumRiskMin: 30,
};

export const HIGH_RISK_MEDICATION_CLASSES = [
  "Anticoagulants (e.g., Warfarin, Apixaban)",
  "Insulin / Sulfonylureas",
  "Loop Diuretics (e.g., Furosemide)",
  "Opioids / Analgesics",
  "Antiarrhythmics / Digoxin",
  "Systemic Corticosteroids",
];

const HIGH_READMISSION_DIAGNOSIS_KEYWORDS = [
  "heart failure",
  "chf",
  "sepsis",
  "acute kidney",
  "aki",
  "copd",
  "pneumonia",
  "ketoacidosis",
  "dka",
  "hyperglycemia",
  "hypoglycemia",
  "stroke",
  "myocardial infarction",
  "gi bleed",
];

function isMissingNumber(val: number | null | undefined): boolean {
  return val === null || val === undefined || Number.isNaN(Number(val));
}

function addDaysToIsoDate(isoDate: string, days: number): string {
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    const fallback = new Date();
    fallback.setUTCDate(fallback.getUTCDate() + days);
    return fallback.toISOString().slice(0, 10);
  }
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

export function getDaysSinceDischarge(dischargeDate: string, referenceDate: Date = new Date()): number {
  const d = new Date(`${dischargeDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return 0;
  const refUtc = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate()
  );
  const diffMs = refUtc - d.getTime();
  return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
}

export function classifyRiskCategory(
  score: number,
  thresholds: ReadmissionRiskThresholds = DEFAULT_READMISSION_THRESHOLDS
): ReadmissionRiskCategory {
  if (score >= thresholds.highRiskMin) return "High";
  if (score >= thresholds.mediumRiskMin) return "Medium";
  return "Low";
}

/**
 * Evaluates a discharged patient's 30-day readmission risk using a transparent,
 * LACE+-inspired rule-based clinical prototype heuristic (0-100 scale).
 *
 * Explicitly avoids fabricating missing fields: unobserved clinical domains score 0
 * observed points, are logged in `missing_fields`, reduce `confidence_level`, and
 * surface `potential_unobserved_points` so clinicians see chart uncertainty.
 */
export function evaluateReadmissionRisk(
  input: ReadmissionCaseInput,
  thresholds: ReadmissionRiskThresholds = DEFAULT_READMISSION_THRESHOLDS
): ReadmissionRiskAssessment {
  const factors: ReadmissionFactorContribution[] = [];
  const missingFields: string[] = [];
  let potentialUnobservedPoints = 0;
  let observedDomains = 0;
  const totalDomains = 9;

  // 1. Prior 30-day Readmissions & 6-month Inpatient Admissions (Max 22 pts)
  const hasPrior30 = !isMissingNumber(input.prior_readmissions_30d);
  const hasPrior6m = !isMissingNumber(input.prior_admissions_6m);
  if (!hasPrior30 && !hasPrior6m) {
    missingFields.push("Prior admissions / 30-day readmission history");
    potentialUnobservedPoints += 22;
    factors.push({
      factor_key: "prior_utilization",
      label: "Prior Hospital Admissions",
      points_earned: 0,
      max_points: 22,
      observed_value: "Unrecorded",
      clinical_explanation: "Admission history not documented; chart verification needed before relying on risk floor.",
      is_missing: true,
    });
  } else {
    observedDomains++;
    const p30 = Number(input.prior_readmissions_30d ?? 0);
    const p6m = Number(input.prior_admissions_6m ?? 0);
    let pts = 0;
    if (p30 >= 2) pts = 22;
    else if (p30 === 1) pts = 18;
    else if (p6m >= 3) pts = 20;
    else if (p6m === 2) pts = 14;
    else if (p6m === 1) pts = 8;

    factors.push({
      factor_key: "prior_utilization",
      label: "Prior Hospital Admissions",
      points_earned: pts,
      max_points: 22,
      observed_value: `${p30} readmit(s) in 30d; ${p6m} admit(s) in 6m`,
      clinical_explanation:
        pts >= 14
          ? "Frequent recent inpatient utilization strongly correlates with recurrent 30-day readmission risk."
          : pts > 0
          ? "Single prior admission signals moderate post-acute vulnerability."
          : "No prior inpatient admissions recorded in the last 6 months.",
      is_missing: false,
    });
  }

  // 2. Emergency Department Visits in Past 6 Months (Max 6 pts)
  if (isMissingNumber(input.ed_visits_6m)) {
    missingFields.push("6-month ED visit count");
    potentialUnobservedPoints += 6;
    factors.push({
      factor_key: "ed_visits",
      label: "Recent ED Visits (6 Months)",
      points_earned: 0,
      max_points: 6,
      observed_value: "Unrecorded",
      clinical_explanation: "Emergency department utilization history unavailable.",
      is_missing: true,
    });
  } else {
    observedDomains++;
    const ed = Number(input.ed_visits_6m);
    const pts = ed >= 2 ? 6 : ed === 1 ? 3 : 0;
    factors.push({
      factor_key: "ed_visits",
      label: "Recent ED Visits (6 Months)",
      points_earned: pts,
      max_points: 6,
      observed_value: `${ed} visit(s)`,
      clinical_explanation:
        pts > 0
          ? "Prior ED encounters indicate potential gaps in ambulatory symptom control."
          : "No ED visits recorded in the past 6 months.",
      is_missing: false,
    });
  }

  // 3. Index Admission Acuity (Max 8 pts)
  const admType = input.admission_type ?? "unknown";
  if (admType === "unknown") {
    missingFields.push("Index admission acuity (Emergency/Urgent/Elective)");
    potentialUnobservedPoints += 8;
    factors.push({
      factor_key: "admission_acuity",
      label: "Index Admission Acuity",
      points_earned: 0,
      max_points: 8,
      observed_value: "Unrecorded",
      clinical_explanation: "Admission acuity status not specified.",
      is_missing: true,
    });
  } else {
    observedDomains++;
    const pts = admType === "emergency" ? 8 : admType === "urgent" ? 5 : 0;
    factors.push({
      factor_key: "admission_acuity",
      label: "Index Admission Acuity",
      points_earned: pts,
      max_points: 8,
      observed_value: admType.charAt(0).toUpperCase() + admType.slice(1),
      clinical_explanation:
        pts >= 8
          ? "Unplanned emergency admission carries higher post-discharge instability than scheduled care."
          : pts > 0
          ? "Urgent unplanned hospitalization elevates early follow-up priority."
          : "Elective planned admission.",
      is_missing: false,
    });
  }

  // 4. Length of Stay (Max 12 pts)
  if (isMissingNumber(input.length_of_stay_days)) {
    missingFields.push("Length of stay (days)");
    potentialUnobservedPoints += 12;
    factors.push({
      factor_key: "length_of_stay",
      label: "Index Length of Stay",
      points_earned: 0,
      max_points: 12,
      observed_value: "Unrecorded",
      clinical_explanation: "Inpatient length of stay not provided.",
      is_missing: true,
    });
  } else {
    observedDomains++;
    const los = Number(input.length_of_stay_days);
    const pts = los >= 14 ? 12 : los >= 7 ? 9 : los >= 3 ? 5 : 2;
    factors.push({
      factor_key: "length_of_stay",
      label: "Index Length of Stay",
      points_earned: pts,
      max_points: 12,
      observed_value: `${los} day(s)`,
      clinical_explanation:
        los >= 7
          ? "Prolonged inpatient stay reflects higher clinical complexity and deconditioning risk."
          : "Short-to-moderate inpatient stay duration.",
      is_missing: false,
    });
  }

  // 5. Primary Diagnosis Clinical Severity (Max 10 pts)
  const diag = (input.primary_diagnosis || "").trim();
  if (!diag) {
    missingFields.push("Primary discharge diagnosis");
    potentialUnobservedPoints += 10;
    factors.push({
      factor_key: "primary_diagnosis",
      label: "Primary Discharge Diagnosis",
      points_earned: 0,
      max_points: 10,
      observed_value: "Unrecorded",
      clinical_explanation: "Primary discharge diagnosis is missing from handoff summary.",
      is_missing: true,
    });
  } else {
    observedDomains++;
    const lowerDiag = diag.toLowerCase();
    const isHighRiskCond = HIGH_READMISSION_DIAGNOSIS_KEYWORDS.some((kw) => lowerDiag.includes(kw));
    const pts = isHighRiskCond ? 10 : 4;
    factors.push({
      factor_key: "primary_diagnosis",
      label: "Primary Discharge Diagnosis",
      points_earned: pts,
      max_points: 10,
      observed_value: diag,
      clinical_explanation: isHighRiskCond
        ? `Primary condition (${diag}) is associated with elevated 30-day decompensation and readmission rates.`
        : `Acute discharge condition documented (${diag}).`,
      is_missing: false,
    });
  }

  // 6. Comorbidity Burden (Max 12 pts)
  const comorbidities = (input.comorbidities || []).filter((c) => c.trim().length > 0);
  if (input.comorbidities === undefined) {
    missingFields.push("Comorbidity list");
    potentialUnobservedPoints += 12;
    factors.push({
      factor_key: "comorbidities",
      label: "Comorbidity Burden",
      points_earned: 0,
      max_points: 12,
      observed_value: "Unrecorded",
      clinical_explanation: "Comorbid conditions list not yet documented.",
      is_missing: true,
    });
  } else {
    observedDomains++;
    const count = comorbidities.length;
    const pts = count >= 5 ? 12 : count >= 3 ? 8 : count >= 1 ? 4 : 0;
    factors.push({
      factor_key: "comorbidities",
      label: "Comorbidity Burden",
      points_earned: pts,
      max_points: 12,
      observed_value: count > 0 ? `${count} (${comorbidities.slice(0, 3).join(", ")}${count > 3 ? "..." : ""})` : "None documented",
      clinical_explanation:
        count >= 3
          ? "Multimorbidity increases treatment complexity and risk of competing clinical decline."
          : count > 0
          ? "Limited documented comorbid conditions."
          : "No chronic comorbidities documented.",
      is_missing: false,
    });
  }

  // 7. Medication Count, Recent Changes & High-Risk Classes (Max 16 pts)
  const hasMedCount = !isMissingNumber(input.medication_count);
  const hasMedChange = input.recent_medication_changes !== null && input.recent_medication_changes !== undefined;
  if (!hasMedCount && !hasMedChange && (!input.high_risk_medications || input.high_risk_medications.length === 0)) {
    missingFields.push("Discharge medication count & reconciliation changes");
    potentialUnobservedPoints += 16;
    factors.push({
      factor_key: "medication_risk",
      label: "Medication Complexity & Changes",
      points_earned: 0,
      max_points: 16,
      observed_value: "Unrecorded",
      clinical_explanation: "Discharge medication list not yet reconciled; adverse drug event risk unknown.",
      is_missing: true,
    });
  } else {
    observedDomains++;
    const medCount = Number(input.medication_count ?? 0);
    const highRiskMeds = (input.high_risk_medications || []).filter((m) => m.trim().length > 0);
    let pts = 0;
    if (medCount >= 10) pts += 6;
    else if (medCount >= 5) pts += 3;
    if (input.recent_medication_changes) pts += 4;
    if (highRiskMeds.length > 0) pts += 6;
    pts = Math.min(16, pts);

    const summaryParts: string[] = [];
    if (hasMedCount) summaryParts.push(`${medCount} meds`);
    if (input.recent_medication_changes) summaryParts.push("regimen changed");
    if (highRiskMeds.length > 0) summaryParts.push(`${highRiskMeds.length} high-risk class(es)`);

    factors.push({
      factor_key: "medication_risk",
      label: "Medication Complexity & Changes",
      points_earned: pts,
      max_points: 16,
      observed_value: summaryParts.join(" • ") || "Low complexity",
      clinical_explanation:
        pts >= 10
          ? "Polypharmacy combined with active medication changes or high-risk agents increases post-discharge ADE risk."
          : pts > 0
          ? "Moderate regimen changes warrant discharge medication reconciliation."
          : "Low medication complexity reported.",
      is_missing: false,
    });
  }

  // 8. Discharge Disposition & Social Vulnerability (Max 8 pts)
  const disp = input.discharge_disposition ?? "unknown";
  if (disp === "unknown") {
    missingFields.push("Discharge disposition / home support");
    potentialUnobservedPoints += 8;
    factors.push({
      factor_key: "discharge_disposition",
      label: "Discharge Disposition & Support",
      points_earned: 0,
      max_points: 8,
      observed_value: "Unrecorded",
      clinical_explanation: "Post-discharge living/care support setting not specified.",
      is_missing: true,
    });
  } else {
    observedDomains++;
    let pts = 0;
    let labelVal = "Home with Support";
    if (disp === "against_medical_advice") {
      pts = 8;
      labelVal = "Against Medical Advice (AMA)";
    } else if (disp === "home_alone") {
      pts = 5;
      labelVal = "Home Alone (Limited Support)";
    } else if (disp === "skilled_nursing") {
      pts = 4;
      labelVal = "Skilled Nursing / Rehab Facility";
    } else if (disp === "home_health") {
      pts = 3;
      labelVal = "Home with Home Health Agency";
    }
    factors.push({
      factor_key: "discharge_disposition",
      label: "Discharge Disposition & Support",
      points_earned: pts,
      max_points: 8,
      observed_value: labelVal,
      clinical_explanation:
        pts >= 5
          ? "Discharge setting carries heightened risk of missed follow-up or self-management difficulty."
          : pts > 0
          ? "Transition of care between settings requires structured handoff."
          : "Discharged home with documented caregiver or family support.",
      is_missing: false,
    });
  }

  // 9. Age & Metabolic / Vital Modifiers (Max 6 pts)
  const hasAge = !isMissingNumber(input.age);
  const hasGlucose = !isMissingNumber(input.latest_glucose_mg_dl);
  if (!hasAge && !hasGlucose) {
    missingFields.push("Patient age / latest metabolic vitals");
    potentialUnobservedPoints += 6;
    factors.push({
      factor_key: "age_metabolic",
      label: "Age & Metabolic Stability",
      points_earned: 0,
      max_points: 6,
      observed_value: "Unrecorded",
      clinical_explanation: "Age and metabolic status unavailable.",
      is_missing: true,
    });
  } else {
    observedDomains++;
    const ageVal = Number(input.age ?? 0);
    const glucVal = input.latest_glucose_mg_dl;
    let pts = 0;
    if (ageVal >= 75) pts += 4;
    else if (ageVal >= 65) pts += 2;
    if (glucVal !== null && glucVal !== undefined && (glucVal >= 200 || (glucVal > 0 && glucVal < 70))) {
      pts += 2;
    }
    pts = Math.min(6, pts);

    factors.push({
      factor_key: "age_metabolic",
      label: "Age & Metabolic Stability",
      points_earned: pts,
      max_points: 6,
      observed_value: `${hasAge ? `${ageVal} yrs` : "Age unrecorded"}${hasGlucose ? ` • Glucose ${glucVal} mg/dL` : ""}`,
      clinical_explanation:
        pts >= 4
          ? "Advanced age and/or dysglycemia increase physiologic vulnerability during care transitions."
          : pts > 0
          ? "Moderate age or glycemic factor contributing to baseline risk."
          : "Age and available metabolic values within routine baseline range.",
      is_missing: false,
    });
  }

  // Total interpretable score (0 - 100)
  const rawSum = factors.reduce((acc, f) => acc + f.points_earned, 0);
  const score = Math.max(0, Math.min(100, Math.round(rawSum)));
  const riskCategory = classifyRiskCategory(score, thresholds);

  const completenessPct = Math.round((observedDomains / totalDomains) * 100);
  const confidenceLevel: ReadmissionRiskAssessment["confidence_level"] =
    completenessPct >= 85
      ? "High"
      : completenessPct >= 60
      ? "Moderate"
      : "Low (Incomplete Discharge Chart)";

  // Sort factors by points earned DESC, missingness last
  const sortedFactors = [...factors].sort((a, b) => {
    if (a.is_missing !== b.is_missing) return a.is_missing ? 1 : -1;
    return b.points_earned - a.points_earned;
  });

  const activeDrivers = sortedFactors
    .filter((f) => !f.is_missing && f.points_earned > 0)
    .slice(0, 3)
    .map((f) => `${f.label}: ${f.observed_value} (+${f.points_earned} pts)`);

  const plainLanguageSummary = buildPlainLanguageSummary(
    score,
    riskCategory,
    activeDrivers,
    missingFields,
    potentialUnobservedPoints
  );

  return {
    score,
    risk_category: riskCategory,
    model_type: "PROTOTYPE_RULE_BASED",
    model_name: "LACE+-Adapted Post-Discharge Prototype Heuristic",
    model_version: "1.0-prototype",
    validation_notice:
      "Prototype clinical rule-based score (not locally validated on site-specific inpatient outcomes). Supports clinician judgment alongside direct chart review.",
    completeness_percentage: completenessPct,
    confidence_level: confidenceLevel,
    missing_fields: missingFields,
    potential_unobserved_points: potentialUnobservedPoints,
    contributing_factors: sortedFactors,
    top_risk_drivers: activeDrivers.length > 0 ? activeDrivers : ["No elevated risk drivers documented"],
    plain_language_summary: plainLanguageSummary,
    assessed_at: new Date().toISOString(),
  };
}

function buildPlainLanguageSummary(
  score: number,
  category: ReadmissionRiskCategory,
  drivers: string[],
  missingFields: string[],
  potentialUnobserved: number
): string {
  const driverText =
    drivers.length > 0
      ? `Primary drivers: ${drivers.join("; ")}.`
      : "No major readmission risk drivers were identified in recorded fields.";

  const missingText =
    missingFields.length > 0
      ? ` Incomplete chart alert: ${missingFields.length} domain(s) unrecorded (${missingFields.slice(0, 2).join(", ")}${missingFields.length > 2 ? "..." : ""}), leaving up to +${potentialUnobserved} potential unobserved risk points.`
      : "";

  return `Observed 30-day readmission risk score is ${score}/100 (${category} Risk). ${driverText}${missingText}`;
}

/**
 * Generates condition-aware, prioritized care coordination tasks based on risk tier,
 * missing chart fields, medication changes, and discharge timing.
 */
export function generateCoordinationTasks(
  input: ReadmissionCaseInput,
  assessment: ReadmissionRiskAssessment
): { recommended_actions: string[]; tasks: CoordinationTask[] } {
  const dischargeDate = input.discharge_date || new Date().toISOString().slice(0, 10);
  const tasks: CoordinationTask[] = [];
  const recommendedActions: string[] = [];

  const isHigh = assessment.risk_category === "High";
  const isMedium = assessment.risk_category === "Medium";

  // 1. Missing chart verification task if incomplete
  if (assessment.missing_fields.length > 0) {
    recommendedActions.push(`Complete missing discharge chart fields (${assessment.missing_fields.length} items)`);
    tasks.push({
      task_id: `task_chart_${Date.now()}_1`,
      type: "chart_verification",
      title: "Verify Incomplete Discharge Summary Fields",
      description: `Obtain missing records: ${assessment.missing_fields.join(", ")} before finalizing follow-up intensity.`,
      due_date: addDaysToIsoDate(dischargeDate, 1),
      priority: isHigh ? "Urgent" : "High",
      status: "pending",
    });
  }

  // 2. Post-Discharge Follow-Up Call (24-48h High, 72h Medium, 7d Low)
  const callOffset = isHigh ? 2 : isMedium ? 3 : 7;
  recommendedActions.push(
    isHigh
      ? "Urgent 24-48h nurse/coordinator transition phone call"
      : isMedium
      ? "72-hour post-discharge check-in call"
      : "Routine 7-day wellness outreach call"
  );
  tasks.push({
    task_id: `task_call_${Date.now()}_2`,
    type: "follow_up_call",
    title: isHigh ? "48-Hour High-Risk Transition Call" : `${callOffset}-Day Post-Discharge Check-In Call`,
    description:
      "Assess red-flag symptoms, verify discharge instruction understanding, and confirm home caregiver support.",
    due_date: addDaysToIsoDate(dischargeDate, callOffset),
    priority: isHigh ? "Urgent" : isMedium ? "High" : "Standard",
    status: "pending",
  });

  // 3. Medication Reconciliation (Always for High/Med or recent med changes or >=5 meds)
  const needsMedRec =
    isHigh ||
    isMedium ||
    Boolean(input.recent_medication_changes) ||
    (input.medication_count ?? 0) >= 5 ||
    (input.high_risk_medications?.length ?? 0) > 0;

  if (needsMedRec) {
    recommendedActions.push("Structured discharge medication reconciliation");
    tasks.push({
      task_id: `task_med_${Date.now()}_3`,
      type: "medication_reconciliation",
      title: "Pharmacist / Nurse Medication Reconciliation",
      description: input.high_risk_medications?.length
        ? `Verify adherence & safety monitoring for high-risk medications: ${input.high_risk_medications.join(", ")}.`
        : "Compare pre-admission vs discharge medications and confirm patient filled new prescriptions.",
      due_date: addDaysToIsoDate(dischargeDate, isHigh ? 2 : 4),
      priority: isHigh ? "Urgent" : "High",
      status: "pending",
    });
  }

  // 4. Outpatient Follow-Up Appointment Scheduling
  const apptWindow = isHigh ? 7 : isMedium ? 14 : 30;
  recommendedActions.push(`Schedule outpatient PCP / specialist follow-up within ${apptWindow} days`);
  tasks.push({
    task_id: `task_appt_${Date.now()}_4`,
    type: "appointment_scheduling",
    title: `Schedule Follow-Up Visit (Within ${apptWindow} Days)`,
    description: input.primary_diagnosis
      ? `Coordinate outpatient follow-up for ${input.primary_diagnosis} and confirm transportation.`
      : "Confirm outpatient clinic follow-up visit and review transportation access.",
    due_date: addDaysToIsoDate(dischargeDate, isHigh ? 3 : 7),
    priority: isHigh ? "High" : "Standard",
    status: "pending",
  });

  // 5. Clinical Escalation Recommendation for High Risk / AMA / Frequent Readmissions
  if (
    isHigh ||
    input.discharge_disposition === "against_medical_advice" ||
    (input.prior_readmissions_30d ?? 0) >= 1
  ) {
    recommendedActions.push("MD / Advanced Practice Clinical Transition Review");
    tasks.push({
      task_id: `task_esc_${Date.now()}_5`,
      type: "clinical_escalation",
      title: "Attending / Clinical Lead Transition Review",
      description:
        "Review discharge summary, social barriers, and consider home health or transitional care clinic referral.",
      due_date: addDaysToIsoDate(dischargeDate, 2),
      priority: "Urgent",
      status: "pending",
    });
  }

  return { recommended_actions: recommendedActions, tasks };
}

/**
 * Computes overdue status for a case and returns urgency metrics.
 */
export function getCaseUrgencyMetrics(c: ReadmissionCase, todayIso: string = new Date().toISOString().slice(0, 10)) {
  const daysSinceDischarge = getDaysSinceDischarge(c.discharge_date);
  const pendingTasks = c.tasks.filter((t) => t.status !== "completed");
  const overdueTasks = pendingTasks.filter((t) => t.due_date < todayIso);

  return {
    days_since_discharge: daysSinceDischarge,
    pending_task_count: pendingTasks.length,
    overdue_task_count: overdueTasks.length,
    is_overdue: c.follow_up_status !== "completed" && overdueTasks.length > 0,
  };
}

/**
 * Deterministic worklist sorter:
 * 1. Non-completed before completed
 * 2. Escalated cases first
 * 3. Overdue pending tasks first
 * 4. Risk score DESC
 * 5. Days since discharge DESC
 * 6. Patient ID ASC
 */
export function sortReadmissionWorklist(
  cases: ReadmissionCase[],
  todayIso: string = new Date().toISOString().slice(0, 10)
): ReadmissionCase[] {
  return [...cases].sort((a, b) => {
    const aDone = a.follow_up_status === "completed" ? 1 : 0;
    const bDone = b.follow_up_status === "completed" ? 1 : 0;
    if (aDone !== bDone) return aDone - bDone;

    const aEsc = a.follow_up_status === "escalated" ? 1 : 0;
    const bEsc = b.follow_up_status === "escalated" ? 1 : 0;
    if (bEsc !== aEsc) return bEsc - aEsc;

    const aMetrics = getCaseUrgencyMetrics(a, todayIso);
    const bMetrics = getCaseUrgencyMetrics(b, todayIso);
    if (bMetrics.overdue_task_count !== aMetrics.overdue_task_count) {
      return bMetrics.overdue_task_count - aMetrics.overdue_task_count;
    }

    if (b.risk_assessment.score !== a.risk_assessment.score) {
      return b.risk_assessment.score - a.risk_assessment.score;
    }

    if (bMetrics.days_since_discharge !== aMetrics.days_since_discharge) {
      return bMetrics.days_since_discharge - aMetrics.days_since_discharge;
    }

    return a.patient_id.localeCompare(b.patient_id);
  });
}

/**
 * Builds a complete ReadmissionCase from input data.
 */
export function buildReadmissionCase(
  input: ReadmissionCaseInput,
  thresholds: ReadmissionRiskThresholds = DEFAULT_READMISSION_THRESHOLDS,
  actor: string = "System"
): ReadmissionCase {
  const assessment = evaluateReadmissionRisk(input, thresholds);
  const { recommended_actions, tasks } = generateCoordinationTasks(input, assessment);
  const now = new Date().toISOString();

  return {
    case_id: input.case_id || `RDM-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`,
    patient_id: input.patient_id.trim(),
    patient_name: input.patient_name.trim(),
    patient_phone: input.patient_phone ?? null,
    patient_email: input.patient_email ?? null,
    age: input.age ?? null,
    sex: input.sex ?? null,
    is_test_scenario: Boolean(input.is_test_scenario),
    scenario_label: input.scenario_label,

    admission_date: input.admission_date ?? null,
    discharge_date: input.discharge_date,
    admission_type: input.admission_type ?? "unknown",
    length_of_stay_days: input.length_of_stay_days ?? null,
    discharge_disposition: input.discharge_disposition ?? "unknown",

    primary_diagnosis: input.primary_diagnosis ?? null,
    secondary_diagnoses: input.secondary_diagnoses ?? [],
    comorbidities: input.comorbidities ?? [],

    prior_admissions_6m: input.prior_admissions_6m ?? null,
    prior_readmissions_30d: input.prior_readmissions_30d ?? null,
    ed_visits_6m: input.ed_visits_6m ?? null,

    medication_count: input.medication_count ?? null,
    recent_medication_changes: input.recent_medication_changes ?? null,
    high_risk_medications: input.high_risk_medications ?? [],

    latest_glucose_mg_dl: input.latest_glucose_mg_dl ?? null,
    latest_systolic_bp: input.latest_systolic_bp ?? null,
    linked_screening_score: input.linked_screening_score ?? null,

    risk_assessment: assessment,
    assigned_coordinator: input.assigned_coordinator || "Unassigned",
    follow_up_status: "pending",

    recommended_actions,
    tasks,
    intervention_history: [
      {
        id: `log_${Date.now()}`,
        timestamp: now,
        actor,
        actor_role: "CLINICAL_TRIAGE_LEAD",
        action_type: "CHART_UPDATED",
        notes: `Enrolled in 30-day post-discharge monitoring. ${assessment.plain_language_summary}`,
      },
    ],

    created_at: now,
    updated_at: now,
  };
}

/**
 * Generates realistic, labeled clinical test scenarios relative to today's date
 * so overdue, urgent, medium, low, and incomplete-chart cases can be verified immediately.
 */
export function buildClinicalTestScenarios(
  thresholds: ReadmissionRiskThresholds = DEFAULT_READMISSION_THRESHOLDS
): ReadmissionCase[] {
  const today = new Date().toISOString().slice(0, 10);
  const dMinus1 = addDaysToIsoDate(today, -1);
  const dMinus3 = addDaysToIsoDate(today, -3);
  const dMinus4 = addDaysToIsoDate(today, -4);
  const dMinus2 = addDaysToIsoDate(today, -2);
  const dMinus5 = addDaysToIsoDate(today, -5);

  const scenarios: ReadmissionCaseInput[] = [
    {
      case_id: "RDM-TEST-101",
      patient_id: "HX0509",
      patient_name: "Nikhil Bose",
      patient_phone: "DEMO-PHONE-0509",
      patient_email: "keerthanabala1404@gmail.com",
      age: 76,
      sex: "M",
      is_test_scenario: true,
      scenario_label: "Scenario 1: High-Risk CHF + Hyperglycemia + Recent Readmission (Overdue Call)",
      admission_date: addDaysToIsoDate(dMinus4, -9),
      discharge_date: dMinus4,
      admission_type: "emergency",
      length_of_stay_days: 9,
      discharge_disposition: "home_alone",
      primary_diagnosis: "Acute Decompensated Heart Failure with Hyperglycemia",
      secondary_diagnoses: ["Type 2 Diabetes Mellitus", "Stage 3 Chronic Kidney Disease"],
      comorbidities: ["Heart Failure", "Type 2 Diabetes", "CKD Stage 3", "Hypertension", "Atrial Fibrillation"],
      prior_admissions_6m: 3,
      prior_readmissions_30d: 1,
      ed_visits_6m: 2,
      medication_count: 12,
      recent_medication_changes: true,
      high_risk_medications: ["Insulin / Sulfonylureas", "Loop Diuretics (e.g., Furosemide)", "Anticoagulants (e.g., Warfarin, Apixaban)"],
      latest_glucose_mg_dl: 238,
      latest_systolic_bp: 148,
      assigned_coordinator: "Care Coord. Priya Nair",
    },
    {
      case_id: "RDM-TEST-102",
      patient_id: "HX0069",
      patient_name: "Akash Pillai",
      patient_phone: "DEMO-PHONE-0069",
      patient_email: "patient0069@example.com",
      age: 68,
      sex: "M",
      is_test_scenario: true,
      scenario_label: "Scenario 2: High-Risk Diabetic Ketoacidosis / AMA Discharge",
      admission_date: addDaysToIsoDate(dMinus1, -5),
      discharge_date: dMinus1,
      admission_type: "emergency",
      length_of_stay_days: 5,
      discharge_disposition: "against_medical_advice",
      primary_diagnosis: "Diabetic Ketoacidosis (DKA)",
      secondary_diagnoses: ["Uncontrolled Type 2 Diabetes", "Dehydration"],
      comorbidities: ["Type 2 Diabetes", "Hypertension", "Peripheral Neuropathy"],
      prior_admissions_6m: 2,
      prior_readmissions_30d: 0,
      ed_visits_6m: 3,
      medication_count: 8,
      recent_medication_changes: true,
      high_risk_medications: ["Insulin / Sulfonylureas"],
      latest_glucose_mg_dl: 290,
      assigned_coordinator: "Nurse Elena Vance",
    },
    {
      case_id: "RDM-TEST-103",
      patient_id: "RDM-903",
      patient_name: "Lakshmi Narayanan",
      patient_phone: "+1-555-0244",
      patient_email: "l.narayanan@example.com",
      age: 71,
      sex: "F",
      is_test_scenario: true,
      scenario_label: "Scenario 3: Medium-Risk COPD Exacerbation + Polypharmacy",
      admission_date: addDaysToIsoDate(dMinus3, -4),
      discharge_date: dMinus3,
      admission_type: "urgent",
      length_of_stay_days: 4,
      discharge_disposition: "home_health",
      primary_diagnosis: "COPD Acute Exacerbation",
      secondary_diagnoses: ["Hypoxemia", "Type 2 Diabetes"],
      comorbidities: ["COPD", "Type 2 Diabetes", "Osteoarthritis"],
      prior_admissions_6m: 1,
      prior_readmissions_30d: 0,
      ed_visits_6m: 1,
      medication_count: 9,
      recent_medication_changes: true,
      high_risk_medications: ["Systemic Corticosteroids"],
      latest_glucose_mg_dl: 168,
      assigned_coordinator: "Care Coord. Priya Nair",
    },
    {
      case_id: "RDM-TEST-104",
      patient_id: "RDM-904",
      patient_name: "David Fernandez",
      patient_phone: "+1-555-0812",
      patient_email: "d.fernandez@example.com",
      age: 62,
      sex: "M",
      is_test_scenario: true,
      scenario_label: "Scenario 4: Incomplete Discharge Chart (Explicit Missingness Handling)",
      admission_date: null,
      discharge_date: dMinus2,
      admission_type: "emergency",
      length_of_stay_days: 6,
      discharge_disposition: "unknown",
      primary_diagnosis: "Community-Acquired Pneumonia",
      secondary_diagnoses: [],
      comorbidities: ["Hypertension", "Hyperlipidemia"],
      prior_admissions_6m: null,
      prior_readmissions_30d: null,
      ed_visits_6m: null,
      medication_count: null,
      recent_medication_changes: null,
      high_risk_medications: [],
      latest_glucose_mg_dl: null,
      assigned_coordinator: "Unassigned",
    },
    {
      case_id: "RDM-TEST-105",
      patient_id: "RDM-905",
      patient_name: "Meera Subramanian",
      patient_phone: "+1-555-0391",
      patient_email: "m.subramanian@example.com",
      age: 42,
      sex: "F",
      is_test_scenario: true,
      scenario_label: "Scenario 5: Low-Risk Elective Surgical Discharge",
      admission_date: addDaysToIsoDate(dMinus5, -2),
      discharge_date: dMinus5,
      admission_type: "elective",
      length_of_stay_days: 2,
      discharge_disposition: "home_with_support",
      primary_diagnosis: "Laparoscopic Cholecystectomy (Uncomplicated)",
      secondary_diagnoses: [],
      comorbidities: [],
      prior_admissions_6m: 0,
      prior_readmissions_30d: 0,
      ed_visits_6m: 0,
      medication_count: 3,
      recent_medication_changes: false,
      high_risk_medications: [],
      latest_glucose_mg_dl: 102,
      assigned_coordinator: "Nurse Elena Vance",
    },
  ];

  const cases = scenarios.map((sc) => buildReadmissionCase(sc, thresholds, "Clinical Scenario Seed"));

  // Mark Scenario 5 (Low risk) initial 48h/7d call as already completed so test set shows varied statuses
  if (cases[4] && cases[4].tasks.length > 0) {
    cases[4].tasks[0].status = "completed";
    cases[4].tasks[0].completed_at = new Date().toISOString();
    cases[4].tasks[0].completed_by = "Nurse Elena Vance";
    cases[4].tasks[0].outcome_notes = "Patient recovering well, afebrile, tolerating oral diet.";
    cases[4].follow_up_status = "in_progress";
  }

  return sortReadmissionWorklist(cases);
}

import fs from "fs";
import os from "os";
import path from "path";
import {
  ScoredPatientRecord,
  AuditLogEntry,
  ReadmissionCase,
  ReadmissionCaseInput,
  ReadmissionRiskThresholds,
  CoordinationTaskType,
  FollowUpStatus,
} from "./types";
import {
  DEFAULT_READMISSION_THRESHOLDS,
  buildClinicalTestScenarios,
  buildReadmissionCase,
  evaluateReadmissionRisk,
  generateCoordinationTasks,
  sortReadmissionWorklist,
} from "./readmission-engine";

const BUNDLED_DATA_DIR = path.join(process.cwd(), "data");
const BUNDLED_DB_FILE = path.join(BUNDLED_DATA_DIR, "medisense_database.json");
const TMP_DB_FILE = path.join(os.tmpdir(), "medisense_database.json");

declare global {
  var __medisense_db_cache: DatabaseSchema | undefined;
}

function isRunningOnVercel(): boolean {
  return Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.NOW_REGION);
}

function getActiveDbPath(): string {
  if (isRunningOnVercel()) {
    return TMP_DB_FILE;
  }
  return BUNDLED_DB_FILE;
}

export interface DatabaseSchema {
  hospitalName: string;
  patientRecords: ScoredPatientRecord[];
  auditLogs: AuditLogEntry[];
  lastUploadTimestamp?: string;
  lastScoredTimestamp?: string;
  emailApprovalStatus: boolean;
  emailApprovedBy?: string;
  emailApprovedAt?: string;
  isTestMode: boolean;
  readmissionCases?: ReadmissionCase[];
  readmissionThresholds?: ReadmissionRiskThresholds;
}

function ensureDataDir(targetFile: string) {
  const dir = path.dirname(targetFile);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function getInitialDb(): DatabaseSchema {
  return {
    hospitalName: "HexaClinic for Diabetes",
    patientRecords: [],
    auditLogs: [
      {
        id: "audit_init_1",
        timestamp: new Date().toISOString(),
        actor: "System",
        action: "SETTINGS_UPDATE",
        details: "Persistent database initialized for HexaClinic for Diabetes",
      },
    ],
    emailApprovalStatus: false,
    isTestMode: true,
  };
}

export function readDb(): DatabaseSchema {
  if (isRunningOnVercel() && global.__medisense_db_cache) {
    return global.__medisense_db_cache;
  }

  const activeFile = getActiveDbPath();
  if (isRunningOnVercel() && !fs.existsSync(activeFile) && fs.existsSync(BUNDLED_DB_FILE)) {
    try {
      ensureDataDir(activeFile);
      fs.copyFileSync(BUNDLED_DB_FILE, activeFile);
    } catch (copyErr) {
      console.warn("Could not copy bundled DB to /tmp, reading bundled DB directly:", copyErr);
    }
  }

  const fileToRead = fs.existsSync(activeFile)
    ? activeFile
    : fs.existsSync(BUNDLED_DB_FILE)
    ? BUNDLED_DB_FILE
    : "";

  if (!fileToRead) {
    const init = getInitialDb();
    writeDb(init);
    return init;
  }

  try {
    const content = fs.readFileSync(fileToRead, "utf-8");
    const parsed = JSON.parse(content);
    global.__medisense_db_cache = parsed;
    return parsed;
  } catch (err) {
    console.error("Error reading database file, resetting to clean initial DB:", err);
    const init = getInitialDb();
    writeDb(init);
    return init;
  }
}

export function writeDb(data: DatabaseSchema) {
  global.__medisense_db_cache = data;
  const activeFile = getActiveDbPath();
  try {
    ensureDataDir(activeFile);
    fs.writeFileSync(activeFile, JSON.stringify(data, null, 2), "utf-8");
  } catch (err: any) {
    if (err?.code === "EROFS" || err?.code === "EACCES" || err?.code === "EPERM") {
      try {
        ensureDataDir(TMP_DB_FILE);
        fs.writeFileSync(TMP_DB_FILE, JSON.stringify(data, null, 2), "utf-8");
      } catch (tmpErr) {
        console.warn("Fallback write to /tmp failed; state kept in memory:", tmpErr);
      }
    } else {
      throw err;
    }
  }
}

/**
 * Saves new patient records into DB, replacing existing ones with same patient_id or adding new ones.
 * Keeps nurse_review_status if already completed. Re-ranks all records deterministically.
 */
export function savePatientRecords(newRecords: ScoredPatientRecord[], hospitalName: string = "HexaClinic for Diabetes") {
  const db = readDb();
  db.hospitalName = hospitalName;

  // Build map of existing records to preserve completion state
  const existingMap = new Map<string, ScoredPatientRecord>();
  db.patientRecords.forEach((r) => existingMap.set(r.patient_id, r));

  const mergedRecords: ScoredPatientRecord[] = newRecords.map((r) => {
    const existing = existingMap.get(r.patient_id);
    if (existing && existing.nurse_review_status === "completed") {
      return {
        ...r,
        nurse_review_status: "completed",
        nurse_reviewed_at: existing.nurse_reviewed_at,
        nurse_reviewed_by: existing.nurse_reviewed_by,
      };
    }
    return {
      ...r,
      nurse_review_status: r.nurse_review_status || "pending",
    };
  });

  // Re-rank records deterministically (Score DESC -> Age DESC -> PatientID ASC)
  mergedRecords.sort((a, b) => {
    if (b.model_score !== a.model_score) return b.model_score - a.model_score;
    if (b.clinical_features.age !== a.clinical_features.age) return b.clinical_features.age - a.clinical_features.age;
    return a.patient_id.localeCompare(b.patient_id);
  });

  mergedRecords.forEach((r, idx) => {
    r.rank = idx + 1;
  });

  db.patientRecords = mergedRecords;
  db.lastScoredTimestamp = new Date().toISOString();
  db.emailApprovalStatus = false;

  db.auditLogs.unshift({
    id: `audit_save_${Date.now()}`,
    timestamp: new Date().toISOString(),
    actor: "System",
    action: "RUN_SCORING",
    details: `Updated persistent database with ${mergedRecords.length} patient records for ${hospitalName}.`,
  });

  writeDb(db);
  return db;
}

/**
 * Adds a single patient record directly into the DB without Excel upload.
 */
export function addSinglePatientToDb(record: ScoredPatientRecord): { db: DatabaseSchema; top100: ScoredPatientRecord[] } {
  const db = readDb();

  // Remove duplicate if already exists
  db.patientRecords = db.patientRecords.filter((r) => r.patient_id !== record.patient_id);
  db.patientRecords.push(record);

  // Re-rank all pending & completed records deterministically
  db.patientRecords.sort((a, b) => {
    if (b.model_score !== a.model_score) return b.model_score - a.model_score;
    if (b.clinical_features.age !== a.clinical_features.age) return b.clinical_features.age - a.clinical_features.age;
    return a.patient_id.localeCompare(b.patient_id);
  });

  db.patientRecords.forEach((r, idx) => {
    r.rank = idx + 1;
  });

  db.auditLogs.unshift({
    id: `audit_add_${Date.now()}`,
    timestamp: new Date().toISOString(),
    actor: "Medical Staff",
    action: "SETTINGS_UPDATE",
    details: `Added patient ${record.patient_id} (${record.patient_name}) directly into persistent database. Score: ${(record.model_score * 100).toFixed(1)}%`,
  });

  writeDb(db);

  const activePending = db.patientRecords.filter((r) => r.nurse_review_status !== "completed");
  const top100 = activePending.slice(0, 100);

  return { db, top100 };
}

/**
 * Updates a patient record by PatientID in the persistent database.
 * Re-scores features and re-ranks all records deterministically.
 */
export function updatePatientRecordInDb(patientId: string, updatedRecord: ScoredPatientRecord): { success: boolean; db: DatabaseSchema; top100: ScoredPatientRecord[] } {
  const db = readDb();
  let found = false;

  db.patientRecords = db.patientRecords.map((r) => {
    if (r.patient_id === patientId) {
      found = true;
      return {
        ...r,
        ...updatedRecord,
        patient_id: patientId, // keep original ID
      };
    }
    return r;
  });

  if (!found) {
    // If not found, add as new record
    db.patientRecords.push(updatedRecord);
  }

  // Re-rank all pending & completed records deterministically (Score DESC -> Age DESC -> PatientID ASC)
  db.patientRecords.sort((a, b) => {
    if (b.model_score !== a.model_score) return b.model_score - a.model_score;
    if (b.clinical_features.age !== a.clinical_features.age) return b.clinical_features.age - a.clinical_features.age;
    return a.patient_id.localeCompare(b.patient_id);
  });

  db.patientRecords.forEach((r, idx) => {
    r.rank = idx + 1;
  });

  db.auditLogs.unshift({
    id: `audit_update_${Date.now()}`,
    timestamp: new Date().toISOString(),
    actor: "Medical Staff",
    action: "SETTINGS_UPDATE",
    details: `Updated patient record ${patientId} (${updatedRecord.patient_name}). Glucose: ${updatedRecord.clinical_features.glucose} mg/dL, BMI: ${updatedRecord.clinical_features.bmi}, New Risk Score: ${(updatedRecord.model_score * 100).toFixed(1)}% (Rank #${updatedRecord.rank}).`,
  });

  writeDb(db);

  const activePending = db.patientRecords.filter((r) => r.nurse_review_status !== "completed");
  const top100 = activePending.slice(0, 100);

  return { success: found, db, top100 };
}

/**
 * Updates individual patient email dispatch status in persistent DB.
 */
export function updatePatientEmailStatusInDb(
  patientId: string,
  sendState: "delivered" | "failed" | "sending" | "approved",
  messageId?: string,
  sentAt?: string
): { success: boolean; patient?: ScoredPatientRecord } {
  const db = readDb();
  let target: ScoredPatientRecord | undefined;

  db.patientRecords = db.patientRecords.map((r) => {
    if (r.patient_id === patientId) {
      target = {
        ...r,
        email_send_status: sendState,
        message_id: messageId || r.message_id,
        email_sent_at: sentAt || new Date().toISOString(),
      };
      return target;
    }
    return r;
  });

  if (target) {
    db.auditLogs.unshift({
      id: `audit_email_${Date.now()}`,
      timestamp: new Date().toISOString(),
      actor: "Automated Email System",
      action: "DISPATCH_EMAILS",
      details: `Individual follow-up email dispatched to patient ${patientId} (${target.patient_email}). Status: ${sendState}. MessageID: ${messageId || 'N/A'}.`,
    });
    writeDb(db);
  }

  return { success: !!target, patient: target };
}

/**
 * Nurse Review Completion action.
 * Marks a patient's nurse review status as "completed".
 * That patient is removed from active worklist, and rank #101+ automatically shifts up into Top 100.
 */
export function markNurseReviewComplete(patientId: string, actor: string = "Triage Nurse"): { success: boolean; updatedPendingCount: number; nextTop100: ScoredPatientRecord[] } {
  const db = readDb();
  let found = false;

  db.patientRecords = db.patientRecords.map((rec) => {
    if (rec.patient_id === patientId) {
      found = true;
      return {
        ...rec,
        nurse_review_status: "completed",
        nurse_reviewed_at: new Date().toISOString(),
        nurse_reviewed_by: actor,
      };
    }
    return rec;
  });

  if (found) {
    db.auditLogs.unshift({
      id: `audit_nurse_${Date.now()}`,
      timestamp: new Date().toISOString(),
      actor,
      action: "SETTINGS_UPDATE",
      details: `Nurse review completed for patient ${patientId}. Next prioritized patient dynamically pulled into active Top 100.`,
    });
    writeDb(db);
  }

  const activePending = db.patientRecords.filter((r) => r.nurse_review_status !== "completed");
  const nextTop100 = activePending.slice(0, 100);

  return {
    success: found,
    updatedPendingCount: activePending.length,
    nextTop100,
  };
}

/**
 * Retrieves the Top 100 active pending records (excluding completed nurse reviews).
 */
export function getActiveTop100(): { top100: ScoredPatientRecord[]; totalPending: number; totalScored: number; hospital: string } {
  const db = readDb();
  const activePending = db.patientRecords.filter((r) => r.nurse_review_status !== "completed");
  const top100 = activePending.slice(0, 100);

  return {
    top100,
    totalPending: activePending.length,
    totalScored: db.patientRecords.length,
    hospital: db.hospitalName,
  };
}

// ==========================================
// 30-Day Readmission Risk & Care Coordination DB Helpers
// ==========================================

export function getReadmissionData(): {
  cases: ReadmissionCase[];
  thresholds: ReadmissionRiskThresholds;
  hospital: string;
} {
  const db = readDb();
  const thresholds = db.readmissionThresholds || DEFAULT_READMISSION_THRESHOLDS;
  const cases = sortReadmissionWorklist(db.readmissionCases || []);
  return {
    cases,
    thresholds,
    hospital: db.hospitalName,
  };
}

/**
 * Searches existing outpatient screening DB records to prefill known demographics/glucose
 * without fabricating inpatient discharge history, diagnoses, LOS, or medication fields.
 */
export function searchPatientForDischargeIntake(query: string): Array<{
  patient_id: string;
  patient_name: string;
  patient_phone: string;
  patient_email: string;
  age: number;
  latest_glucose_mg_dl: number | null;
  linked_screening_score: number;
}> {
  const db = readDb();
  const q = query.trim().toLowerCase();
  if (!q) return [];

  return db.patientRecords
    .filter(
      (r) =>
        r.patient_id.toLowerCase().includes(q) ||
        r.patient_name.toLowerCase().includes(q)
    )
    .slice(0, 10)
    .map((r) => ({
      patient_id: r.patient_id,
      patient_name: r.patient_name,
      patient_phone: r.patient_phone,
      patient_email: r.patient_email,
      age: r.clinical_features.age,
      latest_glucose_mg_dl: r.clinical_features.glucose > 0 ? r.clinical_features.glucose : null,
      linked_screening_score: r.model_score,
    }));
}

/**
 * Enrolls a new discharged patient or updates an existing case's clinical discharge chart,
 * recalculating the interpretable 0-100 risk score and preserving completed coordination tasks.
 */
export function enrollOrUpdateReadmissionCase(
  input: ReadmissionCaseInput,
  actor: string = "Clinical Staff",
  actorRole: string = "CLINICAL_TRIAGE_LEAD"
): { caseRecord: ReadmissionCase; cases: ReadmissionCase[]; thresholds: ReadmissionRiskThresholds } {
  const db = readDb();
  const thresholds = db.readmissionThresholds || DEFAULT_READMISSION_THRESHOLDS;
  const existingCases = db.readmissionCases || [];

  // Cross-reference existing screening patient record ONLY for missing contact/age/glucose if explicitly linked
  const linkedScreening = db.patientRecords.find((r) => r.patient_id === input.patient_id.trim());
  const mergedInput: ReadmissionCaseInput = {
    ...input,
    patient_name: input.patient_name || linkedScreening?.patient_name || `Patient ${input.patient_id}`,
    patient_phone: input.patient_phone ?? linkedScreening?.patient_phone ?? null,
    patient_email: input.patient_email ?? linkedScreening?.patient_email ?? null,
    age: input.age ?? linkedScreening?.clinical_features.age ?? null,
    latest_glucose_mg_dl:
      input.latest_glucose_mg_dl !== undefined
        ? input.latest_glucose_mg_dl
        : linkedScreening && linkedScreening.clinical_features.glucose > 0
        ? linkedScreening.clinical_features.glucose
        : null,
    linked_screening_score:
      input.linked_screening_score ?? linkedScreening?.model_score ?? null,
  };

  const existingIdx = input.case_id
    ? existingCases.findIndex((c) => c.case_id === input.case_id)
    : existingCases.findIndex((c) => c.patient_id === mergedInput.patient_id && c.follow_up_status !== "completed");

  const now = new Date().toISOString();
  let finalCase: ReadmissionCase;

  if (existingIdx >= 0) {
    const prev = existingCases[existingIdx];
    const assessment = evaluateReadmissionRisk(mergedInput, thresholds);
    const regenerated = generateCoordinationTasks(mergedInput, assessment);

    // Keep already-completed tasks intact and merge any new pending tasks by type
    const completedByType = new Map(
      prev.tasks.filter((t) => t.status === "completed").map((t) => [t.type, t])
    );
    const mergedTasks = regenerated.tasks.map((t) => {
      const done = completedByType.get(t.type);
      return done ? done : t;
    });

    finalCase = {
      ...prev,
      patient_name: mergedInput.patient_name,
      patient_phone: mergedInput.patient_phone ?? null,
      patient_email: mergedInput.patient_email ?? null,
      age: mergedInput.age ?? null,
      sex: mergedInput.sex ?? prev.sex ?? null,
      admission_date: mergedInput.admission_date ?? prev.admission_date ?? null,
      discharge_date: mergedInput.discharge_date || prev.discharge_date,
      admission_type: mergedInput.admission_type ?? prev.admission_type,
      length_of_stay_days: mergedInput.length_of_stay_days !== undefined ? mergedInput.length_of_stay_days : prev.length_of_stay_days,
      discharge_disposition: mergedInput.discharge_disposition ?? prev.discharge_disposition,
      primary_diagnosis: mergedInput.primary_diagnosis !== undefined ? mergedInput.primary_diagnosis : prev.primary_diagnosis,
      secondary_diagnoses: mergedInput.secondary_diagnoses ?? prev.secondary_diagnoses,
      comorbidities: mergedInput.comorbidities !== undefined ? mergedInput.comorbidities : prev.comorbidities,
      prior_admissions_6m: mergedInput.prior_admissions_6m !== undefined ? mergedInput.prior_admissions_6m : prev.prior_admissions_6m,
      prior_readmissions_30d: mergedInput.prior_readmissions_30d !== undefined ? mergedInput.prior_readmissions_30d : prev.prior_readmissions_30d,
      ed_visits_6m: mergedInput.ed_visits_6m !== undefined ? mergedInput.ed_visits_6m : prev.ed_visits_6m,
      medication_count: mergedInput.medication_count !== undefined ? mergedInput.medication_count : prev.medication_count,
      recent_medication_changes:
        mergedInput.recent_medication_changes !== undefined ? mergedInput.recent_medication_changes : prev.recent_medication_changes,
      high_risk_medications: mergedInput.high_risk_medications ?? prev.high_risk_medications,
      latest_glucose_mg_dl: mergedInput.latest_glucose_mg_dl ?? null,
      latest_systolic_bp: mergedInput.latest_systolic_bp ?? prev.latest_systolic_bp ?? null,
      linked_screening_score: mergedInput.linked_screening_score ?? prev.linked_screening_score ?? null,
      assigned_coordinator: mergedInput.assigned_coordinator || prev.assigned_coordinator,
      risk_assessment: assessment,
      recommended_actions: regenerated.recommended_actions,
      tasks: mergedTasks,
      intervention_history: [
        {
          id: `log_${Date.now()}`,
          timestamp: now,
          actor,
          actor_role: actorRole,
          action_type: "CHART_UPDATED",
          notes: `Discharge chart updated & rescored: ${assessment.score}/100 (${assessment.risk_category} Risk).`,
        },
        ...prev.intervention_history,
      ],
      updated_at: now,
    };

    existingCases[existingIdx] = finalCase;
  } else {
    finalCase = buildReadmissionCase(mergedInput, thresholds, actor);
    existingCases.unshift(finalCase);
  }

  db.readmissionCases = sortReadmissionWorklist(existingCases);
  db.auditLogs.unshift({
    id: `audit_rdm_${Date.now()}`,
    timestamp: now,
    actor,
    action: "RUN_SCORING",
    details: `Readmission risk evaluated for ${finalCase.patient_id} (${finalCase.patient_name}): ${finalCase.risk_assessment.score}/100 (${finalCase.risk_assessment.risk_category} Risk).`,
  });

  writeDb(db);
  return {
    caseRecord: finalCase,
    cases: db.readmissionCases,
    thresholds,
  };
}

export interface CoordinationActionPayload {
  action:
    | "assign_coordinator"
    | "complete_task"
    | "add_task"
    | "escalate"
    | "mark_episode_complete"
    | "reopen_episode";
  coordinator_name?: string;
  task_id?: string;
  task_type?: CoordinationTaskType;
  task_title?: string;
  task_description?: string;
  due_date?: string;
  outcome_notes?: string;
  escalation_reason?: string;
}

export function applyCoordinationAction(
  caseId: string,
  payload: CoordinationActionPayload,
  actor: string,
  actorRole: string
): { success: boolean; caseRecord?: ReadmissionCase; cases: ReadmissionCase[]; error?: string } {
  const db = readDb();
  const cases = db.readmissionCases || [];
  const idx = cases.findIndex((c) => c.case_id === caseId);

  if (idx < 0) {
    return { success: false, cases, error: `Readmission case '${caseId}' not found.` };
  }

  const target = { ...cases[idx] };
  const now = new Date().toISOString();
  let logDetails = "";

  if (payload.action === "assign_coordinator") {
    const coord = (payload.coordinator_name || "Unassigned").trim();
    target.assigned_coordinator = coord;
    if (target.follow_up_status === "pending" && coord !== "Unassigned") {
      target.follow_up_status = "in_progress";
    }
    logDetails = `Assigned care coordinator '${coord}' to ${target.patient_id}.`;
    target.intervention_history = [
      {
        id: `log_${Date.now()}`,
        timestamp: now,
        actor,
        actor_role: actorRole,
        action_type: "COORDINATOR_ASSIGNED",
        notes: logDetails,
      },
      ...target.intervention_history,
    ];
  } else if (payload.action === "complete_task") {
    const task = target.tasks.find((t) => t.task_id === payload.task_id);
    if (!task) {
      return { success: false, cases, error: `Task '${payload.task_id}' not found.` };
    }
    target.tasks = target.tasks.map((t) =>
      t.task_id === payload.task_id
        ? {
            ...t,
            status: "completed",
            completed_at: now,
            completed_by: actor,
            outcome_notes: payload.outcome_notes || "Completed per post-discharge protocol.",
          }
        : t
    );

    if (target.follow_up_status === "pending") {
      target.follow_up_status = "in_progress";
    }

    const actionMap: Record<CoordinationTaskType, ReadmissionCase["intervention_history"][0]["action_type"]> = {
      follow_up_call: "FOLLOW_UP_CALL",
      medication_reconciliation: "MEDICATION_RECONCILIATION",
      appointment_scheduling: "APPOINTMENT_SCHEDULED",
      clinical_escalation: "CLINICAL_ESCALATION",
      chart_verification: "CHART_UPDATED",
    };

    logDetails = `Completed '${task.title}' for ${target.patient_id}. Notes: ${payload.outcome_notes || "Done"}`;
    target.intervention_history = [
      {
        id: `log_${Date.now()}`,
        timestamp: now,
        actor,
        actor_role: actorRole,
        action_type: actionMap[task.type] || "FOLLOW_UP_CALL",
        notes: logDetails,
      },
      ...target.intervention_history,
    ];
  } else if (payload.action === "add_task") {
    const newTaskType: CoordinationTaskType = payload.task_type || "follow_up_call";
    const newTask = {
      task_id: `task_${Date.now()}_${Math.floor(Math.random() * 90 + 10)}`,
      type: newTaskType,
      title: (payload.task_title || "Post-Discharge Care Task").trim(),
      description: (payload.task_description || "Scheduled by care coordinator.").trim(),
      due_date: payload.due_date || new Date().toISOString().slice(0, 10),
      priority: target.risk_assessment.risk_category === "High" ? ("Urgent" as const) : ("High" as const),
      status: "pending" as const,
    };
    target.tasks = [newTask, ...target.tasks];
    if (target.follow_up_status === "completed") {
      target.follow_up_status = "in_progress";
    }
    logDetails = `Added task '${newTask.title}' (due ${newTask.due_date}) for ${target.patient_id}.`;
    target.intervention_history = [
      {
        id: `log_${Date.now()}`,
        timestamp: now,
        actor,
        actor_role: actorRole,
        action_type: "CHART_UPDATED",
        notes: logDetails,
      },
      ...target.intervention_history,
    ];
  } else if (payload.action === "escalate") {
    const reason = (payload.escalation_reason || "Clinical deterioration / post-discharge red flag identified").trim();
    target.follow_up_status = "escalated";
    target.escalation_reason = reason;
    target.escalated_at = now;
    target.escalated_by = actor;

    const hasPendingEscalation = target.tasks.some(
      (t) => t.type === "clinical_escalation" && t.status === "pending"
    );
    if (!hasPendingEscalation) {
      target.tasks = [
        {
          task_id: `task_esc_${Date.now()}`,
          type: "clinical_escalation",
          title: "Urgent Clinician Escalation Review",
          description: reason,
          due_date: new Date().toISOString().slice(0, 10),
          priority: "Urgent",
          status: "pending",
        },
        ...target.tasks,
      ];
    }
    logDetails = `ESCALATED patient ${target.patient_id} to clinical staff: ${reason}`;
    target.intervention_history = [
      {
        id: `log_${Date.now()}`,
        timestamp: now,
        actor,
        actor_role: actorRole,
        action_type: "CLINICAL_ESCALATION",
        notes: logDetails,
      },
      ...target.intervention_history,
    ];
  } else if (payload.action === "mark_episode_complete") {
    target.follow_up_status = "completed";
    logDetails = `Marked 30-day post-discharge care coordination episode COMPLETED for ${target.patient_id}. Notes: ${payload.outcome_notes || "All transition goals addressed."}`;
    target.intervention_history = [
      {
        id: `log_${Date.now()}`,
        timestamp: now,
        actor,
        actor_role: actorRole,
        action_type: "EPISODE_COMPLETED",
        notes: logDetails,
      },
      ...target.intervention_history,
    ];
  } else if (payload.action === "reopen_episode") {
    target.follow_up_status = "in_progress";
    logDetails = `Reopened post-discharge care episode for ${target.patient_id}.`;
    target.intervention_history = [
      {
        id: `log_${Date.now()}`,
        timestamp: now,
        actor,
        actor_role: actorRole,
        action_type: "CHART_UPDATED",
        notes: logDetails,
      },
      ...target.intervention_history,
    ];
  } else {
    return { success: false, cases, error: `Unsupported action '${payload.action}'.` };
  }

  target.updated_at = now;
  cases[idx] = target;
  db.readmissionCases = sortReadmissionWorklist(cases);
  db.auditLogs.unshift({
    id: `audit_coord_${Date.now()}`,
    timestamp: now,
    actor,
    action: "SETTINGS_UPDATE",
    details: logDetails,
  });
  writeDb(db);

  return { success: true, caseRecord: target, cases: db.readmissionCases };
}

/**
 * Updates configurable readmission thresholds and immediately recalculates all cases.
 */
export function saveReadmissionThresholds(
  highRiskMin: number,
  mediumRiskMin: number,
  actor: string
): { thresholds: ReadmissionRiskThresholds; cases: ReadmissionCase[] } {
  const db = readDb();
  const now = new Date().toISOString();
  const thresholds: ReadmissionRiskThresholds = {
    highRiskMin,
    mediumRiskMin,
    updated_at: now,
    updated_by: actor,
  };

  db.readmissionThresholds = thresholds;
  const currentCases = db.readmissionCases || [];

  db.readmissionCases = sortReadmissionWorklist(
    currentCases.map((c) => {
      const updatedAssessment = evaluateReadmissionRisk(c, thresholds);
      return {
        ...c,
        risk_assessment: updatedAssessment,
        updated_at: now,
      };
    })
  );

  db.auditLogs.unshift({
    id: `audit_thresh_${Date.now()}`,
    timestamp: now,
    actor,
    action: "SETTINGS_UPDATE",
    details: `Updated readmission risk thresholds: High >= ${highRiskMin}, Medium >= ${mediumRiskMin}. Re-evaluated ${db.readmissionCases.length} cases.`,
  });

  writeDb(db);
  return { thresholds, cases: db.readmissionCases };
}

/**
 * Loads curated clinical test scenarios into persistent storage while keeping any user-entered non-test cases.
 */
export function seedClinicalTestScenariosInDb(actor: string): { cases: ReadmissionCase[]; thresholds: ReadmissionRiskThresholds } {
  const db = readDb();
  const thresholds = db.readmissionThresholds || DEFAULT_READMISSION_THRESHOLDS;
  const nonTestCases = (db.readmissionCases || []).filter((c) => !c.is_test_scenario);
  const scenarios = buildClinicalTestScenarios(thresholds);

  db.readmissionCases = sortReadmissionWorklist([...nonTestCases, ...scenarios]);
  db.readmissionThresholds = thresholds;
  db.auditLogs.unshift({
    id: `audit_rdm_seed_${Date.now()}`,
    timestamp: new Date().toISOString(),
    actor,
    action: "SETTINGS_UPDATE",
    details: `Loaded ${scenarios.length} labeled clinical test scenarios for 30-day readmission workflow validation.`,
  });

  writeDb(db);
  return { cases: db.readmissionCases, thresholds };
}


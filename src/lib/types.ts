export interface ClinicalFeatures {
  pregnancies: number;
  glucose: number;
  blood_pressure: number;
  skin_thickness: number;
  insulin: number;
  bmi: number;
  pedigree: number;
  age: number;
}

export interface DataQualityReport {
  flags: string[];
  is_reliable: boolean;
  flag_count: number;
  has_implausible_glucose: boolean;
  has_implausible_bmi: boolean;
  has_implausible_bp: boolean;
  missing_measurements: string[];
}

export type PriorityTier = "High Priority" | "Moderate Priority" | "Standard Follow-Up";

export interface ScoredPatientRecord {
  patient_id: string;
  patient_name: string;
  patient_phone: string;
  patient_email: string;
  hospital_name: string;
  model_score: number; // 0.0 to 1.0 (real ML model output)
  secondary_lr_score: number;
  priority_tier: PriorityTier;
  clinical_features: ClinicalFeatures;
  key_highlights: string[];
  quality: DataQualityReport;
  rank: number;
  
  // Nurse Action Status
  nurse_review_status: "pending" | "completed";
  nurse_reviewed_at?: string;
  nurse_reviewed_by?: string;

  // Generated messages
  nurse_prompt: string;
  patient_email_subject: string;
  patient_email_body: string;

  // Email status
  email_validation_status: "valid" | "invalid_format" | "duplicate" | "missing";
  email_send_status: "pending_review" | "approved" | "queued" | "sending" | "delivered" | "failed" | "skipped";
  email_sent_at?: string;
  email_error_reason?: string;
  email_retry_count?: number;
  message_id?: string;
}

export interface ExcelValidationResult {
  is_valid: boolean;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  hospital_name: string;
  hospital_name_consistent: boolean;
  detected_hospitals: string[];
  errors: string[];
  warnings: string[];
  duplicate_patient_ids: string[];
  duplicate_emails: string[];
  records: any[];
}

export interface EmailBatchJob {
  batch_id: string;
  hospital_name: string;
  total_recipients: number;
  approved_by: string;
  approved_at: string;
  is_test_mode: boolean;
  status: "idle" | "in_progress" | "completed" | "partially_failed";
  delivered_count: number;
  failed_count: number;
  skipped_count: number;
  started_at: string;
  completed_at?: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: "LOGIN" | "UPLOAD_WORKBOOK" | "RUN_SCORING" | "APPROVE_EMAIL_BATCH" | "DISPATCH_EMAILS" | "EXPORT_EXCEL" | "SETTINGS_UPDATE";
  details: string;
  metadata?: Record<string, any>;
  ip_address?: string;
}

export interface ModelMetrics {
  version: string;
  training_date: string;
  selected_model: {
    key: string;
    name: string;
    rationale: string;
  };
  models_evaluated: {
    [key: string]: {
      name: string;
      hyperparameters: Record<string, any>;
      test_metrics: {
        accuracy: number;
        roc_auc: number;
        pr_auc: number;
        precision: number;
        recall: number;
        specificity: number;
        f1: number;
        brier_score: number;
        confusion_matrix: {
          tn: number;
          fp: number;
          fn: number;
          tp: number;
        };
        roc_curve: {
          fpr: number[];
          tpr: number[];
        };
      };
      feature_explanations: Array<{
        feature: string;
        importance?: number;
        percentage?: number;
        coefficient?: number;
        odds_ratio?: number;
        direction?: string;
        clinical_relevance: string;
      }>;
    };
  };
  clinical_disclaimer: string;
}

// ==========================================
// 30-Day Readmission Risk & Care Coordination
// ==========================================

export type ReadmissionRiskCategory = "High" | "Medium" | "Low";

export type DischargeDisposition =
  | "home_with_support"
  | "home_alone"
  | "home_health"
  | "skilled_nursing"
  | "against_medical_advice"
  | "unknown";

export type IndexAdmissionType = "emergency" | "urgent" | "elective" | "unknown";

export type CoordinationTaskType =
  | "follow_up_call"
  | "medication_reconciliation"
  | "appointment_scheduling"
  | "clinical_escalation"
  | "chart_verification";

export type FollowUpStatus = "pending" | "in_progress" | "escalated" | "completed";

export interface ReadmissionRiskThresholds {
  highRiskMin: number; // Default 60 (score 0-100)
  mediumRiskMin: number; // Default 30 (score 0-100)
  updated_at?: string;
  updated_by?: string;
}

export interface ReadmissionFactorContribution {
  factor_key: string;
  label: string;
  points_earned: number;
  max_points: number;
  observed_value: string;
  clinical_explanation: string;
  is_missing: boolean;
}

export interface ReadmissionRiskAssessment {
  score: number; // 0 to 100 interpretable risk score
  risk_category: ReadmissionRiskCategory;
  model_type: "PROTOTYPE_RULE_BASED";
  model_name: string;
  model_version: string;
  validation_notice: string;
  completeness_percentage: number; // 0 to 100
  confidence_level: "High" | "Moderate" | "Low (Incomplete Discharge Chart)";
  missing_fields: string[];
  potential_unobserved_points: number;
  contributing_factors: ReadmissionFactorContribution[];
  top_risk_drivers: string[];
  plain_language_summary: string;
  assessed_at: string;
}

export interface CoordinationTask {
  task_id: string;
  type: CoordinationTaskType;
  title: string;
  description: string;
  due_date: string; // ISO date YYYY-MM-DD
  priority: "Urgent" | "High" | "Standard";
  status: "pending" | "completed";
  completed_at?: string;
  completed_by?: string;
  outcome_notes?: string;
}

export interface ReadmissionInterventionLog {
  id: string;
  timestamp: string;
  actor: string;
  actor_role: string;
  action_type:
    | "FOLLOW_UP_CALL"
    | "MEDICATION_RECONCILIATION"
    | "APPOINTMENT_SCHEDULED"
    | "CLINICAL_ESCALATION"
    | "COORDINATOR_ASSIGNED"
    | "CHART_UPDATED"
    | "EPISODE_COMPLETED";
  notes: string;
}

export interface ReadmissionCaseInput {
  case_id?: string;
  patient_id: string;
  patient_name: string;
  patient_phone?: string | null;
  patient_email?: string | null;
  age?: number | null;
  sex?: "F" | "M" | "Other" | "Unknown" | null;
  is_test_scenario?: boolean;
  scenario_label?: string;

  // Discharge & Utilization Profile (null = explicitly missing/unrecorded)
  admission_date?: string | null;
  discharge_date: string; // YYYY-MM-DD
  admission_type?: IndexAdmissionType | null;
  length_of_stay_days?: number | null;
  discharge_disposition?: DischargeDisposition | null;

  // Clinical Diagnoses & Comorbidities
  primary_diagnosis?: string | null;
  secondary_diagnoses?: string[];
  comorbidities?: string[];

  // Utilization History
  prior_admissions_6m?: number | null;
  prior_readmissions_30d?: number | null;
  ed_visits_6m?: number | null;

  // Medication Complexity & Changes
  medication_count?: number | null;
  recent_medication_changes?: boolean | null;
  high_risk_medications?: string[];

  // Optional Metabolic / Vital Snapshot (may be cross-referenced from screening DB)
  latest_glucose_mg_dl?: number | null;
  latest_systolic_bp?: number | null;
  linked_screening_score?: number | null;

  assigned_coordinator?: string;
}

export interface ReadmissionCase {
  case_id: string;
  patient_id: string;
  patient_name: string;
  patient_phone?: string | null;
  patient_email?: string | null;
  age?: number | null;
  sex?: "F" | "M" | "Other" | "Unknown" | null;
  is_test_scenario: boolean;
  scenario_label?: string;

  admission_date?: string | null;
  discharge_date: string;
  admission_type: IndexAdmissionType | null;
  length_of_stay_days: number | null;
  discharge_disposition: DischargeDisposition | null;

  primary_diagnosis: string | null;
  secondary_diagnoses: string[];
  comorbidities: string[];

  prior_admissions_6m: number | null;
  prior_readmissions_30d: number | null;
  ed_visits_6m: number | null;

  medication_count: number | null;
  recent_medication_changes: boolean | null;
  high_risk_medications: string[];

  latest_glucose_mg_dl?: number | null;
  latest_systolic_bp?: number | null;
  linked_screening_score?: number | null;

  risk_assessment: ReadmissionRiskAssessment;

  assigned_coordinator: string;
  follow_up_status: FollowUpStatus;
  escalation_reason?: string;
  escalated_at?: string;
  escalated_by?: string;

  recommended_actions: string[];
  tasks: CoordinationTask[];
  intervention_history: ReadmissionInterventionLog[];

  created_at: string;
  updated_at: string;
}

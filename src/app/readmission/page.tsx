"use client";

import React, { useState, useEffect } from "react";
import {
  HeartPulse,
  AlertTriangle,
  CheckCircle2,
  Clock,
  SlidersHorizontal,
  PlusCircle,
  Search,
  Filter,
  UserCheck,
  Phone,
  Pill,
  CalendarClock,
  ShieldAlert,
  FileWarning,
  RefreshCw,
  X,
  Eye,
  EyeOff,
  ChevronRight,
  FlaskConical,
  ClipboardCheck,
  Edit3,
  Lock,
  History,
  Info,
} from "lucide-react";
import {
  ReadmissionCase,
  ReadmissionRiskThresholds,
  CoordinationTaskType,
  DischargeDisposition,
  IndexAdmissionType,
} from "@/lib/types";
import { HIGH_RISK_MEDICATION_CLASSES } from "@/lib/readmission-engine";

interface EnrichedReadmissionCase extends ReadmissionCase {
  masked_phone?: string | null;
  masked_email?: string | null;
  urgency: {
    days_since_discharge: number;
    pending_task_count: number;
    overdue_task_count: number;
    is_overdue: boolean;
  };
}

const COORDINATORS = [
  "Unassigned",
  "Care Coord. Priya Nair",
  "Nurse Elena Vance",
  "Dr. Trashika (Clinical Lead)",
  "PharmD. Arvind Rao",
];

export default function ReadmissionCoordinationPage() {
  const [cases, setCases] = useState<EnrichedReadmissionCase[]>([]);
  const [thresholds, setThresholds] = useState<ReadmissionRiskThresholds>({
    highRiskMin: 60,
    mediumRiskMin: 30,
  });
  const [summary, setSummary] = useState<any>({});
  const [permissions, setPermissions] = useState<any>({});
  const [hospital, setHospital] = useState("HexaClinic");
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" | "info" } | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [riskFilter, setRiskFilter] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ACTIVE");
  const [coordinatorFilter, setCoordinatorFilter] = useState<string>("ALL");

  // Privacy toggle (masked by default in list view)
  const [revealPhiInDetail, setRevealPhiInDetail] = useState(false);

  // Threshold Editor
  const [showThresholdEditor, setShowThresholdEditor] = useState(false);
  const [highMinInput, setHighMinInput] = useState("60");
  const [medMinInput, setMedMinInput] = useState("30");
  const [savingThresholds, setSavingThresholds] = useState(false);

  // Selected Case Drawer/Modal
  const [selectedCase, setSelectedCase] = useState<EnrichedReadmissionCase | null>(null);
  const [detailTab, setDetailTab] = useState<"explanation" | "tasks" | "edit" | "history">("explanation");
  const [taskNotesMap, setTaskNotesMap] = useState<Record<string, string>>({});
  const [escalationReason, setEscalationReason] = useState("");
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskType, setNewTaskType] = useState<CoordinationTaskType>("follow_up_call");
  const [newTaskDue, setNewTaskDue] = useState(new Date().toISOString().slice(0, 10));
  const [coordLoading, setCoordLoading] = useState(false);

  // Enroll / Edit Form State
  const [isEnrollModalOpen, setIsEnrollModalOpen] = useState(false);
  const [patientLookupQuery, setPatientLookupQuery] = useState("");
  const [lookupMatches, setLookupMatches] = useState<any[]>([]);
  const [savingForm, setSavingForm] = useState(false);

  const emptyForm = {
    case_id: "",
    patient_id: "",
    patient_name: "",
    patient_phone: "",
    patient_email: "",
    age: "",
    discharge_date: new Date().toISOString().slice(0, 10),
    admission_type: "emergency" as IndexAdmissionType,
    length_of_stay_days: "",
    discharge_disposition: "home_with_support" as DischargeDisposition,
    primary_diagnosis: "",
    comorbidities_text: "",
    prior_admissions_6m: "",
    prior_readmissions_30d: "",
    ed_visits_6m: "",
    medication_count: "",
    recent_medication_changes: "unknown",
    high_risk_medications: [] as string[],
    latest_glucose_mg_dl: "",
    assigned_coordinator: "Unassigned",
  };
  const [formState, setFormState] = useState(emptyForm);

  const showToastMsg = (msg: string, type: "success" | "error" | "info" = "success") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 5500);
  };

  const fetchReadmissionData = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/readmission");
      const data = await res.json();
      if (data.success) {
        setCases(data.cases || []);
        setThresholds(data.thresholds);
        setHighMinInput(String(data.thresholds.highRiskMin));
        setMedMinInput(String(data.thresholds.mediumRiskMin));
        setSummary(data.summary || {});
        setPermissions(data.permissions || {});
        if (data.hospital) setHospital(data.hospital);
        if (selectedCase) {
          const updated = (data.cases || []).find((c: any) => c.case_id === selectedCase.case_id);
          if (updated) setSelectedCase(updated);
        }
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReadmissionData();
  }, []);

  const handleLoadTestScenarios = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/readmission", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "load_test_scenarios" }),
      });
      const data = await res.json();
      if (data.success) {
        await fetchReadmissionData();
        showToastMsg(data.message, "success");
      } else {
        showToastMsg(data.error || "Failed to load scenarios", "error");
      }
    } catch (err: any) {
      showToastMsg(err.message, "error");
    } finally {
      setLoading(false);
    }
  };

  const handleSaveThresholds = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingThresholds(true);
    try {
      const res = await fetch("/api/readmission/thresholds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          highRiskMin: Number(highMinInput),
          mediumRiskMin: Number(medMinInput),
        }),
      });
      const data = await res.json();
      if (data.success) {
        setShowThresholdEditor(false);
        await fetchReadmissionData();
        showToastMsg(
          `Risk thresholds updated (High >= ${highMinInput}, Medium >= ${medMinInput}) and all cases re-classified.`
        );
      } else {
        showToastMsg(data.error || "Permission denied or invalid values", "error");
      }
    } catch (err: any) {
      showToastMsg(err.message, "error");
    } finally {
      setSavingThresholds(false);
    }
  };

  const handleSearchExistingPatient = async (q: string) => {
    setPatientLookupQuery(q);
    if (q.trim().length < 2) {
      setLookupMatches([]);
      return;
    }
    try {
      const res = await fetch(`/api/readmission?search_patient=${encodeURIComponent(q.trim())}`);
      const data = await res.json();
      if (data.success) {
        setLookupMatches(data.matches || []);
      }
    } catch {
      setLookupMatches([]);
    }
  };

  const prefillFromExistingScreening = (m: any) => {
    setFormState({
      ...emptyForm,
      patient_id: m.patient_id,
      patient_name: m.patient_name,
      patient_phone: m.patient_phone || "",
      patient_email: m.patient_email || "",
      age: m.age ? String(m.age) : "",
      latest_glucose_mg_dl: m.latest_glucose_mg_dl ? String(m.latest_glucose_mg_dl) : "",
      // Intentionally leave inpatient discharge fields blank (null) so clinical history is never fabricated!
      admission_type: "unknown",
      discharge_disposition: "unknown",
      recent_medication_changes: "unknown",
    });
    setLookupMatches([]);
    setPatientLookupQuery("");
    showToastMsg(
      `Linked ${m.patient_name} (${m.patient_id}). Demographic & recorded glucose pulled; please document actual inpatient discharge fields.`,
      "info"
    );
  };

  const openEditForSelectedCase = (c: EnrichedReadmissionCase) => {
    setFormState({
      case_id: c.case_id,
      patient_id: c.patient_id,
      patient_name: c.patient_name,
      patient_phone: c.patient_phone || "",
      patient_email: c.patient_email || "",
      age: c.age !== null && c.age !== undefined ? String(c.age) : "",
      discharge_date: c.discharge_date,
      admission_type: c.admission_type || "unknown",
      length_of_stay_days:
        c.length_of_stay_days !== null && c.length_of_stay_days !== undefined
          ? String(c.length_of_stay_days)
          : "",
      discharge_disposition: c.discharge_disposition || "unknown",
      primary_diagnosis: c.primary_diagnosis || "",
      comorbidities_text: (c.comorbidities || []).join(", "),
      prior_admissions_6m:
        c.prior_admissions_6m !== null && c.prior_admissions_6m !== undefined
          ? String(c.prior_admissions_6m)
          : "",
      prior_readmissions_30d:
        c.prior_readmissions_30d !== null && c.prior_readmissions_30d !== undefined
          ? String(c.prior_readmissions_30d)
          : "",
      ed_visits_6m:
        c.ed_visits_6m !== null && c.ed_visits_6m !== undefined ? String(c.ed_visits_6m) : "",
      medication_count:
        c.medication_count !== null && c.medication_count !== undefined
          ? String(c.medication_count)
          : "",
      recent_medication_changes:
        c.recent_medication_changes === true
          ? "yes"
          : c.recent_medication_changes === false
          ? "no"
          : "unknown",
      high_risk_medications: c.high_risk_medications || [],
      latest_glucose_mg_dl:
        c.latest_glucose_mg_dl !== null && c.latest_glucose_mg_dl !== undefined
          ? String(c.latest_glucose_mg_dl)
          : "",
      assigned_coordinator: c.assigned_coordinator || "Unassigned",
    });
  };

  const handleSaveDischargeChart = async (e: React.FormEvent, isModalSubmit: boolean) => {
    e.preventDefault();
    setSavingForm(true);
    try {
      const payload = {
        case_id: formState.case_id || undefined,
        patient_id: formState.patient_id,
        patient_name: formState.patient_name,
        patient_phone: formState.patient_phone || null,
        patient_email: formState.patient_email || null,
        age: formState.age !== "" ? Number(formState.age) : null,
        discharge_date: formState.discharge_date,
        admission_type: formState.admission_type,
        length_of_stay_days:
          formState.length_of_stay_days !== "" ? Number(formState.length_of_stay_days) : null,
        discharge_disposition: formState.discharge_disposition,
        primary_diagnosis: formState.primary_diagnosis.trim() || null,
        comorbidities: formState.comorbidities_text.trim()
          ? formState.comorbidities_text
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : formState.case_id
          ? []
          : undefined,
        prior_admissions_6m:
          formState.prior_admissions_6m !== "" ? Number(formState.prior_admissions_6m) : null,
        prior_readmissions_30d:
          formState.prior_readmissions_30d !== "" ? Number(formState.prior_readmissions_30d) : null,
        ed_visits_6m: formState.ed_visits_6m !== "" ? Number(formState.ed_visits_6m) : null,
        medication_count:
          formState.medication_count !== "" ? Number(formState.medication_count) : null,
        recent_medication_changes:
          formState.recent_medication_changes === "yes"
            ? true
            : formState.recent_medication_changes === "no"
            ? false
            : null,
        high_risk_medications: formState.high_risk_medications,
        latest_glucose_mg_dl:
          formState.latest_glucose_mg_dl !== "" ? Number(formState.latest_glucose_mg_dl) : null,
        assigned_coordinator: formState.assigned_coordinator,
      };

      const res = await fetch("/api/readmission", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.success) {
        showToastMsg(data.message);
        await fetchReadmissionData();
        if (isModalSubmit) {
          setIsEnrollModalOpen(false);
          setFormState(emptyForm);
        } else if (data.caseRecord) {
          setSelectedCase(data.caseRecord);
          setDetailTab("explanation");
        }
      } else {
        showToastMsg(data.error || "Failed to save chart", "error");
      }
    } catch (err: any) {
      showToastMsg(err.message, "error");
    } finally {
      setSavingForm(false);
    }
  };

  const runCoordinationAction = async (caseId: string, payload: any, successMsg: string) => {
    setCoordLoading(true);
    try {
      const res = await fetch("/api/readmission/coordinate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ case_id: caseId, ...payload }),
      });
      const data = await res.json();
      if (data.success) {
        setSelectedCase(data.caseRecord);
        await fetchReadmissionData();
        showToastMsg(successMsg);
      } else {
        showToastMsg(data.error || "Action failed", "error");
      }
    } catch (err: any) {
      showToastMsg(err.message, "error");
    } finally {
      setCoordLoading(false);
    }
  };

  const filteredCases = cases.filter((c) => {
    const q = search.toLowerCase();
    const matchesSearch =
      c.patient_id.toLowerCase().includes(q) ||
      c.patient_name.toLowerCase().includes(q) ||
      (c.primary_diagnosis || "").toLowerCase().includes(q) ||
      c.assigned_coordinator.toLowerCase().includes(q);

    const matchesRisk =
      riskFilter === "ALL" || c.risk_assessment.risk_category === riskFilter;

    const matchesStatus =
      statusFilter === "ALL" ||
      (statusFilter === "ACTIVE" && c.follow_up_status !== "completed") ||
      (statusFilter === "OVERDUE" && c.urgency.is_overdue) ||
      (statusFilter === "ESCALATED" && c.follow_up_status === "escalated") ||
      (statusFilter === "COMPLETED" && c.follow_up_status === "completed");

    const matchesCoord =
      coordinatorFilter === "ALL" || c.assigned_coordinator === coordinatorFilter;

    return matchesSearch && matchesRisk && matchesStatus && matchesCoord;
  });

  const getRiskBadgeClass = (cat: string) => {
    if (cat === "High") return "clinical-badge-high";
    if (cat === "Medium") return "clinical-badge-moderate";
    return "clinical-badge-standard";
  };

  const getStatusBadge = (c: EnrichedReadmissionCase) => {
    if (c.follow_up_status === "escalated") {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-red-600 text-white">
          Escalated
        </span>
      );
    }
    if (c.follow_up_status === "completed") {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-200">
          Completed
        </span>
      );
    }
    if (c.urgency.is_overdue) {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-300">
          Overdue Task ({c.urgency.overdue_task_count})
        </span>
      );
    }
    if (c.follow_up_status === "in_progress") {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-teal-50 text-teal-800 border border-teal-200">
          In Progress
        </span>
      );
    }
    return (
      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-slate-100 text-slate-700 border border-slate-200">
        Pending Call
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`px-5 py-3.5 rounded-2xl shadow-lg flex items-center justify-between text-xs font-bold border ${
            toast.type === "error"
              ? "bg-red-600 text-white border-red-400"
              : toast.type === "info"
              ? "bg-navy-900 text-white border-teal-400"
              : "bg-emerald-600 text-white border-emerald-400"
          }`}
        >
          <span>{toast.msg}</span>
          <button onClick={() => setToast(null)} className="ml-4 hover:opacity-80">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Clinical Prototype & Methodological Distinction Notice */}
      <div className="bg-gradient-to-r from-indigo-50 via-white to-teal-50 border border-indigo-200 rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-start gap-3">
          <div className="p-2 bg-indigo-100 text-indigo-800 rounded-xl shrink-0">
            <Info className="w-4 h-4" />
          </div>
          <div className="text-xs text-slate-700 leading-relaxed">
            <div className="flex flex-wrap items-center gap-2 mb-0.5">
              <strong className="text-navy-900">
                30-Day Readmission Risk Model: LACE+-Adapted Prototype Rule-Based Heuristic (v1.0-prototype)
              </strong>
              <span className="px-2 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-900 rounded border border-amber-300">
                Not Locally Validated ML
              </span>
            </div>
            <p>
              Unlike the Pima-validated outpatient diabetes screening model, inpatient readmission risk here uses a transparent, additive 0&ndash;100 clinical heuristic across utilization, LOS, diagnosis severity, comorbidities, medication risk, and discharge support. Missing chart fields are flagged explicitly rather than fabricated.
            </p>
          </div>
        </div>
        <div className="text-[11px] font-mono bg-white px-3 py-1.5 rounded-xl border border-slate-200 text-navy-900 shrink-0">
          Role: <strong>{permissions.role || "LOADING"}</strong>
        </div>
      </div>

      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-slate-200 shadow-xs">
        <div>
          <h1 className="text-xl font-extrabold text-navy-900 flex items-center gap-2">
            <HeartPulse className="w-6 h-6 text-teal-600" />
            30-Day Hospital Readmission &amp; Post-Discharge Care Coordination
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Prioritized transition worklist for {hospital} &mdash; Risk thresholds: High &ge;{thresholds.highRiskMin}, Medium &ge;{thresholds.mediumRiskMin}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handleLoadTestScenarios}
            disabled={loading || !permissions.canCoordinateCare}
            className="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold text-xs rounded-xl flex items-center gap-1.5 transition-colors disabled:opacity-50"
            title="Load 5 labeled test scenarios covering High, Medium, Low, Overdue, and Incomplete Chart cases"
          >
            <FlaskConical className="w-4 h-4 text-indigo-600" />
            <span>Load Test Scenarios</span>
          </button>

          <button
            onClick={() => setShowThresholdEditor(!showThresholdEditor)}
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-navy-900 border border-slate-200 font-bold text-xs rounded-xl flex items-center gap-1.5 transition-colors"
          >
            <SlidersHorizontal className="w-4 h-4 text-teal-600" />
            <span>Thresholds</span>
          </button>

          <button
            onClick={() => {
              setFormState(emptyForm);
              setIsEnrollModalOpen(true);
            }}
            disabled={!permissions.canCoordinateCare}
            className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 transition-colors shadow-xs disabled:opacity-50"
          >
            <PlusCircle className="w-4 h-4" />
            <span>Enroll Discharged Patient</span>
          </button>

          <button
            onClick={fetchReadmissionData}
            className="p-2 text-slate-500 hover:text-navy-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
            title="Refresh worklist"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin text-teal-600" : ""}`} />
          </button>
        </div>
      </div>

      {/* Configurable Thresholds Panel */}
      {showThresholdEditor && (
        <form
          onSubmit={handleSaveThresholds}
          className="bg-white p-5 rounded-2xl border border-teal-200 shadow-xs flex flex-col md:flex-row md:items-end justify-between gap-4"
        >
          <div>
            <h3 className="text-sm font-bold text-navy-900 flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-teal-600" />
              Configurable Readmission Risk Category Thresholds (0&ndash;100 Scale)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Requires Clinical Triage Lead or Admin role. Updating thresholds re-classifies all active cases immediately.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3 text-xs">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Medium Risk Min (&ge;)</label>
              <input
                type="number"
                min={5}
                max={90}
                value={medMinInput}
                onChange={(e) => setMedMinInput(e.target.value)}
                disabled={!permissions.canConfigureThresholds}
                className="w-24 px-3 py-1.5 border border-slate-300 rounded-lg font-mono font-bold text-navy-900 disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">High Risk Min (&ge;)</label>
              <input
                type="number"
                min={10}
                max={95}
                value={highMinInput}
                onChange={(e) => setHighMinInput(e.target.value)}
                disabled={!permissions.canConfigureThresholds}
                className="w-24 px-3 py-1.5 border border-slate-300 rounded-lg font-mono font-bold text-navy-900 disabled:bg-slate-100"
              />
            </div>
            {permissions.canConfigureThresholds ? (
              <button
                type="submit"
                disabled={savingThresholds}
                className="px-4 py-2 bg-navy-900 hover:bg-navy-800 text-white font-bold rounded-xl"
              >
                {savingThresholds ? "Applying..." : "Apply Thresholds"}
              </button>
            ) : (
              <span className="px-3 py-2 bg-amber-50 text-amber-800 border border-amber-200 rounded-xl font-semibold flex items-center gap-1">
                <Lock className="w-3.5 h-3.5" /> Read-Only for {permissions.role}
              </span>
            )}
          </div>
        </form>
      )}

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-500 uppercase block">Active Discharges</span>
          <strong className="text-2xl font-extrabold text-navy-900 font-mono mt-1 block">
            {summary.active_cases ?? 0}
          </strong>
          <span className="text-[11px] text-slate-400">
            {summary.completed_count ?? 0} episode(s) completed
          </span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-red-200/80 shadow-xs">
          <span className="text-[10px] font-bold text-red-700 uppercase block">High Readmission Risk</span>
          <strong className="text-2xl font-extrabold text-red-700 font-mono mt-1 block">
            {summary.high_risk_count ?? 0}
          </strong>
          <span className="text-[11px] text-red-600">Score &ge; {thresholds.highRiskMin}/100</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-amber-200/80 shadow-xs">
          <span className="text-[10px] font-bold text-amber-800 uppercase block">Overdue Follow-Ups</span>
          <strong className="text-2xl font-extrabold text-amber-700 font-mono mt-1 block">
            {summary.overdue_count ?? 0}
          </strong>
          <span className="text-[11px] text-amber-700">Past due transition window</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-rose-200/80 shadow-xs">
          <span className="text-[10px] font-bold text-rose-800 uppercase block">Clinical Escalations</span>
          <strong className="text-2xl font-extrabold text-rose-700 font-mono mt-1 block">
            {summary.escalated_count ?? 0}
          </strong>
          <span className="text-[11px] text-rose-700">Awaiting MD / Lead review</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-indigo-700 uppercase block">Chart Completeness</span>
          <strong className="text-2xl font-extrabold text-indigo-700 font-mono mt-1 block">
            {summary.avg_completeness ?? 100}%
          </strong>
          <span className="text-[11px] text-slate-500">
            {summary.incomplete_chart_count ?? 0} incomplete chart(s)
          </span>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col lg:flex-row items-center justify-between gap-3">
        <div className="relative w-full lg:w-80">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
          <input
            type="text"
            placeholder="Search Patient Name, ID, Diagnosis, Coordinator..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600 text-navy-900 font-medium"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto text-xs">
          <div className="flex items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <span className="font-semibold text-slate-600">Risk:</span>
            <select
              value={riskFilter}
              onChange={(e) => setRiskFilter(e.target.value)}
              className="px-2.5 py-1 border border-slate-300 rounded-lg bg-slate-50 text-navy-900 font-semibold"
            >
              <option value="ALL">All Risk Levels</option>
              <option value="High">High Risk</option>
              <option value="Medium">Medium Risk</option>
              <option value="Low">Low Risk</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="font-semibold text-slate-600">Workflow Status:</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-2.5 py-1 border border-slate-300 rounded-lg bg-slate-50 text-navy-900 font-semibold"
            >
              <option value="ACTIVE">Active Coordination</option>
              <option value="OVERDUE">Overdue Tasks Only</option>
              <option value="ESCALATED">Escalated Cases</option>
              <option value="COMPLETED">Completed Episodes</option>
              <option value="ALL">All Statuses</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="font-semibold text-slate-600">Coordinator:</span>
            <select
              value={coordinatorFilter}
              onChange={(e) => setCoordinatorFilter(e.target.value)}
              className="px-2.5 py-1 border border-slate-300 rounded-lg bg-slate-50 text-navy-900 font-semibold"
            >
              <option value="ALL">All Coordinators</option>
              {COORDINATORS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Empty State */}
      {cases.length === 0 && !loading && (
        <div className="bg-white rounded-2xl p-12 text-center border border-slate-200 space-y-4">
          <div className="w-16 h-16 rounded-2xl bg-teal-50 text-teal-600 flex items-center justify-center mx-auto border border-teal-100">
            <HeartPulse className="w-8 h-8" />
          </div>
          <h3 className="text-base font-bold text-navy-900">
            No Discharged Patients Enrolled in Care Coordination Yet
          </h3>
          <p className="text-xs text-slate-500 max-w-lg mx-auto">
            Enroll a discharged patient (or link an existing HexaClinic screening patient) to calculate 30-day readmission risk and coordinate follow-ups, or load the curated clinical test scenarios to evaluate the module.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              onClick={handleLoadTestScenarios}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-2"
            >
              <FlaskConical className="w-4 h-4" />
              <span>Load 5 Clinical Test Scenarios</span>
            </button>
            <button
              onClick={() => {
                setFormState(emptyForm);
                setIsEnrollModalOpen(true);
              }}
              className="px-5 py-2.5 bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-2"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Enroll Discharged Patient</span>
            </button>
          </div>
        </div>
      )}

      {/* Prioritized Care Coordination Worklist */}
      {cases.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              Showing <strong>{filteredCases.length}</strong> of <strong>{cases.length}</strong> post-discharge patients
            </span>
            <span className="text-[11px] font-mono text-teal-700">
              Priority Order: Escalated &rarr; Overdue Tasks &rarr; Risk Score DESC &rarr; Days Post-Discharge DESC
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-navy-900 border-b border-slate-200 font-bold uppercase text-[10px] tracking-wider">
                  <th className="py-3 px-3 text-center">Priority</th>
                  <th className="py-3 px-3">Patient &amp; Discharge</th>
                  <th className="py-3 px-3">Risk Score (0&ndash;100)</th>
                  <th className="py-3 px-3">Key Contributing Risk Factors</th>
                  <th className="py-3 px-3">Coordinator</th>
                  <th className="py-3 px-3">Follow-Up Tasks</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {filteredCases.map((c, idx) => (
                  <tr
                    key={c.case_id}
                    onClick={() => {
                      setSelectedCase(c);
                      setDetailTab("explanation");
                      setRevealPhiInDetail(false);
                    }}
                    className="hover:bg-slate-50/90 transition-colors cursor-pointer"
                  >
                    <td className="py-3.5 px-3 text-center">
                      <span className="font-mono font-extrabold text-navy-900 bg-slate-100 px-2 py-0.5 rounded-full">
                        #{idx + 1}
                      </span>
                    </td>
                    <td className="py-3.5 px-3">
                      <div className="flex items-center gap-1.5">
                        <strong className="text-navy-900 font-bold">{c.patient_name}</strong>
                        <span className="font-mono text-[10px] text-slate-500">({c.patient_id})</span>
                        {c.is_test_scenario && (
                          <span className="px-1.5 py-0.5 text-[9px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 rounded">
                            TEST
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Discharged: <span className="font-mono font-semibold text-slate-700">{c.discharge_date}</span> ({c.urgency.days_since_discharge}d ago)
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                        {c.primary_diagnosis || "Primary diagnosis unrecorded"} • Phone: {c.masked_phone || "Unrecorded"}
                      </div>
                    </td>

                    <td className="py-3.5 px-3">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-extrabold text-sm text-navy-900">
                          {c.risk_assessment.score}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${getRiskBadgeClass(c.risk_assessment.risk_category)}`}>
                          {c.risk_assessment.risk_category} Risk
                        </span>
                      </div>
                      <div className="w-28 h-1.5 bg-slate-100 rounded-full overflow-hidden mt-1.5">
                        <div
                          className={`h-full rounded-full ${
                            c.risk_assessment.risk_category === "High"
                              ? "bg-red-600"
                              : c.risk_assessment.risk_category === "Medium"
                              ? "bg-amber-500"
                              : "bg-emerald-500"
                          }`}
                          style={{ width: `${c.risk_assessment.score}%` }}
                        />
                      </div>
                      {c.risk_assessment.missing_fields.length > 0 && (
                        <div className="text-[10px] text-amber-700 font-semibold flex items-center gap-1 mt-1">
                          <FileWarning className="w-3 h-3" />
                          <span>{c.risk_assessment.completeness_percentage}% complete ({c.risk_assessment.missing_fields.length} missing)</span>
                        </div>
                      )}
                    </td>

                    <td className="py-3.5 px-3 max-w-xs">
                      <ul className="space-y-0.5 text-[11px] text-slate-700">
                        {c.risk_assessment.top_risk_drivers.slice(0, 2).map((d, i) => (
                          <li key={i} className="truncate">
                            &bull; {d}
                          </li>
                        ))}
                      </ul>
                    </td>

                    <td className="py-3.5 px-3">
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-navy-900 bg-slate-50 px-2 py-1 rounded-lg border border-slate-200">
                        <UserCheck className="w-3 h-3 text-teal-600" />
                        {c.assigned_coordinator}
                      </span>
                    </td>

                    <td className="py-3.5 px-3">
                      <div className="text-[11px] font-semibold text-navy-900">
                        {c.urgency.pending_task_count} pending / {c.tasks.length} total
                      </div>
                      <div className="text-[10px] text-slate-500 truncate max-w-[180px]">
                        Next: {c.tasks.find((t) => t.status === "pending")?.title || "All tasks completed"}
                      </div>
                    </td>

                    <td className="py-3.5 px-3">{getStatusBadge(c)}</td>

                    <td className="py-3.5 px-3 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedCase(c);
                          setDetailTab("explanation");
                          setRevealPhiInDetail(false);
                        }}
                        className="px-3 py-1.5 bg-navy-900 hover:bg-navy-800 text-white text-[11px] font-bold rounded-lg inline-flex items-center gap-1"
                      >
                        <span>Coordinate</span>
                        <ChevronRight className="w-3.5 h-3.5 text-teal-300" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Patient-Level Risk Explanation & Care Coordination Drawer/Modal */}
      {selectedCase && (
        <div className="fixed inset-0 z-50 bg-navy-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-4xl w-full shadow-2xl border border-slate-200 my-6 overflow-hidden flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="p-5 bg-navy-900 text-white flex items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs bg-teal-500/20 text-teal-200 px-2 py-0.5 rounded border border-teal-400/30">
                    {selectedCase.case_id} • {selectedCase.patient_id}
                  </span>
                  {selectedCase.is_test_scenario && (
                    <span className="text-[10px] font-bold bg-indigo-500/30 text-indigo-100 px-2 py-0.5 rounded border border-indigo-400/40">
                      Clinical Test Scenario
                    </span>
                  )}
                  <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold ${getRiskBadgeClass(selectedCase.risk_assessment.risk_category)}`}>
                    {selectedCase.risk_assessment.score}/100 ({selectedCase.risk_assessment.risk_category} Risk)
                  </span>
                </div>
                <h2 className="text-lg font-extrabold mt-1.5">
                  {selectedCase.patient_name}{" "}
                  <span className="text-xs font-normal text-slate-300">
                    ({selectedCase.age ? `${selectedCase.age} yrs` : "Age unrecorded"} • Discharged {selectedCase.discharge_date})
                  </span>
                </h2>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300 mt-1">
                  <span>
                    Phone:{" "}
                    <strong className="font-mono text-white">
                      {revealPhiInDetail && permissions.canViewUnmaskedPhi
                        ? selectedCase.patient_phone || "Unrecorded"
                        : selectedCase.masked_phone || "Unrecorded"}
                    </strong>
                  </span>
                  <span>&bull;</span>
                  <span>
                    Email:{" "}
                    <strong className="font-mono text-white">
                      {revealPhiInDetail && permissions.canViewUnmaskedPhi
                        ? selectedCase.patient_email || "Unrecorded"
                        : selectedCase.masked_email || "Unrecorded"}
                    </strong>
                  </span>
                  {permissions.canViewUnmaskedPhi && (
                    <button
                      onClick={() => setRevealPhiInDetail(!revealPhiInDetail)}
                      className="text-teal-300 hover:text-teal-200 inline-flex items-center gap-1 underline"
                    >
                      {revealPhiInDetail ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      <span>{revealPhiInDetail ? "Mask Contact" : "Reveal Contact"}</span>
                    </button>
                  )}
                </div>
              </div>

              <button
                onClick={() => setSelectedCase(null)}
                className="text-slate-300 hover:text-white p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Sub-Navigation Tabs */}
            <div className="bg-slate-50 border-b border-slate-200 px-5 py-2 flex items-center gap-2 overflow-x-auto text-xs">
              <button
                onClick={() => setDetailTab("explanation")}
                className={`px-3 py-1.5 rounded-lg font-bold transition-colors ${
                  detailTab === "explanation"
                    ? "bg-navy-900 text-white"
                    : "text-slate-600 hover:bg-slate-200"
                }`}
              >
                Risk Score &amp; Explanations
              </button>
              <button
                onClick={() => setDetailTab("tasks")}
                className={`px-3 py-1.5 rounded-lg font-bold transition-colors flex items-center gap-1.5 ${
                  detailTab === "tasks"
                    ? "bg-navy-900 text-white"
                    : "text-slate-600 hover:bg-slate-200"
                }`}
              >
                <span>Care Coordination ({selectedCase.urgency.pending_task_count} Pending)</span>
              </button>
              <button
                onClick={() => {
                  openEditForSelectedCase(selectedCase);
                  setDetailTab("edit");
                }}
                disabled={!permissions.canCoordinateCare}
                className={`px-3 py-1.5 rounded-lg font-bold transition-colors flex items-center gap-1 disabled:opacity-50 ${
                  detailTab === "edit"
                    ? "bg-navy-900 text-white"
                    : "text-slate-600 hover:bg-slate-200"
                }`}
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Update Discharge Chart</span>
              </button>
              <button
                onClick={() => setDetailTab("history")}
                className={`px-3 py-1.5 rounded-lg font-bold transition-colors flex items-center gap-1 ${
                  detailTab === "history"
                    ? "bg-navy-900 text-white"
                    : "text-slate-600 hover:bg-slate-200"
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>Audit Log ({selectedCase.intervention_history.length})</span>
              </button>
            </div>

            {/* Tab Content Area */}
            <div className="p-5 overflow-y-auto space-y-5 flex-1">
              {detailTab === "explanation" && (
                <div className="space-y-4">
                  {/* Summary & Model Transparency Banner */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-navy-900">
                        {selectedCase.risk_assessment.model_name}
                      </span>
                      <span className="text-[11px] font-mono text-slate-600">
                        Chart Completeness: <strong>{selectedCase.risk_assessment.completeness_percentage}%</strong> &bull; Confidence: <strong>{selectedCase.risk_assessment.confidence_level}</strong>
                      </span>
                    </div>
                    <p className="text-xs text-slate-800 leading-relaxed font-medium">
                      {selectedCase.risk_assessment.plain_language_summary}
                    </p>
                    <p className="text-[11px] text-amber-800 bg-amber-50 px-3 py-1.5 rounded-lg border border-amber-200">
                      {selectedCase.risk_assessment.validation_notice}
                    </p>
                  </div>

                  {/* Explicit Missing Data Callout */}
                  {selectedCase.risk_assessment.missing_fields.length > 0 && (
                    <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-1.5 text-xs">
                      <div className="font-bold text-amber-950 flex items-center gap-1.5">
                        <FileWarning className="w-4 h-4 text-amber-700" />
                        <span>
                          Incomplete Discharge Information Detected ({selectedCase.risk_assessment.missing_fields.length} Missing Domains)
                        </span>
                      </div>
                      <p className="text-amber-900">
                        Missing values were <strong>not fabricated or imputed to high risk</strong>. Completing these fields could add up to{" "}
                        <strong>+{selectedCase.risk_assessment.potential_unobserved_points} risk points</strong>:
                      </p>
                      <ul className="list-disc list-inside text-amber-950 font-semibold">
                        {selectedCase.risk_assessment.missing_fields.map((mf, i) => (
                          <li key={i}>{mf}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Factor-by-Factor Additive Contribution Breakdown */}
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-navy-900">
                      Interpretable Score Breakdown (Observed Score: {selectedCase.risk_assessment.score} / 100 Points)
                    </h3>
                    <div className="grid grid-cols-1 gap-2.5">
                      {selectedCase.risk_assessment.contributing_factors.map((f) => (
                        <div
                          key={f.factor_key}
                          className={`p-3 rounded-xl border text-xs ${
                            f.is_missing
                              ? "bg-amber-50/50 border-amber-200"
                              : f.points_earned > 0
                              ? "bg-white border-slate-200"
                              : "bg-slate-50/70 border-slate-200/70"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <strong className="text-navy-900">{f.label}</strong>
                              <span className="ml-2 font-mono text-[11px] text-slate-600">
                                ({f.observed_value})
                              </span>
                            </div>
                            <span
                              className={`font-mono font-extrabold px-2 py-0.5 rounded ${
                                f.is_missing
                                  ? "bg-amber-100 text-amber-900"
                                  : f.points_earned >= 8
                                  ? "bg-red-50 text-red-800 border border-red-200"
                                  : f.points_earned > 0
                                  ? "bg-teal-50 text-teal-800 border border-teal-200"
                                  : "bg-slate-100 text-slate-500"
                              }`}
                            >
                              {f.is_missing ? "Missing (0 / " + f.max_points + ")" : `+${f.points_earned} / ${f.max_points} pts`}
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden my-1.5">
                            <div
                              className={`h-full rounded-full ${
                                f.points_earned >= 8
                                  ? "bg-red-500"
                                  : f.points_earned > 0
                                  ? "bg-teal-600"
                                  : "bg-slate-300"
                              }`}
                              style={{ width: `${(f.points_earned / f.max_points) * 100}%` }}
                            />
                          </div>
                          <p className="text-[11px] text-slate-600">{f.clinical_explanation}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {detailTab === "tasks" && (
                <div className="space-y-5">
                  {/* Coordinator Assignment & Episode Status Row */}
                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-700">Assigned Coordinator:</span>
                      <select
                        value={selectedCase.assigned_coordinator}
                        disabled={!permissions.canCoordinateCare || coordLoading}
                        onChange={(e) =>
                          runCoordinationAction(
                            selectedCase.case_id,
                            { action: "assign_coordinator", coordinator_name: e.target.value },
                            `Assigned ${e.target.value} to ${selectedCase.patient_name}.`
                          )
                        }
                        className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-navy-900 font-bold"
                      >
                        {COORDINATORS.map((coord) => (
                          <option key={coord} value={coord}>
                            {coord}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {selectedCase.follow_up_status !== "completed" ? (
                        <button
                          onClick={() =>
                            runCoordinationAction(
                              selectedCase.case_id,
                              { action: "mark_episode_complete" },
                              `Marked 30-day episode completed for ${selectedCase.patient_name}.`
                            )
                          }
                          disabled={!permissions.canCoordinateCare || coordLoading}
                          className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Complete Episode</span>
                        </button>
                      ) : (
                        <button
                          onClick={() =>
                            runCoordinationAction(
                              selectedCase.case_id,
                              { action: "reopen_episode" },
                              `Reopened coordination episode for ${selectedCase.patient_name}.`
                            )
                          }
                          disabled={!permissions.canCoordinateCare || coordLoading}
                          className="px-3.5 py-1.5 bg-slate-700 hover:bg-slate-800 text-white font-bold rounded-xl"
                        >
                          Reopen Episode
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Escalation Banner or Form */}
                  {selectedCase.follow_up_status === "escalated" && (
                    <div className="bg-red-50 border border-red-300 rounded-xl p-4 text-xs text-red-950">
                      <strong className="flex items-center gap-1.5 text-red-900">
                        <ShieldAlert className="w-4 h-4 text-red-600" />
                        Clinical Escalation Active (Escalated by {selectedCase.escalated_by})
                      </strong>
                      <p className="mt-1 font-medium">{selectedCase.escalation_reason}</p>
                    </div>
                  )}

                  {/* Task Checklist */}
                  <div className="space-y-3">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-navy-900">
                      Post-Discharge Coordination Tasks
                    </h3>
                    {selectedCase.tasks.map((task) => {
                      const todayIso = new Date().toISOString().slice(0, 10);
                      const isOverdue = task.status === "pending" && task.due_date < todayIso;
                      return (
                        <div
                          key={task.task_id}
                          className={`p-4 rounded-xl border text-xs space-y-2 ${
                            task.status === "completed"
                              ? "bg-emerald-50/50 border-emerald-200"
                              : isOverdue
                              ? "bg-amber-50/70 border-amber-300"
                              : "bg-white border-slate-200"
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              {task.type === "follow_up_call" && <Phone className="w-4 h-4 text-teal-600" />}
                              {task.type === "medication_reconciliation" && <Pill className="w-4 h-4 text-indigo-600" />}
                              {task.type === "appointment_scheduling" && <CalendarClock className="w-4 h-4 text-navy-700" />}
                              {task.type === "clinical_escalation" && <ShieldAlert className="w-4 h-4 text-red-600" />}
                              {task.type === "chart_verification" && <FileWarning className="w-4 h-4 text-amber-600" />}
                              <strong className="text-navy-900">{task.title}</strong>
                              <span
                                className={`px-2 py-0.5 text-[10px] font-bold rounded ${
                                  task.priority === "Urgent"
                                    ? "bg-red-100 text-red-800"
                                    : task.priority === "High"
                                    ? "bg-amber-100 text-amber-800"
                                    : "bg-slate-100 text-slate-700"
                                }`}
                              >
                                {task.priority}
                              </span>
                              {isOverdue && (
                                <span className="px-2 py-0.5 text-[10px] font-bold bg-red-600 text-white rounded">
                                  OVERDUE
                                </span>
                              )}
                            </div>
                            <span className="font-mono text-[11px] text-slate-500">
                              Due: {task.due_date}
                            </span>
                          </div>

                          <p className="text-slate-600">{task.description}</p>

                          {task.status === "completed" ? (
                            <div className="bg-white/90 p-2.5 rounded-lg border border-emerald-200 text-emerald-900 text-[11px]">
                              <strong>Completed by {task.completed_by}:</strong> {task.outcome_notes}
                            </div>
                          ) : (
                            permissions.canCoordinateCare && (
                              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                                <input
                                  type="text"
                                  placeholder="Enter call / med rec / appointment outcome notes..."
                                  value={taskNotesMap[task.task_id] || ""}
                                  onChange={(e) =>
                                    setTaskNotesMap({ ...taskNotesMap, [task.task_id]: e.target.value })
                                  }
                                  className="flex-1 px-3 py-1.5 border border-slate-300 rounded-lg text-xs"
                                />
                                <button
                                  onClick={() =>
                                    runCoordinationAction(
                                      selectedCase.case_id,
                                      {
                                        action: "complete_task",
                                        task_id: task.task_id,
                                        outcome_notes: taskNotesMap[task.task_id] || "Completed per protocol.",
                                      },
                                      `Completed task: ${task.title}`
                                    )
                                  }
                                  disabled={coordLoading}
                                  className="px-3.5 py-1.5 bg-teal-600 hover:bg-teal-700 text-white font-bold rounded-lg shrink-0"
                                >
                                  Mark Completed
                                </button>
                              </div>
                            )
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Add Custom Task & Clinical Escalation Controls */}
                  {permissions.canCoordinateCare && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-200 text-xs">
                      <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-2.5">
                        <h4 className="font-bold text-navy-900 flex items-center gap-1.5">
                          <ClipboardCheck className="w-4 h-4 text-teal-600" />
                          Schedule New Follow-Up Intervention
                        </h4>
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={newTaskType}
                            onChange={(e) => setNewTaskType(e.target.value as CoordinationTaskType)}
                            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                          >
                            <option value="follow_up_call">Follow-Up Call</option>
                            <option value="medication_reconciliation">Medication Reconciliation</option>
                            <option value="appointment_scheduling">Appointment Scheduling</option>
                            <option value="chart_verification">Verify Missing Chart</option>
                          </select>
                          <input
                            type="date"
                            value={newTaskDue}
                            onChange={(e) => setNewTaskDue(e.target.value)}
                            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono"
                          />
                        </div>
                        <input
                          type="text"
                          placeholder="Task title (e.g., Confirm Cardiology visit)..."
                          value={newTaskTitle}
                          onChange={(e) => setNewTaskTitle(e.target.value)}
                          className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                        />
                        <button
                          onClick={() => {
                            if (!newTaskTitle.trim()) return;
                            runCoordinationAction(
                              selectedCase.case_id,
                              {
                                action: "add_task",
                                task_type: newTaskType,
                                task_title: newTaskTitle,
                                due_date: newTaskDue,
                              },
                              `Scheduled new task: ${newTaskTitle}`
                            );
                            setNewTaskTitle("");
                          }}
                          disabled={coordLoading || !newTaskTitle.trim()}
                          className="w-full py-1.5 bg-navy-900 hover:bg-navy-800 text-white font-bold rounded-lg disabled:opacity-50"
                        >
                          Add Intervention Task
                        </button>
                      </div>

                      <div className="bg-red-50/60 p-4 rounded-xl border border-red-200 space-y-2.5">
                        <h4 className="font-bold text-red-950 flex items-center gap-1.5">
                          <AlertTriangle className="w-4 h-4 text-red-600" />
                          Escalate to Clinical Staff
                        </h4>
                        <textarea
                          rows={2}
                          placeholder="Describe worsening symptoms, missed critical meds, or social barrier requiring MD/NP review..."
                          value={escalationReason}
                          onChange={(e) => setEscalationReason(e.target.value)}
                          className="w-full px-3 py-1.5 border border-red-200 rounded-lg bg-white text-xs"
                        />
                        <button
                          onClick={() => {
                            if (!escalationReason.trim()) return;
                            runCoordinationAction(
                              selectedCase.case_id,
                              { action: "escalate", escalation_reason: escalationReason },
                              `Escalated ${selectedCase.patient_name} to clinical staff.`
                            );
                            setEscalationReason("");
                          }}
                          disabled={coordLoading || !escalationReason.trim()}
                          className="w-full py-1.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg disabled:opacity-50"
                        >
                          Trigger Clinical Escalation
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {detailTab === "edit" && (
                <form onSubmit={(e) => handleSaveDischargeChart(e, false)} className="space-y-4 text-xs">
                  <p className="text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-200">
                    Leave unrecorded clinical fields blank (do not guess). Updating recorded discharge data immediately recalculates the 0&ndash;100 readmission risk score and missingness flags.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Primary Diagnosis</label>
                      <input
                        type="text"
                        value={formState.primary_diagnosis}
                        onChange={(e) => setFormState({ ...formState, primary_diagnosis: e.target.value })}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                        placeholder="e.g. Heart Failure, COPD"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Admission Type</label>
                      <select
                        value={formState.admission_type}
                        onChange={(e) =>
                          setFormState({ ...formState, admission_type: e.target.value as IndexAdmissionType })
                        }
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="unknown">Unrecorded / Unknown</option>
                        <option value="emergency">Emergency</option>
                        <option value="urgent">Urgent</option>
                        <option value="elective">Elective</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Length of Stay (Days)</label>
                      <input
                        type="number"
                        min={0}
                        value={formState.length_of_stay_days}
                        onChange={(e) => setFormState({ ...formState, length_of_stay_days: e.target.value })}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                        placeholder="Leave blank if unrecorded"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Prior Admissions (6m)</label>
                      <input
                        type="number"
                        min={0}
                        value={formState.prior_admissions_6m}
                        onChange={(e) => setFormState({ ...formState, prior_admissions_6m: e.target.value })}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Prior Readmissions (30d)</label>
                      <input
                        type="number"
                        min={0}
                        value={formState.prior_readmissions_30d}
                        onChange={(e) => setFormState({ ...formState, prior_readmissions_30d: e.target.value })}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">ED Visits (6m)</label>
                      <input
                        type="number"
                        min={0}
                        value={formState.ed_visits_6m}
                        onChange={(e) => setFormState({ ...formState, ed_visits_6m: e.target.value })}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Medication Count</label>
                      <input
                        type="number"
                        min={0}
                        value={formState.medication_count}
                        onChange={(e) => setFormState({ ...formState, medication_count: e.target.value })}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Recent Med Changes?</label>
                      <select
                        value={formState.recent_medication_changes}
                        onChange={(e) => setFormState({ ...formState, recent_medication_changes: e.target.value })}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="unknown">Unrecorded</option>
                        <option value="yes">Yes (Changes at Discharge)</option>
                        <option value="no">No Changes</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Discharge Disposition</label>
                      <select
                        value={formState.discharge_disposition}
                        onChange={(e) =>
                          setFormState({
                            ...formState,
                            discharge_disposition: e.target.value as DischargeDisposition,
                          })
                        }
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="unknown">Unrecorded / Unknown</option>
                        <option value="home_with_support">Home with Support</option>
                        <option value="home_alone">Home Alone</option>
                        <option value="home_health">Home Health Agency</option>
                        <option value="skilled_nursing">Skilled Nursing Facility</option>
                        <option value="against_medical_advice">Against Medical Advice (AMA)</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Comorbidities (comma-separated)</label>
                    <input
                      type="text"
                      value={formState.comorbidities_text}
                      onChange={(e) => setFormState({ ...formState, comorbidities_text: e.target.value })}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                      placeholder="e.g. Type 2 Diabetes, Heart Failure, CKD Stage 3"
                    />
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="submit"
                      disabled={savingForm}
                      className="px-5 py-2 bg-teal-600 hover:bg-teal-700 text-white font-bold rounded-xl"
                    >
                      {savingForm ? "Recalculating..." : "Save Chart & Recalculate Risk"}
                    </button>
                  </div>
                </form>
              )}

              {detailTab === "history" && (
                <div className="space-y-2.5 text-xs">
                  {selectedCase.intervention_history.map((log) => (
                    <div key={log.id} className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span className="font-bold text-navy-900">
                          {log.actor} ({log.actor_role}) &bull;{" "}
                          <span className="font-mono text-teal-700">{log.action_type}</span>
                        </span>
                        <span className="font-mono">{new Date(log.timestamp).toLocaleString()}</span>
                      </div>
                      <p className="text-slate-700 mt-1">{log.notes}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Enroll New Discharged Patient Modal */}
      {isEnrollModalOpen && (
        <div className="fixed inset-0 z-50 bg-navy-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-3xl w-full p-6 shadow-2xl border border-slate-200 space-y-4 my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-navy-900">
                  Enroll Discharged Patient for 30-Day Readmission Coordination
                </h3>
                <p className="text-xs text-slate-500">
                  Link an existing HexaClinic screening record or enter new patient details. Unrecorded inpatient fields remain blank cleanly without fabrication.
                </p>
              </div>
              <button onClick={() => setIsEnrollModalOpen(false)} className="text-slate-400 hover:text-navy-900 p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Optional Lookup from Existing Outpatient Screening DB */}
            <div className="bg-teal-50/70 p-3.5 rounded-xl border border-teal-200 space-y-2 text-xs">
              <label className="font-bold text-teal-950 block">
                Optional: Link Existing Patient from HexaClinic Database (Search by ID or Name)
              </label>
              <input
                type="text"
                placeholder="Type e.g. HX0509 or Nikhil..."
                value={patientLookupQuery}
                onChange={(e) => handleSearchExistingPatient(e.target.value)}
                className="w-full px-3 py-1.5 border border-teal-300 rounded-lg bg-white text-navy-900"
              />
              {lookupMatches.length > 0 && (
                <div className="bg-white border border-teal-200 rounded-lg divide-y divide-slate-100 max-h-36 overflow-y-auto">
                  {lookupMatches.map((m) => (
                    <button
                      key={m.patient_id}
                      type="button"
                      onClick={() => prefillFromExistingScreening(m)}
                      className="w-full text-left px-3 py-2 hover:bg-teal-50 flex items-center justify-between"
                    >
                      <span>
                        <strong className="font-mono">{m.patient_id}</strong> &mdash; {m.patient_name} ({m.age} yrs)
                      </span>
                      <span className="text-[11px] text-teal-700 font-semibold">Select &amp; Prefill Demographics</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <form onSubmit={(e) => handleSaveDischargeChart(e, true)} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Patient ID *</label>
                  <input
                    type="text"
                    required
                    value={formState.patient_id}
                    onChange={(e) => setFormState({ ...formState, patient_id: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                    placeholder="e.g. HX0509 or ADM-101"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Patient Name *</label>
                  <input
                    type="text"
                    required
                    value={formState.patient_name}
                    onChange={(e) => setFormState({ ...formState, patient_name: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Discharge Date *</label>
                  <input
                    type="date"
                    required
                    value={formState.discharge_date}
                    onChange={(e) => setFormState({ ...formState, discharge_date: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Age (yrs)</label>
                  <input
                    type="number"
                    value={formState.age}
                    onChange={(e) => setFormState({ ...formState, age: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Primary Diagnosis</label>
                  <input
                    type="text"
                    value={formState.primary_diagnosis}
                    onChange={(e) => setFormState({ ...formState, primary_diagnosis: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                    placeholder="e.g. Heart Failure, DKA"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Admission Type</label>
                  <select
                    value={formState.admission_type}
                    onChange={(e) =>
                      setFormState({ ...formState, admission_type: e.target.value as IndexAdmissionType })
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="unknown">Unrecorded</option>
                    <option value="emergency">Emergency</option>
                    <option value="urgent">Urgent</option>
                    <option value="elective">Elective</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Length of Stay (Days)</label>
                  <input
                    type="number"
                    min={0}
                    value={formState.length_of_stay_days}
                    onChange={(e) => setFormState({ ...formState, length_of_stay_days: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                    placeholder="Blank if missing"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Prior Admissions (6m)</label>
                  <input
                    type="number"
                    min={0}
                    value={formState.prior_admissions_6m}
                    onChange={(e) => setFormState({ ...formState, prior_admissions_6m: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Prior Readmissions (30d)</label>
                  <input
                    type="number"
                    min={0}
                    value={formState.prior_readmissions_30d}
                    onChange={(e) => setFormState({ ...formState, prior_readmissions_30d: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">ED Visits (6m)</label>
                  <input
                    type="number"
                    min={0}
                    value={formState.ed_visits_6m}
                    onChange={(e) => setFormState({ ...formState, ed_visits_6m: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Medication Count</label>
                  <input
                    type="number"
                    min={0}
                    value={formState.medication_count}
                    onChange={(e) => setFormState({ ...formState, medication_count: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Discharge Disposition</label>
                  <select
                    value={formState.discharge_disposition}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        discharge_disposition: e.target.value as DischargeDisposition,
                      })
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="unknown">Unrecorded</option>
                    <option value="home_with_support">Home with Support</option>
                    <option value="home_alone">Home Alone</option>
                    <option value="home_health">Home Health</option>
                    <option value="skilled_nursing">Skilled Nursing Facility</option>
                    <option value="against_medical_advice">Against Medical Advice (AMA)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">High-Risk Medication Classes</label>
                <div className="flex flex-wrap gap-2">
                  {HIGH_RISK_MEDICATION_CLASSES.map((cls) => {
                    const checked = formState.high_risk_medications.includes(cls);
                    return (
                      <label
                        key={cls}
                        className={`px-2.5 py-1 rounded-lg border cursor-pointer text-[11px] font-medium ${
                          checked
                            ? "bg-indigo-50 border-indigo-300 text-indigo-900 font-bold"
                            : "bg-slate-50 border-slate-200 text-slate-600"
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="mr-1.5"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setFormState({
                                ...formState,
                                high_risk_medications: [...formState.high_risk_medications, cls],
                              });
                            } else {
                              setFormState({
                                ...formState,
                                high_risk_medications: formState.high_risk_medications.filter((x) => x !== cls),
                              });
                            }
                          }}
                        />
                        {cls}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Comorbidities (comma-separated)</label>
                  <input
                    type="text"
                    value={formState.comorbidities_text}
                    onChange={(e) => setFormState({ ...formState, comorbidities_text: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                    placeholder="e.g. Type 2 Diabetes, CHF, CKD"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Assign Coordinator</label>
                  <select
                    value={formState.assigned_coordinator}
                    onChange={(e) => setFormState({ ...formState, assigned_coordinator: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                  >
                    {COORDINATORS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsEnrollModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded-xl font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingForm}
                  className="px-5 py-2 bg-teal-600 hover:bg-teal-700 text-white font-bold rounded-xl"
                >
                  {savingForm ? "Scoring & Saving..." : "Calculate Risk & Enroll"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

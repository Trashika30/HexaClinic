const fs = require("fs");
const path = require("path");
const assert = require("assert");
const ts = require("typescript");

// Minimal CJS TS transpiler helper using workspace's installed typescript
const cache = {};
function loadTs(relPath) {
  const fullPath = path.resolve(process.cwd(), relPath);
  if (cache[fullPath]) return cache[fullPath].exports;

  const src = fs.readFileSync(fullPath, "utf-8");
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  cache[fullPath] = mod;
  const customRequire = (reqPath) => {
    if (reqPath.startsWith("./") || reqPath.startsWith("../")) {
      const resolved = path.resolve(path.dirname(fullPath), reqPath);
      if (fs.existsSync(resolved + ".ts")) return loadTs(resolved + ".ts");
      if (fs.existsSync(resolved)) return require(resolved);
    }
    if (reqPath.startsWith("@/lib/")) {
      const target = path.resolve(process.cwd(), "src", "lib", reqPath.slice(6) + ".ts");
      return loadTs(target);
    }
    return require(reqPath);
  };

  const fn = new Function("require", "module", "exports", "__filename", "__dirname", transpiled);
  fn(customRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  return mod.exports;
}

const engine = loadTs("src/lib/readmission-engine.ts");
const db = loadTs("src/lib/db.ts");

const DB_PATH = path.join(process.cwd(), "data", "medisense_database.json");
const snapshot = fs.readFileSync(DB_PATH, "utf-8");

try {
  console.log("=== Running 30-Day Readmission Risk & Care Coordination Unit Tests ===");

  // Test 1: High-risk CHF + Diabetes + Prior Admissions + Polypharmacy
  const highRiskAssessment = engine.evaluateReadmissionRisk({
    patient_id: "TEST-H1",
    patient_name: "Test High Risk",
    discharge_date: "2026-11-28",
    admission_type: "emergency",
    length_of_stay_days: 9,
    discharge_disposition: "home_alone",
    primary_diagnosis: "Acute Decompensated Heart Failure",
    comorbidities: ["Heart Failure", "Type 2 Diabetes", "CKD Stage 3", "Hypertension", "AFib"],
    prior_admissions_6m: 3,
    prior_readmissions_30d: 1,
    ed_visits_6m: 2,
    medication_count: 12,
    recent_medication_changes: true,
    high_risk_medications: ["Loop Diuretics (e.g., Furosemide)", "Insulin / Sulfonylureas"],
    age: 76,
    latest_glucose_mg_dl: 240,
  });
  assert.ok(highRiskAssessment.score >= 80 && highRiskAssessment.score <= 100, `Unexpected high score: ${highRiskAssessment.score}`);
  assert.strictEqual(highRiskAssessment.risk_category, "High");
  assert.strictEqual(highRiskAssessment.completeness_percentage, 100);
  assert.strictEqual(highRiskAssessment.missing_fields.length, 0);
  assert.strictEqual(highRiskAssessment.model_type, "PROTOTYPE_RULE_BASED");
  assert.ok(highRiskAssessment.contributing_factors.length === 9);
  console.log(`[PASS] Test 1: High-risk score = ${highRiskAssessment.score}/100 (${highRiskAssessment.risk_category})`);

  // Test 2: Explicit Missingness Handling (NEVER fabricate patient data)
  const missingAssessment = engine.evaluateReadmissionRisk({
    patient_id: "TEST-M1",
    patient_name: "Test Incomplete",
    discharge_date: "2026-11-30",
    admission_type: "emergency",
    length_of_stay_days: 6,
    discharge_disposition: "unknown",
    primary_diagnosis: "Community-Acquired Pneumonia",
    comorbidities: ["Hypertension"],
    prior_admissions_6m: null,
    prior_readmissions_30d: null,
    ed_visits_6m: null,
    medication_count: null,
    recent_medication_changes: null,
    high_risk_medications: [],
    age: 62,
    latest_glucose_mg_dl: null,
  });
  assert.ok(missingAssessment.missing_fields.length >= 4, "Must list all missing clinical domains");
  assert.ok(missingAssessment.completeness_percentage < 70, `Completeness should reflect missing domains, got ${missingAssessment.completeness_percentage}%`);
  assert.ok(missingAssessment.potential_unobserved_points > 30, "Must compute potential unobserved risk points");
  assert.strictEqual(missingAssessment.confidence_level, "Low (Incomplete Discharge Chart)");
  console.log(`[PASS] Test 2: Incomplete chart handled explicitly (${missingAssessment.completeness_percentage}% complete, +${missingAssessment.potential_unobserved_points} unobserved pts)`);

  // Test 3: Low-risk elective discharge
  const lowRiskAssessment = engine.evaluateReadmissionRisk({
    patient_id: "TEST-L1",
    patient_name: "Test Low Risk",
    discharge_date: "2026-11-29",
    admission_type: "elective",
    length_of_stay_days: 2,
    discharge_disposition: "home_with_support",
    primary_diagnosis: "Laparoscopic Cholecystectomy",
    comorbidities: [],
    prior_admissions_6m: 0,
    prior_readmissions_30d: 0,
    ed_visits_6m: 0,
    medication_count: 3,
    recent_medication_changes: false,
    high_risk_medications: [],
    age: 42,
    latest_glucose_mg_dl: 102,
  });
  assert.ok(lowRiskAssessment.score < 30, `Expected low risk < 30, got ${lowRiskAssessment.score}`);
  assert.strictEqual(lowRiskAssessment.risk_category, "Low");
  console.log(`[PASS] Test 3: Low-risk score = ${lowRiskAssessment.score}/100 (${lowRiskAssessment.risk_category})`);

  // Test 4: Configurable thresholds re-classification
  const reclass = engine.classifyRiskCategory(52, { highRiskMin: 50, mediumRiskMin: 25 });
  assert.strictEqual(reclass, "High");
  console.log("[PASS] Test 4: Configurable thresholds re-classification verified");

  // Test 5: DB persistence, scenario seeding, coordination actions, escalation, and non-disruption of screening records
  const originalPatientCount = JSON.parse(snapshot).patientRecords.length;
  const seeded = db.seedClinicalTestScenariosInDb("trashika");
  assert.strictEqual(seeded.cases.length, 5);
  assert.strictEqual(seeded.cases[0].risk_assessment.risk_category, "High");

  // Complete a task on Scenario 1
  const firstCase = seeded.cases[0];
  const pendingTask = firstCase.tasks.find((t) => t.status === "pending");
  const afterComplete = db.applyCoordinationAction(
    firstCase.case_id,
    { action: "complete_task", task_id: pendingTask.task_id, outcome_notes: "Patient reached by phone." },
    "coordinator",
    "CARE_COORDINATOR"
  );
  assert.strictEqual(afterComplete.success, true);
  assert.strictEqual(
    afterComplete.caseRecord.tasks.find((t) => t.task_id === pendingTask.task_id).status,
    "completed"
  );

  // Escalate Scenario 3 and verify priority sort elevates it to rank 0
  const afterEsc = db.applyCoordinationAction(
    "RDM-TEST-103",
    { action: "escalate", escalation_reason: "Shortness of breath worsening" },
    "nurse",
    "TRIAGE_NURSE"
  );
  assert.strictEqual(afterEsc.success, true);
  assert.strictEqual(afterEsc.cases[0].case_id, "RDM-TEST-103");
  assert.strictEqual(afterEsc.cases[0].follow_up_status, "escalated");

  // Verify existing outpatient screening records remain completely untouched
  const afterTop100 = db.getActiveTop100();
  assert.strictEqual(afterTop100.totalScored, originalPatientCount);
  console.log(`[PASS] Test 5: DB persistence, coordination actions, escalation sort, & existing ${originalPatientCount} screening records intact`);

  // Leave clean 5 test scenarios in DB so UI displays curated clean scenarios immediately
  db.seedClinicalTestScenariosInDb("System");
  console.log("\nALL UNIT & WORKFLOW TESTS PASSED SUCCESSFULLY!");
} catch (err) {
  fs.writeFileSync(DB_PATH, snapshot, "utf-8");
  console.error("UNIT TEST FAILED:", err);
  process.exit(1);
}

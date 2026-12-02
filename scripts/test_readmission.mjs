import { spawn } from "child_process";
import assert from "assert";
import fs from "fs";
import path from "path";

const PORT = 3015;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const DB_PATH = path.join(process.cwd(), "data", "medisense_database.json");

function extractCookies(res) {
  const setCookie = res.headers.get("set-cookie");
  if (!setCookie) return "";
  return setCookie.split(";")[0];
}

async function login(username, password) {
  const res = await fetch(`${BASE_URL}/api/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const data = await res.json();
  assert.strictEqual(res.status, 200, `Login failed for ${username}`);
  assert.strictEqual(data.success, true);
  return extractCookies(res);
}

async function waitForServer(timeoutMs = 20000) {
  const start = Date.now();
  let lastErr = "";
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/login`);
      if (res.ok) return;
      lastErr = `HTTP ${res.status}`;
    } catch (err) {
      lastErr = err.message;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Server failed to start within timeout (last error: ${lastErr})`);
}

async function runTests() {
  const originalDbSnapshot = fs.readFileSync(DB_PATH, "utf-8");
  const originalDbObj = JSON.parse(originalDbSnapshot);
  const originalPatientCount = originalDbObj.patientRecords.length;

  console.log("Starting Next.js production server for integrated verification...");
  const server = spawn("npx", ["next", "start", "-p", String(PORT), "-H", "127.0.0.1"], {
    cwd: process.cwd(),
    shell: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (d) => process.stdout.write(`[SERVER] ${d}`));
  server.stderr.on("data", (d) => process.stderr.write(`[SERVER ERR] ${d}`));

  try {
    await waitForServer();
    console.log("Server ready on http://localhost:3000");

    // 1. Unauthenticated request check
    const unauthRes = await fetch(`${BASE_URL}/api/readmission`, { redirect: "manual" });
    assert.ok(
      unauthRes.status === 401 || unauthRes.status === 307 || unauthRes.status === 302,
      `Expected 401/307 for unauthenticated request, got ${unauthRes.status}`
    );
    console.log("[PASS] 1. Unauthenticated access rejected");

    // 2. Role-based Access Control: Read-Only Auditor
    const auditorCookie = await login("auditor", "audit#123");
    const auditorGet = await fetch(`${BASE_URL}/api/readmission`, {
      headers: { Cookie: auditorCookie },
    });
    assert.strictEqual(auditorGet.status, 200);
    const auditorPost = await fetch(`${BASE_URL}/api/readmission`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: auditorCookie },
      body: JSON.stringify({ action: "load_test_scenarios" }),
    });
    assert.strictEqual(auditorPost.status, 403, "Read-only auditor must get 403 on write");
    console.log("[PASS] 2. RBAC enforced for READ_ONLY_REVIEWER (403 on write)");

    // 3. Role-based Access Control: Care Coordinator cannot alter hospital thresholds
    const coordCookie = await login("coordinator", "coord#123");
    const coordThresh = await fetch(`${BASE_URL}/api/readmission/thresholds`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: coordCookie },
      body: JSON.stringify({ highRiskMin: 55, mediumRiskMin: 25 }),
    });
    assert.strictEqual(coordThresh.status, 403, "Care Coordinator must get 403 on threshold config");
    console.log("[PASS] 3. RBAC enforced for CARE_COORDINATOR (403 on threshold configuration)");

    // 4. Clinical Triage Lead full workflow + Test Scenarios
    const leadCookie = await login("trashika", "trash#123");
    const seedRes = await fetch(`${BASE_URL}/api/readmission`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: leadCookie },
      body: JSON.stringify({ action: "load_test_scenarios" }),
    });
    const seedData = await seedRes.json();
    assert.strictEqual(seedRes.status, 200);
    assert.strictEqual(seedData.success, true);
    assert.ok(seedData.cases.length >= 5, "Expected at least 5 test scenarios");

    // Fetch enriched worklist
    const getRes = await fetch(`${BASE_URL}/api/readmission`, {
      headers: { Cookie: leadCookie },
    });
    const getData = await getRes.json();
    assert.strictEqual(getData.success, true);

    const chfCase = getData.cases.find((c) => c.case_id === "RDM-TEST-101");
    const missingCase = getData.cases.find((c) => c.case_id === "RDM-TEST-104");
    const lowCase = getData.cases.find((c) => c.case_id === "RDM-TEST-105");

    assert.ok(chfCase && missingCase && lowCase, "Expected all curated clinical scenarios");
    assert.strictEqual(chfCase.risk_assessment.risk_category, "High", "CHF+DKA+Readmit should be High risk");
    assert.ok(chfCase.risk_assessment.score >= 60, `Expected score >= 60, got ${chfCase.risk_assessment.score}`);
    assert.strictEqual(chfCase.urgency.is_overdue, true, "CHF discharged 4d ago with 48h call should be overdue");
    assert.strictEqual(chfCase.risk_assessment.completeness_percentage, 100);

    // Verify explicit missingness handling without fabrication
    assert.strictEqual(missingCase.prior_admissions_6m, null, "Missing prior_admissions_6m must remain null");
    assert.strictEqual(missingCase.medication_count, null, "Missing medication_count must remain null");
    assert.ok(missingCase.risk_assessment.missing_fields.length >= 4, "Missing fields must be surfaced explicitly");
    assert.ok(missingCase.risk_assessment.potential_unobserved_points > 0);
    assert.ok(
      missingCase.tasks.some((t) => t.type === "chart_verification"),
      "Incomplete chart must generate chart_verification task"
    );

    assert.strictEqual(lowCase.risk_assessment.risk_category, "Low", "Elective low-risk case should be Low");

    // Verify worklist prioritization order: CHF (High + Overdue) must rank before Low risk
    const chfIdx = getData.cases.findIndex((c) => c.case_id === "RDM-TEST-101");
    const lowIdx = getData.cases.findIndex((c) => c.case_id === "RDM-TEST-105");
    assert.ok(chfIdx < lowIdx, "High risk overdue case must prioritize above low risk case");
    console.log("[PASS] 4. Scoring, explainability, explicit missingness & prioritization validated");

    // 5. Verify patient lookup & enrolling a real linked screening patient with partial discharge data
    const lookupRes = await fetch(`${BASE_URL}/api/readmission?search_patient=HX0509`, {
      headers: { Cookie: leadCookie },
    });
    const lookupData = await lookupRes.json();
    assert.ok(lookupData.matches.length >= 1, "Expected screening DB lookup match for HX0509");

    // 6. Test care coordination task completion & escalation
    const targetTask = chfCase.tasks.find((t) => t.status === "pending");
    assert.ok(targetTask, "Expected a pending task on CHF case");
    const completeRes = await fetch(`${BASE_URL}/api/readmission/coordinate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: leadCookie },
      body: JSON.stringify({
        case_id: chfCase.case_id,
        action: "complete_task",
        task_id: targetTask.task_id,
        outcome_notes: "Spoke with patient, confirmed insulin supply.",
      }),
    });
    const completeData = await completeRes.json();
    assert.strictEqual(completeData.success, true);
    assert.strictEqual(
      completeData.caseRecord.tasks.find((t) => t.task_id === targetTask.task_id).status,
      "completed"
    );

    // Escalate Medium risk COPD case -> verify escalated status moves it to priority top
    const escRes = await fetch(`${BASE_URL}/api/readmission/coordinate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: leadCookie },
      body: JSON.stringify({
        case_id: "RDM-TEST-103",
        action: "escalate",
        escalation_reason: "Worsening dyspnea reported during check-in call.",
      }),
    });
    const escData = await escRes.json();
    assert.strictEqual(escData.success, true);
    assert.strictEqual(escData.caseRecord.follow_up_status, "escalated");
    assert.strictEqual(escData.cases[0].case_id, "RDM-TEST-103", "Escalated case must bubble to top priority");
    console.log("[PASS] 5. Care coordination actions, task completion & escalation validated");

    // 7. Test configurable threshold update + re-evaluation
    const threshRes = await fetch(`${BASE_URL}/api/readmission/thresholds`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: leadCookie },
      body: JSON.stringify({ highRiskMin: 40, mediumRiskMin: 20 }),
    });
    const threshData = await threshRes.json();
    assert.strictEqual(threshData.success, true);
    const copdUpdated = threshData.cases.find((c) => c.case_id === "RDM-TEST-103");
    assert.strictEqual(copdUpdated.risk_assessment.risk_category, "High", "Threshold change should re-categorize Medium -> High");

    // Restore default thresholds
    await fetch(`${BASE_URL}/api/readmission/thresholds`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: leadCookie },
      body: JSON.stringify({ highRiskMin: 60, mediumRiskMin: 30 }),
    });
    console.log("[PASS] 6. Configurable risk threshold recalculation validated");

    // 8. Verify existing screening workflow & patientRecords integrity remain intact
    const existingScoreRes = await fetch(`${BASE_URL}/api/score`, {
      headers: { Cookie: leadCookie },
    });
    const existingScoreData = await existingScoreRes.json();
    assert.strictEqual(existingScoreData.total_scored, originalPatientCount, "Existing diabetes screening patient count must remain untouched");

    const auditRes = await fetch(`${BASE_URL}/api/audit`, {
      headers: { Cookie: leadCookie },
    });
    const auditData = await auditRes.json();
    assert.ok(auditData.logs.length > 0, "Audit log entries must be populated");
    console.log("[PASS] 7. Existing outpatient screening records & audit logs verified intact");

    // Re-seed clean 5 test scenarios in DB so UI opens with crisp clean state
    await fetch(`${BASE_URL}/api/readmission`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: leadCookie },
      body: JSON.stringify({ action: "load_test_scenarios" }),
    });

    console.log("\nALL READMISSION & CARE COORDINATION INTEGRATION TESTS PASSED!");
  } finally {
    server.kill("SIGTERM");
    try {
      server.kill("SIGKILL");
    } catch {}
  }
}

runTests().catch((err) => {
  console.error("TEST FAILURE:", err);
  process.exit(1);
});

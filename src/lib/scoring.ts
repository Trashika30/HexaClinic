import { spawn } from "child_process";
import path from "path";
import fs from "fs";
import { ScoredPatientRecord, DataQualityReport, ClinicalFeatures } from "./types";
import { generateNursePrompt, generatePatientEmail } from "./message-generator";
import { validateEmail } from "./excel-validator";

const PYTHON_PATH = "C:\\Users\\acer\\AppData\\Local\\Python\\pythoncore-3.14-64\\python.exe";
const SCRIPT_PATH = path.join(process.cwd(), "ml", "infer.py");

// Exact fitted Pima training statistics & Logistic Regression parameters from ml/saved_models/
// Used cleanly when Python/scikit-learn is unavailable (e.g., Vercel Node.js serverless runtime)
const PIMA_FEATURES = [
  "Pregnancies",
  "Glucose",
  "BloodPressure",
  "SkinThickness",
  "Insulin",
  "BMI",
  "DiabetesPedigreeFunction",
  "Age",
] as const;

const PIMA_ZERO_MISSING = new Set(["Glucose", "BloodPressure", "SkinThickness", "Insulin", "BMI"]);
const PIMA_MEDIANS = [3.0, 117.0, 72.0, 29.0, 125.0, 32.3, 0.3725, 29.0];
const PIMA_MEANS = [
  3.8450520833333335,
  121.65625,
  72.38671875,
  29.108072916666668,
  140.671875,
  32.45520833333333,
  0.47187630208333325,
  33.240885416666664,
];
const PIMA_SCALES = [
  3.3673836124089958,
  30.418462775166116,
  12.088763750899638,
  8.785495707586254,
  86.32680240314153,
  6.870699333517456,
  0.3311128160286291,
  11.752572645994181,
];
const PIMA_LR_COEF = [
  0.41389532346955227,
  1.134030041694898,
  -0.10679824805885577,
  0.035357655879986606,
  -0.09370641021818897,
  0.6354336678404929,
  0.2867520104854389,
  0.15344865206859323,
];
const PIMA_LR_INTERCEPT = -0.8577043567624192;

/**
 * Invokes the real Python machine learning model to score uploaded patient records.
 * Automatically falls back to the calibrated Pima TypeScript Logistic Regression scorer
 * when running in serverless runtimes without Python/scikit-learn (such as Vercel).
 */
export async function scorePatientRecords(records: any[]): Promise<ScoredPatientRecord[]> {
  if (!records || records.length === 0) return [];

  let scoredRaw: any[];
  const useServerlessFallback = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);

  if (useServerlessFallback) {
    scoredRaw = runTypeScriptPimaFallback(records);
  } else {
    try {
      scoredRaw = await runPythonInference(records);
    } catch (pyErr) {
      console.warn("Python inference unavailable, using calibrated TypeScript Pima fallback:", pyErr);
      scoredRaw = runTypeScriptPimaFallback(records);
    }
  }

  // Map into full ScoredPatientRecord objects
  const scoredRecords: ScoredPatientRecord[] = scoredRaw.map((rec) => {
    const pId = rec.patient_id;
    const pName = rec.patient_name || `Patient ${pId}`;
    const email = rec.patient_email;
    const hospital = rec.hospital_name || "HexaClinic for Diabetes";
    const features: ClinicalFeatures = rec.clinical_features;

    const quality: DataQualityReport = {
      flags: rec.quality.flags || [],
      is_reliable: rec.quality.is_reliable,
      flag_count: rec.quality.flag_count,
      has_implausible_glucose: features.glucose === 0,
      has_implausible_bmi: features.bmi === 0,
      has_implausible_bp: features.blood_pressure === 0,
      missing_measurements: [
        ...(features.glucose === 0 ? ["Glucose"] : []),
        ...(features.blood_pressure === 0 ? ["BloodPressure"] : []),
        ...(features.skin_thickness === 0 ? ["SkinThickness"] : []),
        ...(features.insulin === 0 ? ["Insulin"] : []),
        ...(features.bmi === 0 ? ["BMI"] : []),
      ],
    };

    const nursePrompt = generateNursePrompt(pId, pName, features, quality, hospital);
    const { subject, body } = generatePatientEmail(pId, pName, hospital);
    const isEmailValid = validateEmail(email);
    const pPhone = rec.patient_phone || rec.PatientPhone || "+1-555-0199";

    return {
      patient_id: pId,
      patient_name: pName,
      patient_phone: pPhone,
      patient_email: email,
      hospital_name: hospital,
      model_score: rec.model_score,
      secondary_lr_score: rec.secondary_lr_score,
      priority_tier: rec.priority_tier,
      clinical_features: features,
      key_highlights: rec.key_highlights || [],
      quality,
      rank: rec.rank,
      nurse_review_status: rec.nurse_review_status || "pending",
      nurse_prompt: nursePrompt,
      patient_email_subject: subject,
      patient_email_body: body,
      email_validation_status: !email ? "missing" : isEmailValid ? "valid" : "invalid_format",
      email_send_status: "pending_review",
    };
  });

  return scoredRecords;
}

/**
 * Pure TypeScript calibrated Pima Logistic Regression fallback matching ml/preprocessor.py + ml/infer.py.
 */
function runTypeScriptPimaFallback(records: any[]): any[] {
  const scored = records.map((row, i) => {
    const flags: string[] = [];
    let isReliable = true;

    const rawVals = PIMA_FEATURES.map((col, idx) => {
      const num = Number(row[col]);
      const val = Number.isFinite(num) ? num : 0;
      if (PIMA_ZERO_MISSING.has(col) && val === 0) {
        flags.push(`Zero/missing ${col} (imputed via clinic cohort median)`);
        if (col === "Glucose" || col === "BMI") isReliable = false;
        return PIMA_MEDIANS[idx];
      }
      return val;
    });

    const glucose = Number(row.Glucose) || 0;
    const bmi = Number(row.BMI) || 0;
    const age = Number(row.Age) || 0;
    const pedigree = Number(row.DiabetesPedigreeFunction) || 0;

    if (glucose > 350) flags.push("Extreme Glucose measurement (>350 mg/dL)");
    if (bmi > 65) flags.push("Extreme BMI measurement (>65)");
    if (age < 18 || age > 110) flags.push(`Unusual adult age (${age} yrs)`);

    // Standardize and evaluate fitted logistic regression
    let logit = PIMA_LR_INTERCEPT;
    for (let j = 0; j < PIMA_FEATURES.length; j++) {
      const z = (rawVals[j] - PIMA_MEANS[j]) / PIMA_SCALES[j];
      logit += z * PIMA_LR_COEF[j];
    }
    const prob = 1 / (1 + Math.exp(-logit));
    const score = Number(prob.toFixed(4));

    const highlights: string[] = [];
    if (glucose >= 140) highlights.push(`Elevated Glucose (${Math.round(glucose)} mg/dL)`);
    if (bmi >= 30) highlights.push(`High BMI (${bmi.toFixed(1)})`);
    if (age >= 45) highlights.push(`Age threshold (${Math.round(age)} yrs)`);
    if (pedigree >= 0.7) highlights.push(`Elevated Pedigree (${pedigree.toFixed(2)})`);

    const tier =
      score >= 0.65 ? "High Priority" : score >= 0.4 ? "Moderate Priority" : "Standard Follow-Up";

    const recId = String(row.PatientID || `REC_${i + 1}`);
    return {
      patient_id: recId,
      patient_name: String(row.PatientName || `Patient ${recId}`),
      patient_phone: String(row.PatientPhone || "+1-555-0199"),
      patient_email: String(row.PatientEmail || ""),
      hospital_name: String(row.HospitalName || "HexaClinic for Diabetes"),
      model_score: score,
      secondary_lr_score: score,
      priority_tier: tier,
      clinical_features: {
        pregnancies: Math.round(Number(row.Pregnancies) || 0),
        glucose,
        blood_pressure: Number(row.BloodPressure) || 0,
        skin_thickness: Number(row.SkinThickness) || 0,
        insulin: Number(row.Insulin) || 0,
        bmi,
        pedigree,
        age: Math.round(age),
      },
      key_highlights: highlights,
      quality: {
        flags,
        is_reliable: isReliable,
        flag_count: flags.length,
      },
      nurse_review_status: "pending",
      rank: 0,
    };
  });

  scored.sort((a, b) => {
    if (b.model_score !== a.model_score) return b.model_score - a.model_score;
    if (b.clinical_features.age !== a.clinical_features.age) return b.clinical_features.age - a.clinical_features.age;
    return a.patient_id.localeCompare(b.patient_id);
  });

  scored.forEach((rec, idx) => {
    rec.rank = idx + 1;
  });

  return scored;
}

/**
 * Executes Python child process passing records via stdin JSON
 */
function runPythonInference(records: any[]): Promise<any[]> {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(SCRIPT_PATH)) {
      return reject(new Error("Python infer.py script not found in deployment bundle."));
    }

    const pythonExe = fs.existsSync(PYTHON_PATH) ? PYTHON_PATH : "python3";
    const child = spawn(pythonExe, [SCRIPT_PATH], {
      cwd: process.cwd(),
      env: { ...process.env, PYTHONUNBUFFERED: "1" },
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    child.on("error", (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    child.stdout.on("data", (data) => {
      stdout += data.toString();
    });

    child.stderr.on("data", (data) => {
      stderr += data.toString();
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      if (code !== 0) {
        return reject(new Error(`Inference engine failed with code ${code}: ${stderr}`));
      }
      try {
        const parsed = JSON.parse(stdout);
        resolve(parsed);
      } catch (err) {
        reject(new Error(`Failed to parse ML inference JSON response: ${err}. Raw stdout: ${stdout.slice(0, 300)}`));
      }
    });

    child.stdin.write(JSON.stringify(records));
    child.stdin.end();
  });
}

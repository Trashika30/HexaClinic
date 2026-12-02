import { NextResponse } from "next/server";
import { scorePatientRecords } from "@/lib/scoring";
import { savePatientRecords, getActiveTop100 } from "@/lib/db";

const FIRST_NAMES = [
  "Emma", "Liam", "Olivia", "Noah", "Ava", "Oliver", "Sophia", "Elijah", "Isabella", "James",
  "Mia", "Benjamin", "Charlotte", "Lucas", "Amelia", "Mason", "Harper", "Ethan", "Evelyn", "Alexander",
];
const LAST_NAMES = [
  "Smith", "Johnson", "Williams", "Brown", "Jones", "Garcia", "Miller", "Davis", "Rodriguez", "Martinez",
  "Wilson", "Anderson", "Thomas", "Taylor", "Moore", "Jackson", "Martin", "Lee", "Perez", "Thompson",
];

function randInt(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function randFloat(min: number, max: number, decimals = 1) {
  return parseFloat((Math.random() * (max - min) + min).toFixed(decimals));
}

export async function POST() {
  try {
    const rawRecords = Array.from({ length: 1000 }, (_, idx) => {
      const i = idx + 1;
      const fn = FIRST_NAMES[Math.floor(Math.random() * FIRST_NAMES.length)];
      const ln = LAST_NAMES[Math.floor(Math.random() * LAST_NAMES.length)];
      const age = randInt(21, 82);
      const isHighRisk = Math.random() < 0.35;

      return {
        PatientID: `PAT-${1000 + i}`,
        PatientName: `${fn} ${ln}`,
        PatientPhone: `+1-555-${randInt(100, 999)}-${randInt(1000, 9999)}`,
        PatientEmail: `${fn.toLowerCase()}.${ln.toLowerCase()}${randInt(1, 99)}@example.com`,
        HospitalName: "HexaClinic for Diabetes",
        Pregnancies: age < 25 ? randInt(0, 2) : randInt(0, 11),
        Glucose: isHighRisk ? randInt(135, 230) : Math.random() < 0.1 ? 0 : randInt(75, 134),
        BloodPressure: Math.random() < 0.08 ? 0 : randInt(58, 112),
        SkinThickness: Math.random() < 0.3 ? 0 : randInt(10, 52),
        Insulin: Math.random() < 0.4 ? 0 : randInt(40, 480),
        BMI: isHighRisk ? randFloat(29.5, 48.0) : Math.random() < 0.1 ? 0 : randFloat(18.5, 29.4),
        DiabetesPedigreeFunction: randFloat(0.08, 2.15, 3),
        Age: age,
      };
    });

    const scored = await scorePatientRecords(rawRecords);
    savePatientRecords(scored, "HexaClinic for Diabetes");
    const { top100, totalPending, totalScored } = getActiveTop100();

    return NextResponse.json({
      success: true,
      message: "Database successfully populated with 1,000 scored patient records.",
      total_scored: totalScored,
      total_pending: totalPending,
      top100,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || "Failed to seed database" },
      { status: 500 }
    );
  }
}

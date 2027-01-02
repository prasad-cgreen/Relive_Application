import { production } from "../database/clients.js";
import { enquiriesOf } from "./bureau.js";
import { getWorkflow } from "./workflow.js";

type ScoreBand = {
  key: "POOR" | "FAIR" | "GOOD" | "VERY_GOOD" | "EXCELLENT";
  label: string;
  min: number;
  max: number;
  color: string;
  insight: string;
};

const bureauScoreConfig: Record<string, { min: number; max: number; bands: ScoreBand[] }> = {
  EXPERIAN: {
    min: 300,
    max: 900,
    bands: [
      { key: "POOR", label: "Poor", min: 300, max: 579, color: "#ef4444", insight: "Start with your payment history and review your report for issues that need attention." },
      { key: "FAIR", label: "Fair", min: 580, max: 669, color: "#f97316", insight: "You are building momentum. Timely payments and lower balances can help strengthen your score." },
      { key: "GOOD", label: "Good", min: 670, max: 739, color: "#eab308", insight: "Your score is in a healthy range. Keep balances controlled and payments consistent." },
      { key: "VERY_GOOD", label: "Very Good", min: 740, max: 799, color: "#84cc16", insight: "Your score is very good. Continue your strong payment and credit-use habits." },
      { key: "EXCELLENT", label: "Excellent", min: 800, max: 900, color: "#22c55e", insight: "Your score is excellent. Keep maintaining your healthy credit habits." },
    ],
  },
};

// CRIF uses the same 300-900 range, so it shares Experian's bands.
bureauScoreConfig.CRIF = bureauScoreConfig.EXPERIAN!;

function scoreConfig(bureau: string) {
  return bureauScoreConfig[bureau.toUpperCase()] ?? null;
}

function categoryFor(score: number, bands: ScoreBand[]) {
  return bands.find((band) => score >= band.min && score <= band.max) ?? null;
}

/** e.g. "Excellent (800-900 on a 300-900 scale)"; null for a bureau without bands. */
export function scoreBandLabel(bureau: string, score: number) {
  const config = scoreConfig(bureau);
  const band = config && categoryFor(score, config.bands);
  return config && band ? `${band.label} (${band.min}-${band.max} on a ${config.min}-${config.max} scale)` : null;
}

export async function getCreditOverview(userId: string) {
  const [[latestReport, previousReport], workflow] = await Promise.all([
    production.creditReport.findMany({ where: { userId, status: { not: "NO_RECORD" } }, orderBy: { retrievedAt: "desc" }, take: 2 }),
    getWorkflow(userId),
  ]);

  const noRecord = await production.creditReport.findFirst({ where: { userId, status: "NO_RECORD", retrievedAt: { gt: latestReport?.retrievedAt ?? new Date(0) } } });
  if (noRecord) {
    return {
      status: "NO_RECORD" as const,
      score: null,
      bureau: null,
      scoreRange: null,
      category: null,
      insight: "Experian and CRIF High Mark have no credit history for you yet. This is normal if you've never had a loan or credit card.",
      retrievedAt: noRecord.retrievedAt,
      expiresAt: noRecord.expiresAt,
      scoreChange: null,
      report: null,
      nextStage: workflow.stage,
    };
  }

  if (!latestReport) {
    return {
      status: "MISSING" as const,
      score: null,
      bureau: null,
      scoreRange: null,
      category: null,
      insight: "Complete the secure setup to retrieve your credit score.",
      retrievedAt: null,
      expiresAt: null,
      scoreChange: null,
      report: null,
      nextStage: workflow.stage,
    };
  }

  const config = scoreConfig(latestReport.bureau);
  const expired = latestReport.expiresAt <= new Date();
  const category = config ? categoryFor(latestReport.score, config.bands) : null;

  return {
    status: expired ? ("EXPIRED" as const) : latestReport.status,
    score: latestReport.score,
    bureau: latestReport.bureau,
    scoreRange: config && { min: config.min, max: config.max, bands: config.bands.map(({ insight: _insight, ...band }) => band) },
    category: category && { key: category.key, label: category.label, color: category.color },
    insight: category?.insight ?? "Your credit score is available. Review your report for more detail.",
    retrievedAt: latestReport.retrievedAt,
    expiresAt: latestReport.expiresAt,
    // Change since the previous report; null when this is the first one (never a made-up number).
    scoreChange: previousReport ? latestReport.score - previousReport.score : null,
    report: { ...(latestReport.reportJson as object), enquiries: enquiriesOf(latestReport) },
    nextStage: workflow.stage,
  };
}

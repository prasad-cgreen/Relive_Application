// Personalised "Relive assessment" for the dashboard: OpenAI reads the customer's own answers
// (selected_concern, customer_text) next to their credit report and writes the summary + next steps.
// The prompt lives in backend/prompts/dashboard-summary.md and is read on every request, so edits apply directly.
// Summaries are cached per report, answers, prompt text and model, so each combination is one model call.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import OpenAI from "openai";
import { accountTypeHi, lenderNameHi } from "@relive/shared";
import { z } from "zod";
import { env } from "../config/env.js";
import { production } from "../database/clients.js";
import { decrypt } from "../lib/crypto.js";
import type { NormalizedReport } from "./bureau.js";
import { scoreBandLabel } from "./credit-score.js";
import { concernsOf } from "./profile.js";

// Relative to the backend folder (the API's working directory), like .env.
export const PROMPT_FILE = resolve(process.cwd(), "prompts/dashboard-summary.md");

// The reply shape the dashboard renders. Fixed here, not in the prompt file, so a prompt edit can't break the UI.
const InsightSchema = z.object({
  title: z.string(),
  insights: z.array(z.string()),
  recommendations: z.array(z.string()),
});
export type DashboardInsightContent = z.infer<typeof InsightSchema>;
const INSIGHT_JSON_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    insights: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 1 }, // one paragraph: the model ignores "one" in the prompt alone
    recommendations: { type: "array", items: { type: "string" } },
  },
  required: ["title", "insights", "recommendations"],
  additionalProperties: false,
};

const rupees = (value: number) => `₹${Math.round(value).toLocaleString("en-IN")}`;

export type InsightLanguage = "en" | "hi";

/**
 * Added after the prompt file for the Hindi dashboard, so the prompt file itself stays one English text.
 * Lender names and account types in report_facts are already in Hindi (shared/src/lender-name.ts), the same as the dashboard shows them.
 */
export const HINDI_INSTRUCTIONS = `Language: the customer reads Hindi and may not read English. Write the title, the paragraph and every recommendation in simple, everyday Hindi in Devanagari script, the way people in villages and small towns speak: short sentences and common words (लोन, किस्त, बकाया, क्रेडिट कार्ड, स्कोर, बैंक), no difficult or formal Hindi. This replaces the instruction to write in English; every other rule still applies.
- Write lender names and account types exactly as they appear in report_facts.
- Keep rupee amounts and other numbers as digits, exactly as given (for example ₹17,499).
- Address the customer as "आप".
- Call the "Get help" option "मदद लें", which is its name on the Hindi dashboard.
- The customer may have written in English or Hindi: answer in Hindi either way.`;

// The score bands' Hindi names on the dashboard (frontend/locales/hi/report.ts, band): a Hindi summary must use the same words.
const BAND_HI: Record<string, string> = { "Very Good": "काफ़ी अच्छा", Excellent: "बहुत अच्छा", Good: "अच्छा", Fair: "ठीक-ठाक", Poor: "कमज़ोर" };
/** "Very Good (740-799 on a 300-900 scale)" -> "काफ़ी अच्छा (740-799 on a 300-900 scale)". */
const bandHi = (label: string | null) => label?.replace(/^(Very Good|Excellent|Good|Fair|Poor)/, (name) => BAND_HI[name]!) ?? null;

/** True when every part has at least as many Hindi words as English ones: the model answered in Hindi (lender names may be English). */
const isHindiInsight = (content: DashboardInsightContent) =>
  [content.title, ...content.insights, ...content.recommendations].every((text) => {
    const hindi = text.match(/[ऀ-ॿ]+/g)?.length ?? 0;
    return hindi > 0 && hindi >= (text.match(/[A-Za-z]+/g)?.length ?? 0);
  });

/** What the model sees of the report: figures only. No names, PAN, mobile or account numbers. */
export function buildReportFacts(report: NormalizedReport, bureau: string, retrievedAt: Date, language: InsightLanguage = "en") {
  const s = report.summary;
  const accounts = report.accounts.map((account) => {
    const late = account.history.filter((month) => month.daysPastDue > 0);
    return {
      type: language === "hi" ? accountTypeHi(account.type) : account.type,
      lender: language === "hi" ? lenderNameHi(account.lender) : account.lender,
      status: account.status,
      outstanding_balance: rupees(account.balance),
      overdue_amount: rupees(account.pastDue),
      ...(account.creditLimit ? { credit_limit: rupees(account.creditLimit) } : {}),
      ...(account.sanctionedAmount ? { sanctioned_amount: rupees(account.sanctionedAmount) } : {}),
      ...(account.openDate ? { opened: account.openDate } : {}),
      latest_days_past_due: account.history[0]?.daysPastDue ?? 0, // history is newest first
      months_reported_late: late.length,
      worst_days_past_due: late.reduce((worst, month) => Math.max(worst, month.daysPastDue), 0),
    };
  });
  return {
    bureau: bureau === "CRIF" ? "CRIF High Mark" : "Experian",
    report_date: retrievedAt.toISOString().slice(0, 10),
    score: report.score,
    score_band: language === "hi" ? bandHi(scoreBandLabel(bureau, report.score)) : scoreBandLabel(bureau, report.score),
    total_overdue: rupees(report.accounts.reduce((sum, account) => sum + account.pastDue, 0)),
    open_accounts: s.openAccounts,
    closed_accounts: s.closedAccounts,
    total_outstanding_on_open_accounts: rupees(s.totalBalance),
    on_time_payments_percent: s.onTimePayments,
    credit_card_utilisation_percent: s.creditUtilization,
    average_open_account_age_months: s.creditAgeMonths,
    credit_enquiries_last_6_months: s.enquiriesLast6Months,
    months_with_late_payments: { up_to_30_days: s.lateMonths.upTo30, "31_to_60_days": s.lateMonths.upTo60, over_60_days: s.lateMonths.over60 },
    accounts,
  };
}

/** The prompt file without its <!-- comments -->. Read fresh each time, so edits apply to the next summary. */
export async function loadPromptTemplate() {
  // Windows editors save CRLF; normalise so the prompt is the same wherever it was edited.
  return (await readFile(PROMPT_FILE, "utf8")).replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?-->/g, "").trim();
}

type PromptInputs = { selected_concern: string[]; customer_text: string; facts: ReturnType<typeof buildReportFacts> };

/** Fills {{report_facts}}, {{selected_concern}} and {{customer_text}} with this customer's actual values. */
export function renderPrompt(template: string, input: PromptInputs) {
  const values: Record<string, string> = {
    report_facts: JSON.stringify(input.facts, null, 2),
    selected_concern: input.selected_concern.length ? input.selected_concern.map((c) => `- ${c}`).join("\n") : "(none selected)",
    // Keep the customer's text inside its tags whatever they typed.
    customer_text: input.customer_text.replace(/<\/?\s*customer_text\s*>/gi, "").trim() || "(left blank)",
  };
  // One pass, so text the customer typed is never itself treated as a placeholder.
  const prompt = template.replace(/\{\{\s*(report_facts|selected_concern|customer_text)\s*\}\}/g, (_, key: string) => values[key]!);
  // A placeholder missing from the file is still passed, at the end.
  const missing = Object.keys(values).filter((key) => !new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`).test(template));
  return [prompt, ...missing.map((key) => `<${key}>\n${values[key]}\n</${key}>`)].join("\n\n");
}

let client: OpenAI | null = null;
export const openai = () => (client ??= new OpenAI({ apiKey: env.OPENAI_API_KEY, timeout: 90_000, maxRetries: 1 }));

export const insightsEnabled = () => Boolean(env.OPENAI_API_KEY);

async function generate(prompt: string) {
  const response = await openai().responses.create({
    model: env.OPENAI_MODEL,
    input: [{ role: "user", content: prompt }],
    text: { format: { type: "json_schema", name: "dashboard_summary", strict: true, schema: INSIGHT_JSON_SCHEMA } },
  });
  if (response.status !== "completed") {
    throw new Error(`Summary not generated (status: ${response.status}, reason: ${response.incomplete_details?.reason ?? "none"})`);
  }
  const parsed = InsightSchema.safeParse(JSON.parse(response.output_text || "null"));
  if (!parsed.success) throw new Error("Summary came back in the wrong shape");
  const clean = (text: string) => text.replace(/\s+/g, " ").trim();
  const content: DashboardInsightContent = {
    title: clean(parsed.data.title),
    insights: parsed.data.insights.map(clean).filter(Boolean).slice(0, 1), // the card shows one paragraph (see the prompt file)
    recommendations: parsed.data.recommendations.map(clean).filter(Boolean).slice(0, 3),
  };
  if (!content.title || !content.insights.length) throw new Error("Summary came back empty");
  return { content, usage: { input: response.usage?.input_tokens ?? 0, output: response.usage?.output_tokens ?? 0 } };
}

const inFlight = new Map<string, Promise<DashboardInsightContent>>();

type GeneratedMeta = { model: string; language: InsightLanguage; concerns: number; hasText: boolean; input: number; output: number };

/**
 * The personalised summary for the user's latest report, or null when AI summaries are off or there is no report.
 * Throws when generation fails; the dashboard then keeps the rule-based summary.
 */
export async function getDashboardInsight(userId: string, language: InsightLanguage, onGenerated?: (meta: GeneratedMeta) => Promise<void>) {
  if (!insightsEnabled()) return null;
  const [report, customer, template] = await Promise.all([
    production.creditReport.findFirst({ where: { userId, status: { not: "NO_RECORD" } }, orderBy: { retrievedAt: "desc" } }),
    production.user.findUnique({ where: { id: userId }, select: { concerns: true, concernTextEncrypted: true } }),
    loadPromptTemplate(),
  ]);
  if (!report) return null;

  const selected_concern = concernsOf(customer) ?? [];
  let customer_text = "";
  try {
    customer_text = customer?.concernTextEncrypted ? decrypt(customer.concernTextEncrypted) : "";
  } catch {
    customer_text = ""; // unreadable (key rotated): summarise from the selected options and report
  }

  const model = env.OPENAI_MODEL;
  // English keeps its original key, so summaries already written stay cached; Hindi is cached separately.
  const keyParts = [template, model, selected_concern, customer_text, ...(language === "hi" ? ["hi"] : [])];
  const inputHash = createHash("sha256").update(JSON.stringify(keyParts)).digest("hex");
  // Kept with the report, the latest for each language.
  const [cached, cachedHash] = language === "hi" ? [report.insightHi, report.insightHiHash] : [report.insightEn, report.insightEnHash];
  if (cached && cachedHash === inputHash) return cached as DashboardInsightContent;

  const key = `${report.id}:${inputHash}`;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const job = (async () => {
    const facts = buildReportFacts(report.reportJson as NormalizedReport, report.bureau, report.retrievedAt, language);
    const prompt = renderPrompt(template, { selected_concern, customer_text, facts });
    const { content, usage } = await generate(language === "hi" ? `${prompt}

${HINDI_INSTRUCTIONS}` : prompt);
    // Not cached: the dashboard keeps the rule-based Hindi summary, and the next visit asks again.
    if (language === "hi" && !isHindiInsight(content)) throw new Error("Summary came back in English, not Hindi");
    await production.creditReport.update({
      where: { id: report.id }, data: language === "hi" ? { insightHi: content, insightHiHash: inputHash } : { insightEn: content, insightEnHash: inputHash }, select: { id: true },
    });
    await onGenerated?.({ model, language, concerns: selected_concern.length, hasText: Boolean(customer_text), ...usage });
    return content;
  })();
  inFlight.set(key, job);
  try {
    return await job;
  } finally {
    inFlight.delete(key);
  }
}

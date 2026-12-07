import { z } from "zod";
import { env } from "../../config/env.js";

export const DEFAULT_CONTEXT_TOKENS = 16_384;
const RESPONSE_RESERVE_TOKENS = 4_096;
// Measured at about 3.5 tokens/second on CPU. A 90-row statement takes about 30 minutes.
export const CATEGORIZE_TIMEOUT_MS = 45 * 60 * 1000;

const UNCATEGORIZED_NAME = "Uncategorized";
const FORCED_EXCLUSIONS = new Set(["payment", "transfer", "income"]);

export class CategorizeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CategorizeError";
  }
}

export type CategoryChoice = {
  id: string;
  name: string;
};

export type CategorizeTransaction = {
  index: number;
  transactionDate: string;
  description: string;
  amount: string;
  currency: string;
  direction: "debit" | "credit";
};

export type CategoryDecision = {
  index: number;
  category: string;
  subcategory: string | null;
  includeInSpending: boolean;
  exclusionReason: string | null;
  categorizationNote: string | null;
};

export type AppliedCategory = {
  categoryId: string;
  subcategory: string | null;
  includeInSpending: boolean;
  exclusionReason: string | null;
  categorizationNote: string | null;
  isTransfer: boolean;
  categorySource: "model";
};

export type CategorizeRequest = {
  transactions: CategorizeTransaction[];
  categories: string[];
  onProgress?: (fraction: number) => void;
};

export type Categorizer = {
  categorize(request: CategorizeRequest): Promise<CategoryDecision[]>;
};

const SYSTEM_PROMPT = [
  "You categorize credit-card and bank statement lines.",
  "Reply with JSON only. No markdown.",
  "Use only category names from the list in the user message.",
  "Return one object per input row, with the same index.",
  "The JSON shape is {\"transactions\":[{\"index\":0,\"category\":\"Groceries\",\"subcategory\":\"Costco\",\"includeInSpending\":true,\"exclusionReason\":null,\"categorizationNote\":null}]}.",
  "Count purchases, included cash advances, fees, and interest.",
  "Refunds stay in their category with includeInSpending true so a later total can subtract them.",
  "Payments onto the card use category Payment, includeInSpending false, and exclusionReason \"Payment onto the card\".",
  "A cash advance or transfer to the user's own bank account uses category Transfer and includeInSpending false. Keep the fee and the interest that followed in Fees and interest.",
  "Income uses category Income and includeInSpending false.",
  "A pharmacy amount that is clearly a small fixed liquor-style charge can be Alcohol when the note says so. Larger pharmacy purchases stay in Personal care.",
  "Costco household trips are Groceries unless the note says otherwise.",
  "Gas and grocery lines can match a statement's own bonus categories when those lines are present. Record a cap or a miscoded station in categorizationNote.",
  "subcategory is a short merchant or merchant group, or null.",
  "categorizationNote is a short close-call reason, or null.",
].join(" ");

const decisionSchema = z.object({
  index: z.number().int().nonnegative(),
  category: z.string(),
  subcategory: z.string().nullable().optional(),
  includeInSpending: z.boolean().optional(),
  exclusionReason: z.string().nullable().optional(),
  categorizationNote: z.string().nullable().optional(),
});

export function estimateTokens(text: string) {
  return Math.ceil(text.length / 4);
}

export function categorizationPrompt(transactions: CategorizeTransaction[], categories: string[]) {
  const lines = transactions.map((transaction) => ({
    index: transaction.index,
    date: transaction.transactionDate,
    description: transaction.description,
    amount: transaction.amount,
    currency: transaction.currency,
    direction: transaction.direction,
  }));
  const user = `Categories:\n${categories.map((name) => `- ${name}`).join("\n")}\n\nTransactions:\n${JSON.stringify(lines)}`;
  return { system: SYSTEM_PROMPT, user };
}

export function assertFitsContext(prompt: string, contextTokens = DEFAULT_CONTEXT_TOKENS) {
  const limit = contextTokens - RESPONSE_RESERVE_TOKENS;
  if (estimateTokens(prompt) > limit) {
    throw new CategorizeError(
      "This statement is too large for one llama3.1 request. The import was not split.",
    );
  }
}

export function parseCategorizerJson(text: string): CategoryDecision[] {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new CategorizeError("llama3.1 did not return categories.");
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && "transactions" in parsed
      ? (parsed as { transactions?: unknown }).transactions
      : null;
  if (!Array.isArray(list)) {
    throw new CategorizeError("llama3.1 did not return categories.");
  }
  const decisions: CategoryDecision[] = [];
  for (const item of list) {
    const decision = decisionSchema.safeParse(item);
    if (!decision.success) {
      throw new CategorizeError("llama3.1 did not return categories.");
    }
    decisions.push({
      index: decision.data.index,
      category: decision.data.category,
      subcategory: cleanText(decision.data.subcategory, 120),
      includeInSpending: decision.data.includeInSpending ?? true,
      exclusionReason: cleanText(decision.data.exclusionReason, 240),
      categorizationNote: cleanText(decision.data.categorizationNote, 500),
    });
  }
  return decisions;
}

export function applyDecisions(
  count: number,
  decisions: CategoryDecision[],
  categories: CategoryChoice[],
): AppliedCategory[] {
  const byIndex = new Map<number, CategoryDecision>();
  for (const decision of decisions) {
    if (byIndex.has(decision.index)) {
      throw new CategorizeError("llama3.1 did not return a category for every row.");
    }
    byIndex.set(decision.index, decision);
  }
  if (byIndex.size !== count) {
    throw new CategorizeError("llama3.1 did not return a category for every row.");
  }

  const uncategorized = categories.find((category) => category.name.toLowerCase() === UNCATEGORIZED_NAME.toLowerCase());
  if (!uncategorized) {
    throw new CategorizeError("The category list is not available.");
  }

  const applied: AppliedCategory[] = [];
  for (let index = 0; index < count; index += 1) {
    const decision = byIndex.get(index);
    if (!decision) {
      throw new CategorizeError("llama3.1 did not return a category for every row.");
    }
    const match = categories.find((category) => category.name.toLowerCase() === decision.category.trim().toLowerCase());
    const category = match ?? uncategorized;
    const unknown = match ? null : `Model returned "${decision.category.trim().slice(0, 80) || "a blank name"}".`;
    const note = [decision.categorizationNote, unknown].filter(Boolean).join(" ").slice(0, 500) || null;
    const forcedOut = FORCED_EXCLUSIONS.has(category.name.toLowerCase());
    applied.push({
      categoryId: category.id,
      subcategory: decision.subcategory,
      includeInSpending: forcedOut ? false : decision.includeInSpending,
      exclusionReason: decision.exclusionReason,
      categorizationNote: note,
      isTransfer: category.name.toLowerCase() === "transfer",
      categorySource: "model",
    });
  }
  return applied;
}

export function createOllamaCategorizer(
  options: { fetchImpl?: typeof fetch; baseUrl?: string; model?: string; contextTokens?: number } = {},
): Categorizer {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = (options.baseUrl ?? env.OLLAMA_BASE_URL).replace(/\/$/, "");
  const model = options.model ?? env.OLLAMA_MODEL;
  const contextTokens = options.contextTokens ?? DEFAULT_CONTEXT_TOKENS;

  return {
    async categorize(request) {
      const prompt = categorizationPrompt(request.transactions, request.categories);
      assertFitsContext(`${prompt.system}\n${prompt.user}`, contextTokens);
      const expectedChars = Math.max(1_500, request.transactions.length * 160);
      try {
        const response = await fetchImpl(`${baseUrl}/api/chat`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            model,
            stream: true,
            format: "json",
            options: { temperature: 0, num_ctx: contextTokens },
            messages: [
              { role: "system", content: prompt.system },
              { role: "user", content: prompt.user },
            ],
          }),
          signal: AbortSignal.timeout(CATEGORIZE_TIMEOUT_MS),
        });
        if (!response.ok) {
          throw new CategorizeError("llama3.1 did not return categories.");
        }
        const text = await readModelText(response, (fraction) => request.onProgress?.(fraction), expectedChars);
        return parseCategorizerJson(text);
      } catch (error) {
        if (error instanceof CategorizeError) {
          throw error;
        }
        throw new CategorizeError("Ollama did not respond. Start Ollama with llama3.1 and retry.");
      }
    },
  };
}

async function readModelText(
  response: Response,
  onProgress?: (fraction: number) => void,
  expectedChars = 1_500,
) {
  if (!response.body) {
    return response.text();
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  for (;;) {
    const step = await reader.read();
    if (step.done) {
      break;
    }
    buffer += decoder.decode(step.value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      try {
        const event = JSON.parse(trimmed) as { message?: { content?: string } };
        content += event.message?.content ?? "";
      } catch {
        throw new CategorizeError("llama3.1 did not return categories.");
      }
      onProgress?.(Math.min(1, content.length / expectedChars));
    }
  }
  if (!content.trim()) {
    throw new CategorizeError("llama3.1 did not return categories.");
  }
  return content;
}

function cleanText(value: string | null | undefined, max: number) {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed.slice(0, max);
}

import { z } from "zod";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export const columnMappingSchema = z.object({
  transactionDate: z.string().trim().min(1).max(80).default("date"),
  postedDate: z.string().trim().min(1).max(80).default("posted_date"),
  description: z.string().trim().min(1).max(80).default("description"),
  amount: z.string().trim().min(1).max(80).default("amount"),
  currency: z.string().trim().min(1).max(80).default("currency"),
  direction: z.string().trim().min(1).max(80).default("direction"),
});

export type ColumnMapping = z.infer<typeof columnMappingSchema>;

export type RowError = {
  row: number | null;
  field: string;
  message: string;
};

export type ParsedTransaction = {
  transactionDate: string;
  postedDate: string | null;
  description: string;
  amount: string;
  currency: string;
  direction: "debit" | "credit";
};

export type ParseCsvResult = {
  format: "csv";
  transactions: ParsedTransaction[];
  warnings: string[];
  errors: RowError[];
};

export type ParsePdfResult = {
  format: "pdf";
  periodStart: string | null;
  periodEnd: string | null;
  periodLabel: string | null;
  transactions: ParsedTransaction[];
  warnings: string[];
  errors: RowError[];
};

const parsedTransactionSchema = z.object({
  transactionDate: z.string(),
  postedDate: z.string().nullable(),
  description: z.string(),
  amount: z.string(),
  currency: z.string(),
  direction: z.enum(["debit", "credit"]),
});

const rowErrorSchema = z.object({
  row: z.number().int().nullable(),
  field: z.string(),
  message: z.string(),
});

export const parseCsvResultSchema = z.object({
  format: z.literal("csv"),
  transactions: z.array(parsedTransactionSchema),
  warnings: z.array(z.string()),
  errors: z.array(rowErrorSchema),
});

export const parsePdfResultSchema = z.object({
  format: z.literal("pdf"),
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  periodLabel: z.string().nullable(),
  transactions: z.array(parsedTransactionSchema),
  warnings: z.array(z.string()),
  errors: z.array(rowErrorSchema),
});

export function calendarDate(iso: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) {
    throw new Error("Invalid date.");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error("Invalid date.");
  }
  return date;
}

export function formatCalendarDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function normalizeMoney(value: string): string {
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,4})?$/.test(trimmed)) {
    throw new Error("Amount must be a positive number.");
  }
  const [whole, fraction = ""] = trimmed.split(".");
  if (/^0+$/.test(whole) && /^0*$/.test(fraction)) {
    throw new Error("Amount must be greater than zero.");
  }
  return `${whole}.${fraction.padEnd(4, "0")}`;
}

export function formatMoney(value: { toFixed(digits: number): string }): string {
  const text = value.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  if (!text.includes(".")) {
    return `${text}.00`;
  }
  const [whole, fraction] = text.split(".");
  if (!fraction) {
    return `${whole}.00`;
  }
  return fraction.length < 2 ? `${whole}.${fraction.padEnd(2, "0")}` : `${whole}.${fraction}`;
}

export function readRowErrors(value: unknown): RowError[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") {
      return [];
    }
    const record = item as Record<string, unknown>;
    if (
      (record.row !== null && typeof record.row !== "number") ||
      typeof record.field !== "string" ||
      typeof record.message !== "string"
    ) {
      return [];
    }
    return [{ row: record.row, field: record.field, message: record.message }];
  });
}

export function uploadLimitMessage(maxBytes: number): string {
  const megabytes = maxBytes / (1024 * 1024);
  const label = Number.isInteger(megabytes) ? `${megabytes} MB` : `${maxBytes} bytes`;
  return `PDF files must be ${label} or smaller.`;
}

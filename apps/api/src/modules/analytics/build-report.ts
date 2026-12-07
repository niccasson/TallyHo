const MISCELLANEOUS = "Miscellaneous";
const MISCELLANEOUS_COLOR = "#c4a484";
const UNCATEGORIZED = "Uncategorized";
const UNCATEGORIZED_COLOR = "#8a8175";

export type ReportStatement = {
  id: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  accountName: string;
  originalFilename: string;
};

export type AggregateRow = {
  statementId: string;
  categoryId: string | null;
  categoryName: string | null;
  color: string | null;
  subcategory: string;
  direction: "debit" | "credit";
  total: string;
};

export type NoteRow = {
  statementId: string;
  categoryId: string | null;
  direction: "debit" | "credit";
  amount: string;
  categorizationNote: string;
};

export type ReportCategory = {
  id: string;
  name: string;
  color: string | null;
  total: string;
  share: string | null;
  byStatement: Record<string, string | null>;
  subcategories: Array<{ name: string; amount: string; share: string | null }>;
  notes: string[];
};

export type SpendingReport = {
  accountName: string | null;
  statementCount: number;
  periodStart: string | null;
  periodEnd: string | null;
  includedSummary: string;
  summary: {
    netSpending: string;
    averagePerStatement: string;
    largestStatement: { periodLabel: string; amount: string } | null;
    largestCategory: { name: string; amount: string } | null;
  };
  periods: Array<{
    id: string;
    periodLabel: string;
    periodStart: string;
    periodEnd: string;
    netSpending: string;
    largest: boolean;
  }>;
  periodNote: string;
  categories: ReportCategory[];
  chart: Array<{ name: string; amount: string; color: string | null; miscellaneous: boolean }>;
  miscellaneous: Array<{ name: string; amount: string; share: string | null }>;
  closeCalls: string[];
};

const INCLUDED_SUMMARY =
  "Purchases, included cash advances, fees, and interest are counted, and refunds are subtracted. Payments onto the card and transfers to your own account are left out.";

export function buildReport(input: {
  statements: ReportStatement[];
  rows: AggregateRow[];
  notes: NoteRow[];
}): SpendingReport {
  const statementNets = new Map<string, bigint>();
  const statementCredits = new Map<string, bigint>();
  for (const statement of input.statements) {
    statementNets.set(statement.id, 0n);
    statementCredits.set(statement.id, 0n);
  }

  const categories = new Map<
    string,
    {
      id: string;
      name: string;
      color: string | null;
      total: bigint;
      byStatement: Map<string, bigint>;
      subcategories: Map<string, bigint>;
      notes: string[];
    }
  >();

  for (const row of input.rows) {
    if (!statementNets.has(row.statementId)) {
      continue;
    }
    const signed = signedUnits(row.direction, row.total);
    statementNets.set(row.statementId, (statementNets.get(row.statementId) ?? 0n) + signed);
    if (row.direction === "credit") {
      statementCredits.set(row.statementId, (statementCredits.get(row.statementId) ?? 0n) + parseUnits(row.total));
    }
    const key = row.categoryId ?? UNCATEGORIZED;
    const category = categories.get(key) ?? {
      id: key,
      name: row.categoryName ?? UNCATEGORIZED,
      color: row.color ?? (key === UNCATEGORIZED ? UNCATEGORIZED_COLOR : null),
      total: 0n,
      byStatement: new Map<string, bigint>(),
      subcategories: new Map<string, bigint>(),
      notes: [],
    };
    category.total += signed;
    category.byStatement.set(row.statementId, (category.byStatement.get(row.statementId) ?? 0n) + signed);
    const subcategory = row.subcategory.trim() || "Other";
    category.subcategories.set(subcategory, (category.subcategories.get(subcategory) ?? 0n) + signed);
    categories.set(key, category);
  }

  for (const note of input.notes) {
    const text = note.categorizationNote.trim();
    if (!text) {
      continue;
    }
    const key = note.categoryId ?? UNCATEGORIZED;
    const category = categories.get(key);
    if (category && !category.notes.includes(text)) {
      category.notes.push(text);
    }
  }

  const net = [...statementNets.values()].reduce((sum, value) => sum + value, 0n);
  const ordered = [...categories.values()]
    .filter((category) => category.total !== 0n)
    .sort((left, right) => compareUnits(right.total, left.total) || left.name.localeCompare(right.name));

  const folded = new Set(
    ordered
      .filter((category) => net !== 0n && abs(category.total) * 20n < abs(net))
      .map((category) => category.id),
  );

  const reportCategories: ReportCategory[] = ordered.map((category) => ({
    id: category.id,
    name: category.name,
    color: category.color,
    total: formatUnits(category.total),
    share: shareOf(category.total, net),
    byStatement: Object.fromEntries(
      input.statements.map((statement) => {
        const amount = category.byStatement.get(statement.id) ?? 0n;
        return [statement.id, amount === 0n ? null : formatUnits(amount)];
      }),
    ),
    subcategories: [...category.subcategories.entries()]
      .filter(([, amount]) => amount !== 0n)
      .sort((left, right) => compareUnits(right[1], left[1]) || left[0].localeCompare(right[0]))
      .map(([name, amount]) => ({
        name,
        amount: formatUnits(amount),
        share: shareOf(amount, category.total),
      })),
    notes: category.notes,
  }));

  const chartSource = ordered.filter((category) => !folded.has(category.id));
  const miscTotal = ordered
    .filter((category) => folded.has(category.id))
    .reduce((sum, category) => sum + category.total, 0n);
  const chart = chartSource.map((category) => ({
    name: category.name,
    amount: formatUnits(category.total),
    color: category.color,
    miscellaneous: false,
    units: category.total,
  }));
  if (miscTotal !== 0n) {
    chart.push({
      name: MISCELLANEOUS,
      amount: formatUnits(miscTotal),
      color: MISCELLANEOUS_COLOR,
      miscellaneous: true,
      units: miscTotal,
    });
  }
  chart.sort((left, right) => compareUnits(right.units, left.units) || left.name.localeCompare(right.name));

  const periods = input.statements.map((statement) => ({
    id: statement.id,
    periodLabel: statement.periodLabel,
    periodStart: statement.periodStart,
    periodEnd: statement.periodEnd,
    units: statementNets.get(statement.id) ?? 0n,
  }));
  let largestPeriod = periods[0];
  let lightestPeriod = periods[0];
  for (const period of periods) {
    if (!largestPeriod || compareUnits(period.units, largestPeriod.units) >= 0) {
      largestPeriod = period;
    }
    if (!lightestPeriod || compareUnits(period.units, lightestPeriod.units) <= 0) {
      lightestPeriod = period;
    }
  }

  const largestCategory = ordered[0];
  const accountNames = [...new Set(input.statements.map((statement) => statement.accountName))];

  return {
    accountName: accountNames.length === 0 ? null : accountNames.join(", "),
    statementCount: input.statements.length,
    periodStart: input.statements[0]?.periodStart ?? null,
    periodEnd: input.statements.at(-1)?.periodEnd ?? null,
    includedSummary: INCLUDED_SUMMARY,
    summary: {
      netSpending: formatUnits(net),
      averagePerStatement: formatUnits(divideRounded(net, input.statements.length)),
      largestStatement: largestPeriod
        ? { periodLabel: largestPeriod.periodLabel, amount: formatUnits(largestPeriod.units) }
        : null,
      largestCategory: largestCategory
        ? { name: largestCategory.name, amount: formatUnits(largestCategory.total) }
        : null,
    },
    periods: periods.map((period) => ({
      id: period.id,
      periodLabel: period.periodLabel,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
      netSpending: formatUnits(period.units),
      largest: period.id === largestPeriod?.id,
    })),
    periodNote: periodNote(periods, statementCredits, input.notes),
    categories: reportCategories,
    chart: chart.map(({ name, amount, color, miscellaneous }) => ({ name, amount, color, miscellaneous })),
    miscellaneous: ordered
      .filter((category) => folded.has(category.id))
      .map((category) => ({
        name: category.name,
        amount: formatUnits(category.total),
        share: shareOf(category.total, net),
      })),
    closeCalls: ordered.flatMap((category) => category.notes),
  };
}

function periodNote(
  periods: Array<{ id: string; periodLabel: string; units: bigint }>,
  credits: Map<string, bigint>,
  notes: NoteRow[],
) {
  const largest = periods.reduce<(typeof periods)[number] | undefined>((best, period) => {
    if (!best || compareUnits(period.units, best.units) >= 0) {
      return period;
    }
    return best;
  }, undefined);
  const lightest = periods.reduce<(typeof periods)[number] | undefined>((best, period) => {
    if (!best || compareUnits(period.units, best.units) <= 0) {
      return period;
    }
    return best;
  }, undefined);
  if (!largest || !lightest) {
    return "";
  }

  const sentences = [`${largest.periodLabel} was the largest period at ${formatUnits(largest.units)}.`];
  let refund: { label: string; amount: bigint; previous: string; note: string | null } | null = null;
  for (let index = 1; index < periods.length; index += 1) {
    const period = periods[index];
    const previous = periods[index - 1];
    if (!period || !previous || compareUnits(period.units, previous.units) >= 0) {
      continue;
    }
    const amount = credits.get(period.id) ?? 0n;
    if (amount === 0n) {
      continue;
    }
    if (!refund || compareUnits(amount, refund.amount) > 0) {
      const note = notes.find(
        (item) => item.statementId === period.id && item.direction === "credit" && item.categorizationNote.trim(),
      );
      refund = {
        label: period.periodLabel,
        amount,
        previous: previous.periodLabel,
        note: note?.categorizationNote.trim() ?? null,
      };
    }
  }
  if (refund) {
    const stored = refund.note ? ` ${refund.note}` : "";
    sentences.push(
      `A ${formatUnits(refund.amount)} refund on ${refund.label} pulled that period below ${refund.previous}.${stored}`,
    );
  }
  if (lightest.id !== largest.id) {
    sentences.push(`${lightest.periodLabel} was the lightest period at ${formatUnits(lightest.units)}.`);
  }
  return sentences.join(" ");
}

function signedUnits(direction: "debit" | "credit", total: string) {
  const units = parseUnits(total);
  return direction === "credit" ? -units : units;
}

function parseUnits(value: string) {
  const negative = value.trim().startsWith("-");
  const [whole, fraction = ""] = value.trim().replace("-", "").split(".");
  const units = BigInt(whole || "0") * 10000n + BigInt(fraction.padEnd(4, "0").slice(0, 4) || "0");
  return negative ? -units : units;
}

export function formatUnits(units: bigint) {
  const negative = units < 0n;
  const absolute = negative ? -units : units;
  const whole = absolute / 10000n;
  const fraction = (absolute % 10000n).toString().padStart(4, "0").replace(/0+$/, "");
  const shown = fraction.length < 2 ? fraction.padEnd(2, "0") : fraction;
  return `${negative ? "-" : ""}${whole.toString()}.${shown}`;
}

function shareOf(part: bigint, whole: bigint) {
  if (whole === 0n) {
    return null;
  }
  const negative = (part < 0n) !== (whole < 0n);
  const numerator = abs(part);
  const denominator = abs(whole);
  const rounded = (numerator * 10000n + denominator / 2n) / denominator;
  const digits = rounded.toString().padStart(4, "0");
  const head = digits.slice(0, -4);
  const tail = digits.slice(-4);
  return `${negative ? "-" : ""}${head.length > 0 ? head : "0"}.${tail}`;
}

function divideRounded(amount: bigint, count: number) {
  if (count <= 0) {
    return 0n;
  }
  const countUnits = BigInt(count);
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;
  const rounded = (absolute + countUnits / 2n) / countUnits;
  const cents = (rounded + 50n) / 100n;
  const snapped = cents * 100n;
  return negative ? -snapped : snapped;
}

function compareUnits(left: bigint, right: bigint) {
  if (left === right) {
    return 0;
  }
  return left > right ? 1 : -1;
}

function abs(value: bigint) {
  return value < 0n ? -value : value;
}

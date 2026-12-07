"""BMO CashBack Mastercard statement text.

The statement period is printed near the top. Transactions follow the
DESCRIPTION / AMOUNT ($) heading. PyMuPDF splits each column onto its own
line, and a description can continue onto the next line. A trailing CR marks
a credit. Tests use synthetic text, not personal statements.
"""

from __future__ import annotations

import re
from datetime import date, timedelta

import fitz
from pydantic import BaseModel, Field

from app.csv_parser import Direction, ParsedTransaction, RowError

MAX_BYTES = 5_000_000
MAX_TRANSACTIONS = 5_000

MONTHS = {
    "jan": 1,
    "feb": 2,
    "mar": 3,
    "apr": 4,
    "may": 5,
    "jun": 6,
    "jul": 7,
    "aug": 8,
    "sep": 9,
    "oct": 10,
    "nov": 11,
    "dec": 12,
}
MONTH = r"(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.?"
ONE_DATE = re.compile(rf"^{MONTH}\s+\d{{1,2}}$", re.IGNORECASE)
TWO_DATES = re.compile(rf"^({MONTH}\s+\d{{1,2}})\s+({MONTH}\s+\d{{1,2}})$", re.IGNORECASE)
MONEY = re.compile(r"^\$?(\d{1,3}(?:,\d{3})*\.\d{2})(?:\s+CR)?$", re.IGNORECASE)
PERIOD = re.compile(
    rf"Statement period\s+({MONTH}\s+\d{{1,2}},\s+\d{{4}})\s*-\s*({MONTH}\s+\d{{1,2}},\s+\d{{4}})",
    re.IGNORECASE | re.DOTALL,
)
HEADING_DATE = re.compile(rf"^({MONTH})\s+(\d{{1,2}}),\s+(\d{{4}})$", re.IGNORECASE)
MONTH_DAY = re.compile(rf"^({MONTH})\s+(\d{{1,2}})$", re.IGNORECASE)


class ParsePdfResponse(BaseModel):
    format: str = "pdf"
    periodStart: str | None = None
    periodEnd: str | None = None
    periodLabel: str | None = None
    transactions: list[ParsedTransaction] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    errors: list[RowError] = Field(default_factory=list)


def parse_pdf_bytes(payload: bytes, currency: str) -> ParsePdfResponse:
    if not payload.startswith(b"%PDF"):
        return _failed("file", "Upload a PDF file.")
    if len(payload) > MAX_BYTES:
        return _failed("file", "PDF files must be 5 MB or smaller.")
    try:
        document = fitz.open(stream=payload, filetype="pdf")
    except Exception:
        return _failed("file", "This PDF could not be read.")
    try:
        text = "\n".join(page.get_text("text") for page in document)
    finally:
        document.close()
    if text.strip() == "":
        return _failed("file", "This PDF has no selectable text.")
    return parse_bmo_text(text, currency)


def parse_bmo_text(text: str, currency: str) -> ParsePdfResponse:
    default_currency = currency.strip().upper()
    if not re.fullmatch(r"[A-Z]{3}", default_currency):
        return _failed("currency", "Use a 3-letter currency code.")

    period = _period(text)
    if period is None:
        return _failed("period", "The statement period could not be read from this PDF.")
    start, end = period

    lines = [_collapse(line) for line in text.splitlines()]
    transactions: list[ParsedTransaction] = []
    errors: list[RowError] = []
    in_table = False
    index = 0
    while index < len(lines):
        if lines[index] == "":
            index += 1
            continue
        line = lines[index]
        if line == "AMOUNT ($)":
            in_table = True
            index += 1
            continue
        if line.startswith("Subtotal for") or line.startswith("Total for card"):
            in_table = False
            index += 1
            continue
        if not in_table or _noise(line):
            index += 1
            continue

        dates, index = _read_dates(lines, index)
        if dates is None:
            index += 1
            continue
        description, amount, direction, index, row_error = _read_row(lines, index)
        if row_error:
            errors.append(RowError(row=len(transactions) + 1, field="row", message=row_error))
            continue
        if amount is None or not description:
            errors.append(
                RowError(
                    row=len(transactions) + 1,
                    field="row",
                    message="A transaction row could not be read.",
                )
            )
            continue
        transacted = _place(dates[0], start, end)
        posted = _place(dates[1], start, end)
        if posted is None or transacted is None:
            errors.append(
                RowError(
                    row=len(transactions) + 1,
                    field="date",
                    message="A transaction date could not be read.",
                )
            )
            continue
        transactions.append(
            ParsedTransaction(
                transactionDate=transacted.isoformat(),
                postedDate=posted.isoformat(),
                description=description[:500],
                amount=amount,
                currency=default_currency,
                direction=direction or "debit",
            )
        )
        if len(transactions) > MAX_TRANSACTIONS:
            return _failed("file", "This statement has too many transactions.")

    if errors:
        return ParsePdfResponse(
            periodStart=start.isoformat(),
            periodEnd=end.isoformat(),
            periodLabel=_label(end),
            errors=errors,
        )
    if not transactions:
        return _failed("file", "The statement has no transactions.")
    return ParsePdfResponse(
        periodStart=start.isoformat(),
        periodEnd=end.isoformat(),
        periodLabel=_label(end),
        transactions=transactions,
    )


def _read_row(
    lines: list[str], index: int
) -> tuple[str, str | None, Direction | None, int, str | None]:
    parts: list[str] = []
    while index < len(lines):
        index = _skip_blank(lines, index)
        if index >= len(lines):
            break
        line = lines[index]
        if _noise(line):
            index += 1
            continue
        if ONE_DATE.match(line) or TWO_DATES.match(line):
            return "", None, None, index, "A transaction row could not be read."
        amount = MONEY.match(line)
        if amount:
            direction: Direction = "credit" if line.upper().endswith("CR") else "debit"
            return (
                _collapse(" ".join(parts)),
                amount.group(1).replace(",", ""),
                direction,
                index + 1,
                None,
            )
        parts.append(line)
        index += 1
    return "", None, None, index, "A transaction row could not be read."


def _read_dates(lines: list[str], index: int) -> tuple[tuple[str, str] | None, int]:
    index = _skip_blank(lines, index)
    if index >= len(lines):
        return None, index
    line = lines[index]
    pair = TWO_DATES.match(line)
    if pair:
        return (pair.group(1), pair.group(2)), index + 1
    if ONE_DATE.match(line):
        nxt = _skip_blank(lines, index + 1)
        if nxt < len(lines) and ONE_DATE.match(lines[nxt]):
            return (line, lines[nxt]), nxt + 1
    return None, index


def _skip_blank(lines: list[str], index: int) -> int:
    while index < len(lines) and (lines[index] == "" or _noise(lines[index])):
        index += 1
    return index


def _noise(line: str) -> bool:
    if line in {"TRANS", "POSTING", "DATE", "DESCRIPTION", "AMOUNT ($)"}:
        return True
    if line.startswith(("Transactions since", "Card number", "(continued", "BMO ")):
        return True
    return re.fullmatch(r"Page \d+ of \d+", line) is not None


def _period(text: str) -> tuple[date, date] | None:
    match = PERIOD.search(text)
    if not match:
        return None
    start = _heading_date(match.group(1))
    end = _heading_date(match.group(2))
    if start is None or end is None or end < start:
        return None
    return start, end


def _heading_date(value: str) -> date | None:
    match = HEADING_DATE.match(_collapse(value))
    if not match:
        return None
    month = MONTHS.get(match.group(1).rstrip(".").lower())
    if month is None:
        return None
    try:
        return date(int(match.group(3)), month, int(match.group(2)))
    except ValueError:
        return None


def _place(token: str, start: date, end: date) -> date | None:
    match = MONTH_DAY.match(token.strip())
    if not match:
        return None
    month = MONTHS.get(match.group(1).rstrip(".").lower())
    if month is None:
        return None
    day = int(match.group(2))
    window_start = start - timedelta(days=40)
    window_end = end + timedelta(days=5)
    for year in (end.year, end.year - 1, start.year):
        try:
            candidate = date(year, month, day)
        except ValueError:
            continue
        if window_start <= candidate <= window_end:
            return candidate
    return None


def _label(end: date) -> str:
    name = next(month for month, number in MONTHS.items() if number == end.month)
    return f"{name.title()} {end.day}, {end.year}"


def _collapse(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip()


def _failed(field: str, message: str) -> ParsePdfResponse:
    return ParsePdfResponse(errors=[RowError(row=None, field=field, message=message)])

"""One CSV statement format.

The first row is a header. Dates are YYYY-MM-DD. Amounts are positive decimals.
Direction is `debit` or `credit`. `posted_date` and `currency` may be omitted.
Column names are configurable and matched without regard to case.
"""

from __future__ import annotations

import csv
import io
import re
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Literal

from pydantic import BaseModel, Field

MAX_CHARS = 5_000_000
MAX_ROWS = 5_000
MAX_DESCRIPTION = 500

Direction = Literal["debit", "credit"]


class ColumnMapping(BaseModel):
    transactionDate: str = "date"
    postedDate: str = "posted_date"
    description: str = "description"
    amount: str = "amount"
    currency: str = "currency"
    direction: str = "direction"


class RowError(BaseModel):
    row: int | None
    field: str
    message: str


class ParsedTransaction(BaseModel):
    transactionDate: str
    postedDate: str | None
    description: str
    amount: str
    currency: str
    direction: Direction


class ParseCsvResponse(BaseModel):
    format: Literal["csv"] = "csv"
    transactions: list[ParsedTransaction] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    errors: list[RowError] = Field(default_factory=list)


def parse_csv_text(csv_text: str, currency: str, mapping: ColumnMapping) -> ParseCsvResponse:
    if csv_text.startswith("\ufeff"):
        csv_text = csv_text[1:]

    if len(csv_text) > MAX_CHARS:
        return _failed(None, "file", "CSV files must be 5 MB or smaller.")

    default_currency = currency.strip().upper()
    if not re.fullmatch(r"[A-Z]{3}", default_currency):
        return _failed(None, "currency", "Use a 3-letter currency code.")

    if csv_text.strip() == "":
        return _failed(None, "file", "The file is empty.")

    try:
        rows = list(csv.reader(io.StringIO(csv_text, newline="")))
    except csv.Error:
        return _failed(None, "file", "The file is not a valid CSV.")

    if not rows:
        return _failed(None, "file", "The file is empty.")

    header_errors, indexes = _headers(rows[0], mapping)
    if header_errors:
        return ParseCsvResponse(errors=header_errors)

    transactions: list[ParsedTransaction] = []
    errors: list[RowError] = []
    data_rows = 0

    for record_number, row in enumerate(rows[1:], start=2):
        if not any(cell.strip() for cell in row):
            continue
        data_rows += 1
        if data_rows > MAX_ROWS:
            errors.append(
                RowError(
                    row=None,
                    field="file",
                    message=f"A statement can contain at most {MAX_ROWS} transactions.",
                )
            )
            break
        parsed, row_errors = _transaction(record_number, row, indexes, mapping, default_currency)
        errors.extend(row_errors)
        if parsed is not None and not row_errors:
            transactions.append(parsed)

    if data_rows == 0 and not errors:
        errors.append(RowError(row=None, field="file", message="The file has no transactions."))

    return ParseCsvResponse(transactions=transactions, errors=errors)


def _failed(row: int | None, field: str, message: str) -> ParseCsvResponse:
    return ParseCsvResponse(errors=[RowError(row=row, field=field, message=message)])


def _headers(
    header_row: list[str], mapping: ColumnMapping
) -> tuple[list[RowError], dict[str, int]]:
    indexes: dict[str, int] = {}
    errors: list[RowError] = []
    for index, header in enumerate(header_row):
        key = header.strip().casefold()
        if not key:
            continue
        if key in indexes:
            errors.append(
                RowError(row=1, field=header.strip(), message="This column name is repeated.")
            )
            continue
        indexes[key] = index

    seen: dict[str, str] = {}
    required = {
        "transactionDate": mapping.transactionDate,
        "description": mapping.description,
        "amount": mapping.amount,
        "direction": mapping.direction,
    }
    optional = {
        "postedDate": mapping.postedDate,
        "currency": mapping.currency,
    }
    defaults = ColumnMapping()

    for field, header in {**required, **optional}.items():
        key = header.strip().casefold()
        if not key:
            errors.append(RowError(row=1, field=field, message="Choose a column name."))
            continue
        previous = seen.get(key)
        if previous is not None:
            errors.append(
                RowError(
                    row=1,
                    field=field,
                    message=f"The {header} column is already used for {previous}.",
                )
            )
            continue
        seen[key] = field
        if key not in indexes and (field in required or header != getattr(defaults, field)):
            errors.append(
                RowError(row=1, field=field, message=f"Missing the {header} column.")
            )

    return errors, indexes


def _transaction(
    record_number: int,
    row: list[str],
    indexes: dict[str, int],
    mapping: ColumnMapping,
    default_currency: str,
) -> tuple[ParsedTransaction | None, list[RowError]]:
    errors: list[RowError] = []

    raw_date = _cell(row, indexes, mapping.transactionDate)
    parsed_date = _date(raw_date)
    if parsed_date is None:
        errors.append(
            RowError(
                row=record_number,
                field="date",
                message="Use a YYYY-MM-DD date.",
            )
        )

    raw_posted = _cell(row, indexes, mapping.postedDate)
    posted: str | None = None
    if raw_posted:
        posted = _date(raw_posted)
        if posted is None:
            errors.append(
                RowError(
                    row=record_number,
                    field="posted_date",
                    message="Use a YYYY-MM-DD date.",
                )
            )

    description = _cell(row, indexes, mapping.description)
    if not description:
        errors.append(
            RowError(row=record_number, field="description", message="Description is required.")
        )
    elif len(description) > MAX_DESCRIPTION:
        errors.append(
            RowError(
                row=record_number,
                field="description",
                message=f"Description must be {MAX_DESCRIPTION} characters or fewer.",
            )
        )

    amount, amount_error = _amount(_cell(row, indexes, mapping.amount))
    if amount_error:
        errors.append(RowError(row=record_number, field="amount", message=amount_error))

    raw_currency = _cell(row, indexes, mapping.currency)
    row_currency = default_currency
    if raw_currency:
        row_currency = raw_currency.upper()
        if not re.fullmatch(r"[A-Z]{3}", row_currency):
            errors.append(
                RowError(
                    row=record_number,
                    field="currency",
                    message="Use a 3-letter currency code.",
                )
            )

    direction = _cell(row, indexes, mapping.direction).casefold()
    if direction not in {"debit", "credit"}:
        errors.append(
            RowError(
                row=record_number,
                field="direction",
                message="Direction must be debit or credit.",
            )
        )

    if errors or parsed_date is None or amount is None or direction not in {"debit", "credit"}:
        return None, errors

    return (
        ParsedTransaction(
            transactionDate=parsed_date,
            postedDate=posted,
            description=description,
            amount=amount,
            currency=row_currency,
            direction=direction,  # type: ignore[arg-type]
        ),
        [],
    )


def _cell(row: list[str], indexes: dict[str, int], header: str) -> str:
    index = indexes.get(header.strip().casefold())
    if index is None or index >= len(row):
        return ""
    return row[index].strip()


def _date(value: str) -> str | None:
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return None
    year, month, day = (int(part) for part in value.split("-"))
    try:
        date(year, month, day)
    except ValueError:
        return None
    return value


def _amount(value: str) -> tuple[str | None, str | None]:
    cleaned = value.replace("$", "").replace(",", "").strip()
    if cleaned == "":
        return None, "Amount is required."
    if cleaned.startswith("-") or cleaned.startswith("("):
        return None, "Use a positive amount and set the direction."
    try:
        amount = Decimal(cleaned)
    except InvalidOperation:
        return None, "Amount must be a positive number."
    if amount.as_tuple().exponent < -4:
        return None, "Amount can have at most 4 decimal places."
    if amount <= 0:
        return None, "Amount must be greater than zero."
    return _format_money(amount.quantize(Decimal("0.0001"))), None


def _format_money(amount: Decimal) -> str:
    text = format(amount, "f").rstrip("0").rstrip(".")
    if "." not in text:
        return f"{text}.00"
    whole, fraction = text.split(".", 1)
    if len(fraction) < 2:
        return f"{whole}.{fraction.ljust(2, '0')}"
    return f"{whole}.{fraction}"

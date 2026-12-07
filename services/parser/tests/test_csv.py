import httpx
import pytest

from app.csv_parser import ColumnMapping, parse_csv_text
from app.main import app

SAMPLE = """date,posted_date,description,amount,currency,direction
2026-05-20,2026-05-21,GROCERY STORE,42.18,CAD,debit
2026-05-22,,COFFEE SHOP,"3.50",,Debit
2026-06-01,2026-06-01,"REFUND, GROCERY",$5.00,cad,credit
"""


def test_parses_the_documented_csv() -> None:
    result = parse_csv_text(SAMPLE, "CAD", ColumnMapping())

    assert result.errors == []
    assert [row.model_dump() for row in result.transactions] == [
        {
            "transactionDate": "2026-05-20",
            "postedDate": "2026-05-21",
            "description": "GROCERY STORE",
            "amount": "42.18",
            "currency": "CAD",
            "direction": "debit",
        },
        {
            "transactionDate": "2026-05-22",
            "postedDate": None,
            "description": "COFFEE SHOP",
            "amount": "3.50",
            "currency": "CAD",
            "direction": "debit",
        },
        {
            "transactionDate": "2026-06-01",
            "postedDate": "2026-06-01",
            "description": "REFUND, GROCERY",
            "amount": "5.00",
            "currency": "CAD",
            "direction": "credit",
        },
    ]


def test_uses_a_custom_column_mapping() -> None:
    csv_text = "Trans Date,Details,Value,Type\n2026-01-15,RENT,1200.00,debit\n"
    result = parse_csv_text(
        csv_text,
        "CAD",
        ColumnMapping(
            transactionDate="Trans Date",
            description="Details",
            amount="Value",
            direction="Type",
        ),
    )

    assert result.errors == []
    assert result.transactions[0].description == "RENT"
    assert result.transactions[0].amount == "1200.00"


def test_reports_every_bad_row() -> None:
    csv_text = """date,description,amount,direction
2026-05-20,GROCERY STORE,0,debit
not-a-date,,3.50,sideways
2026-02-31,COFFEE,-4,debit
2026-05-22,VALID ROW,1.5,credit
"""
    result = parse_csv_text(csv_text, "CAD", ColumnMapping())

    assert [(error.row, error.field) for error in result.errors] == [
        (2, "amount"),
        (3, "date"),
        (3, "description"),
        (3, "direction"),
        (4, "date"),
        (4, "amount"),
    ]
    assert len(result.transactions) == 1
    assert result.transactions[0].description == "VALID ROW"
    assert result.transactions[0].amount == "1.50"


def test_rejects_a_missing_required_column() -> None:
    result = parse_csv_text(
        "date,description,amount\n2026-05-20,STORE,1.00\n",
        "CAD",
        ColumnMapping(),
    )

    assert result.transactions == []
    assert result.errors[0].field == "direction"
    assert "direction" in result.errors[0].message


def test_rejects_an_empty_file() -> None:
    result = parse_csv_text(" \n", "CAD", ColumnMapping())

    assert result.transactions == []
    assert result.errors[0].message == "The file is empty."


def test_strips_a_byte_order_mark() -> None:
    result = parse_csv_text(
        "\ufeffdate,description,amount,direction\n2026-05-20,STORE,1.00,debit\n",
        "CAD",
        ColumnMapping(),
    )

    assert result.errors == []
    assert result.transactions[0].description == "STORE"


@pytest.mark.anyio
async def test_parse_endpoint() -> None:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://parser") as client:
        response = await client.post(
            "/parse/csv",
            json={
                "csv": "date,description,amount,direction\n2026-05-20,STORE,1.00,debit\n",
                "currency": "CAD",
            },
        )

    assert response.status_code == 200
    body = response.json()
    assert body["format"] == "csv"
    assert body["errors"] == []
    assert body["transactions"][0]["description"] == "STORE"

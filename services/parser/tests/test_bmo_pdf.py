import fitz
from fastapi.testclient import TestClient

from app.bmo_pdf import parse_bmo_text, parse_pdf_bytes
from app.main import app

STATEMENT = """
Statement period
May. 18, 2026 - Jun. 17, 2026
AMOUNT ($)
Card number: XXXX XXXX XXXX 0000
May. 15 May. 18
MARKET EXAMPLE WINNIPEG MB
12.50
May. 18 May. 19
TRSF FROM/DE ACCT/CPT 0000
100.00 CR
Jun. 2
Jun. 3
USD 10.00@1.20 SAMPLE STORE
New York NY
14.00
(continued on next page)
Page 2 of 2
Transactions since your last statement (continued)
AMOUNT ($)
Jun. 15 Jun. 15
CASH ADVANCE FEE
2.50
Jun. 17 Jun. 17
INTEREST ADVANCES
1.25
Subtotal for CARDHOLDER 130.25
"""


def test_reads_the_period_and_rows_from_bmo_text() -> None:
    result = parse_bmo_text(STATEMENT, "CAD")
    assert result.errors == []
    assert result.periodStart == "2026-05-18"
    assert result.periodEnd == "2026-06-17"
    assert result.periodLabel == "Jun 17, 2026"
    rows = [
        (row.transactionDate, row.postedDate, row.direction, row.amount)
        for row in result.transactions
    ]
    assert rows == [
        ("2026-05-15", "2026-05-18", "debit", "12.50"),
        ("2026-05-18", "2026-05-19", "credit", "100.00"),
        ("2026-06-02", "2026-06-03", "debit", "14.00"),
        ("2026-06-15", "2026-06-15", "debit", "2.50"),
        ("2026-06-17", "2026-06-17", "debit", "1.25"),
    ]
    assert "New York NY" in result.transactions[2].description
    assert "SAMPLE STORE" in result.transactions[2].description


def test_places_a_december_purchase_in_the_previous_year() -> None:
    text = """
    Statement period
    Dec. 18, 2026 - Jan. 17, 2027
    AMOUNT ($)
    Dec. 20 Dec. 21
    GROCERY EXAMPLE
    8.00
    """
    result = parse_bmo_text(text, "CAD")
    assert result.errors == []
    assert result.transactions[0].transactionDate == "2026-12-20"
    assert result.periodLabel == "Jan 17, 2027"


def test_reports_a_row_that_has_no_amount() -> None:
    text = """
    Statement period May. 18, 2026 - Jun. 17, 2026
    AMOUNT ($)
    May. 20 May. 21
    BROKEN ROW
    May. 22 May. 23
    MARKET EXAMPLE
    4.00
    """
    result = parse_bmo_text(text, "CAD")
    assert result.errors
    assert result.transactions == []


def test_pdf_bytes_round_trip() -> None:
    document = fitz.open()
    page = document.new_page()
    y = 72
    for line in STATEMENT.strip().splitlines():
        page.insert_text((72, y), line.strip(), fontsize=10)
        y += 14
    payload = document.tobytes()
    document.close()
    result = parse_pdf_bytes(payload, "cad")
    assert result.periodStart == "2026-05-18"
    assert len(result.transactions) == 5
    assert result.transactions[0].currency == "CAD"


def test_parse_pdf_endpoint_does_not_echo_the_statement() -> None:
    document = fitz.open()
    page = document.new_page()
    page.insert_text((72, 72), "not a statement")
    payload = document.tobytes()
    document.close()
    response = TestClient(app).post(
        "/parse/pdf",
        files={"file": ("statement.pdf", payload, "application/pdf")},
        data={"currency": "CAD"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["errors"]
    assert "not a statement" not in response.text

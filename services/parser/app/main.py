import logging

from fastapi import FastAPI, File, Form, UploadFile
from pydantic import BaseModel, Field

from app.bmo_pdf import ParsePdfResponse, parse_pdf_bytes
from app.csv_parser import ColumnMapping, ParseCsvResponse, parse_csv_text
from app.logging_config import configure_logging

configure_logging()

logger = logging.getLogger(__name__)

app = FastAPI(title="TallyHo parser", version="0.1.0")


class ParseCsvRequest(BaseModel):
    csv: str = Field(max_length=5_000_000)
    currency: str = "CAD"
    mapping: ColumnMapping = Field(default_factory=ColumnMapping)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "parser"}


@app.post("/parse/csv", response_model=ParseCsvResponse)
def parse_csv(body: ParseCsvRequest) -> ParseCsvResponse:
    result = parse_csv_text(body.csv, body.currency, body.mapping)
    logger.info(
        "parsed csv transactions=%s errors=%s",
        len(result.transactions),
        len(result.errors),
    )
    return result


@app.post("/parse/pdf", response_model=ParsePdfResponse)
async def parse_pdf(file: UploadFile = File(...), currency: str = Form("CAD")) -> ParsePdfResponse:
    payload = await file.read()
    result = parse_pdf_bytes(payload, currency)
    logger.info(
        "parsed pdf transactions=%s errors=%s",
        len(result.transactions),
        len(result.errors),
    )
    return result

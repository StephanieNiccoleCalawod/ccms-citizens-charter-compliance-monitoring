"""Verify PDFs created by report-format-previews.cjs with REPORT_PDF_DIR set.

Usage: python verify-report-pdfs.py <REPORT_PDF_DIR>  (requires pdfplumber)
"""
import logging
from pathlib import Path
import re
import sys

import pdfplumber


def verify(path, role, report_format):
    with pdfplumber.open(path) as document:
        seen = []
        pages = document.pages
        itemized = report_format != "summary"
        has_records = itemized or role == "office_staff"
        if has_records:
            assert len(pages) > 1, path
        for number, page in enumerate(pages, 1):
            text = page.extract_text()
            assert (page.width > page.height) == itemized, path
            assert f"Page {number} of {len(pages)}" in text, (path, number)
            assert "QUEZON CITY CAMPUS" in text and "Don Fabian" in text, (path, number)
            assert ("Prepared by" in text) == (number == len(pages)), (path, number)
            assert len(page.images) >= 3, (path, number, "letterhead artwork")
            words = page.extract_words()
            references = [word for word in words if word["text"].startswith("REF-")]
            if references:
                heading = "reference" if itemized else "Tracking"
                header = next(word for word in words if word["text"] == heading)
                campus = next(word for word in words if word["text"] == "CAMPUS")
                footer = next(word for word in words if word["text"] == "Fabian,")
                assert campus["bottom"] < header["top"] < references[0]["top"], (path, number)
                assert references[-1]["bottom"] < footer["top"], (path, number)
                if itemized:
                    service = next(word for word in words if word["text"] == "Service" and abs(word["top"] - header["top"]) < 2)
                    assert all(word["x1"] < service["x0"] for word in references), (path, number)
                seen.extend(int(re.match(r"REF-(\d+)", word["text"]).group(1)) for word in references)
        assert sorted(seen) == (list(range(1, 97)) if has_records else []), path
        print(f"PASS {path.name}: {len(pages)} pages, {len(seen)} transaction rows")


if __name__ == "__main__":
    logging.getLogger("pdfminer").setLevel(logging.ERROR)
    for role in ("super_admin", "office_head", "office_staff"):
        for report_format in ("summary", "detailed", "combined"):
            verify(Path(sys.argv[1]) / f"{role}-{report_format}.pdf", role, report_format)

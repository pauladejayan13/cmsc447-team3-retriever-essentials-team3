"""SCRUM-59: pull a published Google Sheet tab into the same ingest path as
an uploaded CSV.

Disabled by default (config.SHEETS_SYNC_ENABLED). The sync endpoint accepts a
sheet_id + gid + mapping (or a saved mapping profile id) and funnels the
fetched CSV through uploads.ingest_dataframe, so every validation, dedupe,
and audit rule from SCRUM-33 still applies.

Security:
  - sheet_id/gid are regex-validated; we build the Google-hosted export URL
    ourselves rather than accept a user-supplied URL (SSRF defense).
  - 10s timeout and a 10 MB cap on the response body.
  - require_admin + the project CSRF header.
"""
import io
import json
import re
from typing import Optional

import httpx
import pandas as pd
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from . import config
from .auth import User, require_admin, require_browser_header
from .database import get_db
from .models import Department, MappingProfile
from .uploads import MAX_UPLOAD_BYTES, ingest_dataframe

router = APIRouter(prefix="/sheets", tags=["Sheets"])

# Google sheet IDs are 44-ish chars of [A-Za-z0-9_-]; be permissive but bounded.
_SHEET_ID_RE = re.compile(r"^[A-Za-z0-9_-]{20,80}$")
_GID_RE = re.compile(r"^\d{1,20}$")
_EXPORT_URL = "https://docs.google.com/spreadsheets/d/{sid}/export?format=csv&gid={gid}"


class SheetSync(BaseModel):
    department_id: int = Field(ge=1)
    sheet_id: str = Field(min_length=20, max_length=80)
    gid: str = Field(min_length=1, max_length=20)
    mapping: Optional[dict[str, str]] = None
    profile_id: Optional[int] = Field(default=None, ge=1)


def fetch_sheet_csv(sheet_id: str, gid: str) -> bytes:
    """Download a published Google Sheet tab as CSV bytes. Hard-coded URL +
    validated inputs → the caller cannot steer httpx to a different host."""
    if not _SHEET_ID_RE.match(sheet_id):
        raise HTTPException(422, "Invalid sheet id.")
    if not _GID_RE.match(gid):
        raise HTTPException(422, "Invalid gid.")
    url = _EXPORT_URL.format(sid=sheet_id, gid=gid)
    try:
        with httpx.Client(timeout=10.0, follow_redirects=True) as client:
            resp = client.get(url)
    except httpx.RequestError as exc:
        raise HTTPException(502, f"Could not reach Google Sheets: {exc}") from exc
    if resp.status_code != 200:
        raise HTTPException(502, f"Google Sheets returned HTTP {resp.status_code}.")
    data = resp.content
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Sheet is larger than 10 MB.")
    if not data:
        raise HTTPException(422, "Sheet is empty.")
    return data


@router.post("/sync", dependencies=[Depends(require_browser_header)])
def sync_sheet(
    body: SheetSync,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict:
    if not config.SHEETS_SYNC_ENABLED:
        raise HTTPException(503, "Google Sheets sync is disabled. Set SHEETS_SYNC_ENABLED=true to enable.")
    dept = db.get(Department, body.department_id)
    if not dept:
        raise HTTPException(422, "Unknown department.")
    if body.mapping is None and body.profile_id is None:
        raise HTTPException(422, "Provide either mapping or profile_id.")

    if body.mapping is not None:
        mapping_dict = body.mapping
    else:
        profile = db.get(MappingProfile, body.profile_id)
        if not profile or profile.department_id != dept.id:
            raise HTTPException(422, "Mapping profile not found for this department.")
        mapping_dict = json.loads(profile.mapping)

    data = fetch_sheet_csv(body.sheet_id, body.gid)
    try:
        df = pd.read_csv(io.BytesIO(data))
    except Exception as exc:
        raise HTTPException(422, f"Could not parse the sheet as CSV: {exc}") from exc
    df.columns = [str(c).strip() for c in df.columns]
    df = df.dropna(how="all").reset_index(drop=True)
    if len(df) == 0:
        raise HTTPException(422, "The sheet has no data rows.")

    file_name = f"sheet:{body.sheet_id}#{body.gid}"
    return ingest_dataframe(db, admin, dept, df, mapping_dict, file_name, audit_action="sheet_sync")

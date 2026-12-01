"""SCRUM-42/43: student stories with an admin approval workflow.

Authors save drafts, submit for review, and can revise after a rejection.
Admins approve or reject (reject needs a note). Only approved stories show up
on the dashboard. Every state change lands in AuditLog so we can show the
history on SCRUM-46's admin page.
"""
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .auth import User, current_user, require_admin, require_browser_header, require_department, require_write
from .database import get_db
from .models import AuditLog, Department, Story

router = APIRouter(prefix="/stories", tags=["Stories"])


class StoryCreate(BaseModel):
    """New draft. no_pii_confirmed is a tick-box the UI enforces so an author
    affirms they've removed names / IDs before the story is stored."""
    department_id: int = Field(ge=1)
    title: str = Field(min_length=1, max_length=120)
    body: str = Field(min_length=1, max_length=2000)
    no_pii_confirmed: bool


class ReviewAction(BaseModel):
    note: str | None = Field(default=None, max_length=500)


def _serialize(s: Story, author_email: str | None, reviewer_email: str | None) -> dict:
    return {
        "id": s.id,
        "department_id": s.department_id,
        "author_id": s.author_id,
        "author_email": author_email,
        "title": s.title,
        "body": s.body,
        "status": s.status,
        "review_note": s.review_note,
        "reviewed_by": s.reviewed_by,
        "reviewer_email": reviewer_email,
        "created_at": s.created_at.isoformat() if s.created_at else None,
        "submitted_at": s.submitted_at.isoformat() if s.submitted_at else None,
        "reviewed_at": s.reviewed_at.isoformat() if s.reviewed_at else None,
    }


def _audit(db: Session, user: User, action: str, detail: str) -> None:
    db.add(AuditLog(user_id=user.id, action=action, detail=detail[:1000]))


@router.post("", dependencies=[Depends(require_browser_header)])
def create_story(
    body: StoryCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_write),
) -> dict:
    if not body.no_pii_confirmed:
        raise HTTPException(422, "Please confirm the story contains no names or campus IDs.")
    if not db.get(Department, body.department_id):
        raise HTTPException(422, "Unknown department.")
    require_department(db, user, body.department_id)
    story = Story(
        department_id=body.department_id,
        author_id=user.id,
        title=body.title.strip(),
        body=body.body.strip(),
        status="draft",
    )
    db.add(story)
    db.flush()
    _audit(db, user, "story_draft", f"story {story.id} drafted (dept {body.department_id})")
    db.commit()
    return _serialize(story, user.email, None)


@router.get("")
def list_stories(
    status: str | None = None,
    department_id: int | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> list[dict]:
    # Admins see everything; authors see their own plus the approved public set.
    stmt = select(Story).order_by(Story.created_at.desc()).limit(200)
    if status:
        stmt = stmt.where(Story.status == status)
    if department_id is not None and department_id >= 1:
        stmt = stmt.where(Story.department_id == department_id)
    if not user.is_admin:
        stmt = stmt.where((Story.author_id == user.id) | (Story.status == "approved"))
    stories = db.scalars(stmt).all()
    # Resolve emails in a single pass; small story set, no need for a join.
    user_ids = {s.author_id for s in stories} | {s.reviewed_by for s in stories if s.reviewed_by}
    emails = {
        u.id: u.email for u in db.scalars(select(User).where(User.id.in_(user_ids))).all()
    } if user_ids else {}
    return [_serialize(s, emails.get(s.author_id), emails.get(s.reviewed_by) if s.reviewed_by else None) for s in stories]


def _transition(story: Story, allowed_from: set[str], to: str) -> None:
    if story.status not in allowed_from:
        raise HTTPException(409, f"Cannot move a {story.status} story to {to}.")
    story.status = to


@router.post("/{story_id}/submit", dependencies=[Depends(require_browser_header)])
def submit_story(
    story_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict:
    story = db.get(Story, story_id)
    if not story:
        raise HTTPException(404, "Story not found.")
    if story.author_id != user.id:
        raise HTTPException(403, "Only the author can submit this story.")
    _transition(story, {"draft", "rejected"}, "pending")
    story.submitted_at = datetime.utcnow()
    _audit(db, user, "story_submitted", f"story {story.id} -> pending")
    db.commit()
    return _serialize(story, user.email, None)


@router.post("/{story_id}/approve", dependencies=[Depends(require_browser_header)])
def approve_story(
    story_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict:
    story = db.get(Story, story_id)
    if not story:
        raise HTTPException(404, "Story not found.")
    _transition(story, {"pending"}, "approved")
    story.reviewed_by = admin.id
    story.reviewed_at = datetime.utcnow()
    story.review_note = None
    _audit(db, admin, "story_approved", f"story {story.id} approved")
    db.commit()
    author = db.get(User, story.author_id)
    return _serialize(story, author.email if author else None, admin.email)


@router.post("/{story_id}/reject", dependencies=[Depends(require_browser_header)])
def reject_story(
    story_id: int,
    body: ReviewAction,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict:
    if not body.note or not body.note.strip():
        raise HTTPException(422, "Rejection requires a note so the author can revise.")
    story = db.get(Story, story_id)
    if not story:
        raise HTTPException(404, "Story not found.")
    _transition(story, {"pending"}, "rejected")
    story.reviewed_by = admin.id
    story.reviewed_at = datetime.utcnow()
    story.review_note = body.note.strip()
    _audit(db, admin, "story_rejected", f"story {story.id} rejected: {story.review_note[:200]}")
    db.commit()
    author = db.get(User, story.author_id)
    return _serialize(story, author.email if author else None, admin.email)

// components/ApprovedStoryCards.tsx — SCRUM-44: approved stories as cards.
//
// Shown on Overview and the Department page. The caller does the fetch and
// filters (status=approved, department_id optional); this component just
// renders the cards. Drafts and pending stories never reach this component.

import type { StoryRow } from "../api";

type Props = {
  stories: StoryRow[];
  formatDate: (iso: string | null) => string;
};

export function ApprovedStoryCards({ stories, formatDate }: Props) {
  if (!stories.length) return null;
  // Trust the server: this list only ever contains status="approved" rows.
  return (
    <section className="panel reveal" style={{ ["--i" as string]: 6, marginTop: 20 }} aria-label="Approved stories">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">Stories</h2>
          <p className="panel-sub">Approved student stories from this view. No names or campus IDs.</p>
        </div>
      </div>
      <div className="story-cards">
        {stories.map((s) => (
          <article key={s.id} className="story-card">
            <h3 className="story-card-title">{s.title}</h3>
            <p className="story-card-body">{s.body}</p>
            <p className="story-card-meta">
              {formatDate(s.reviewed_at ?? s.submitted_at ?? s.created_at)}
            </p>
          </article>
        ))}
      </div>
    </section>
  );
}

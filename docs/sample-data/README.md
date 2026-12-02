# Sample upload data

Four tiny CSV files for trying out the upload flow (SCRUM-33) without
exposing real data.

- `retriever-essentials.csv` — service-style rows ("Visit Date", "Item Type",
  "Poundage"). Exercises the mapping screen and the hashed-ID path.
- `student-engagement.csv` — engagement-style rows (attendees). Different
  header names from the Retriever Essentials file on purpose.
- `veteran-services.csv` — already uses the standard column names
  (`date, program, quantity, unit`), so identity mapping works.
- `bad-missing-quantity.csv` — intentionally missing the quantity column.
  POST /uploads returns `422 Missing required column(s): quantity.`

All rows are invented. Campus IDs (`ZZ…`) match the fake-data range the seed
generator uses and are hashed server-side before reaching the database.

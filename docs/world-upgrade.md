# How the world features are built

**Records are journal entries.** People, places, quests and the rest live in `journal_entries` with a
`kind`, not in a table each. Old entries needed no conversion, and links, search, sharing and backups
work once for every kind. Each kind's extra fields are listed in `FIELDS` in `app/world.py` and stored
as JSON in `details`. To add a field, add a line there; the page builds itself from it.

**Links** are rows in `journal_links` with a label ("member of"), read from both sides. **Mentions**
(`[[Name]]`) stay in the text and are looked up by name. A rename updates them through
`/api/world/<id>/renamed`, called when the title box is left, not on each key.

**Players** get a view built up from nothing (`player_world`): only shared records, only fields marked
`players`, and mentions of unshared things reduced to plain words. A new field is private until marked.

**Database version 27** only adds columns and tables. It checks for each one first, so running it twice
is safe. The app takes a snapshot before any migration. An older version of the app can't be relied on
to open a version 27 database: to go back, restore that snapshot.

**House rules are untouched.** The 2014/2024 setting affects the rules lookup and difficulty only.
Armor class from gear is a suggestion the DM accepts, because sheets here often have AC set by hand.

**Difficulty** uses the published XP thresholds and multipliers (2014) or XP budgets (2024). With an
unknown challenge rating it gives no verdict.

Browser check: `python tests/e2e/run.py e2e_world.py` (always on a copy of the data).

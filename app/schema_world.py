"""Schema v27: the world database (records on top of the journal), roll tables, homebrew, level history
and the extra monster fields. Only adds things, and can run twice: every step checks first."""

NEW_COLUMNS = {
    "journal_entries": [
        ("details", "TEXT NOT NULL DEFAULT '{}'"),       # the fields each kind of record has (app/world.py FIELDS)
        ("image", "TEXT"),
        ("player_text", "TEXT NOT NULL DEFAULT ''"),     # what the players may read, once shared
        ("shared", "INTEGER NOT NULL DEFAULT 0"),
        ("parent_id", "INTEGER REFERENCES journal_entries(id) ON DELETE SET NULL"),
    ],
    "journal_links": [("label", "TEXT NOT NULL DEFAULT ''")],   # "member of", "enemy of"...
    "creatures": [("saves", "TEXT NOT NULL DEFAULT ''"), ("skills", "TEXT NOT NULL DEFAULT ''"),
                  ("reactions", "TEXT NOT NULL DEFAULT ''"), ("lair", "TEXT NOT NULL DEFAULT ''")],
}

TABLES = [
    """CREATE TABLE IF NOT EXISTS roll_tables (
        id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE,
        campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
        name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', rows TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS homebrew (
        id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE,
        campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, name TEXT NOT NULL, ruleset TEXT NOT NULL DEFAULT '', data TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS level_ups (
        id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE,
        character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
        from_level INTEGER NOT NULL, to_level INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '',
        before TEXT NOT NULL DEFAULT '{}', after TEXT NOT NULL DEFAULT '{}', undone INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL)""",
    "CREATE INDEX IF NOT EXISTS idx_roll_tables_campaign ON roll_tables(campaign_id)",
    "CREATE INDEX IF NOT EXISTS idx_homebrew_campaign ON homebrew(campaign_id, kind)",
    "CREATE INDEX IF NOT EXISTS idx_level_ups_character ON level_ups(character_id)",
    "CREATE INDEX IF NOT EXISTS idx_journal_links_target ON journal_links(target_type, target_id)",
]

# SQLite hands a deleted row's number out again, so a link left behind could end up pointing at
# something else. When a thing goes, the links to it go too.
LINKED = {"entry": "journal_entries", "character": "characters", "creature": "creatures",
          "encounter": "encounters", "map": "maps", "morality": "morality_events"}


def migrate(conn):
    for table, cols in NEW_COLUMNS.items():
        have = {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}
        for name, decl in cols:
            if name not in have:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {decl}")
    for stmt in TABLES:
        conn.execute(stmt)
    for kind, table in LINKED.items():
        conn.execute(f"CREATE TRIGGER IF NOT EXISTS unlink_{table} AFTER DELETE ON {table} BEGIN "
                     f"DELETE FROM journal_links WHERE target_type = '{kind}' AND target_id = OLD.id; END")

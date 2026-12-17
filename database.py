import hashlib
import os
import secrets
import sqlite3
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = Path(os.getenv("DATA_DIR", ROOT / "data"))
DSN = os.getenv("DATABASE_URL")


@contextmanager
def database():
    if DSN:
        import psycopg
        from psycopg.rows import dict_row
        conn = psycopg.connect(DSN, row_factory=dict_row)
    else:
        conn = sqlite3.connect(DATA / "mixfon.db")
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")

    def query(sql, *args):
        cursor = conn.execute(sql.replace("?", "%s") if DSN else sql, args)
        return [dict(row) for row in cursor] if cursor.description else []

    try:
        with conn:
            yield query
    finally:
        if not DSN:
            conn.close()


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.scrypt(password.encode(), salt=salt.encode(), n=2**14, r=8, p=1)
    return salt + "." + digest.hex()


def apply_schema(q):
    """Upgrade existing tables in the same transaction as creation."""
    if DSN:
        columns = {(r["table_name"], r["column_name"]) for r in q("""
            SELECT table_name, column_name FROM information_schema.columns
            WHERE table_schema=current_schema()
              AND table_name IN ('users','layers','site_settings','moderation_notes',
                                 'media_moderation_notes','playlist_moderation_notes')""")}
    else:
        tables = ("users", "layers", "site_settings", "moderation_notes",
                  "media_moderation_notes", "playlist_moderation_notes")
        columns = {(table, r["name"]) for table in tables for r in q(f"PRAGMA table_info({table})")}

    if ("users", "name") in columns and ("users", "email") not in columns:
        q("ALTER TABLE users ADD COLUMN email VARCHAR(254)")

    legacy = ("moderation_notes", "resource") in columns
    if legacy:
        q("ALTER TABLE moderation_notes RENAME TO legacy_moderation_notes")
    for statement in (ROOT / "schema.sql").read_text().split(";"):
        if statement.strip():
            q(statement)

    if ("layers", "media_id") in columns and ("layers", "video_seconds") not in columns:
        q("ALTER TABLE layers ADD COLUMN video_seconds INTEGER CHECK (video_seconds BETWEEN 1 AND 86400)")
    if ("site_settings", "name") in columns and ("site_settings", "updated_by") not in columns:
        q("ALTER TABLE site_settings ADD COLUMN updated_by VARCHAR(32) REFERENCES users(id) ON DELETE SET NULL")
    if legacy:
        q("""INSERT INTO moderation_notes (id, media_id, playlist_id, reason)
             SELECT resource || ':' || target_id,
                    CASE WHEN resource='media' THEN target_id END,
                    CASE WHEN resource='playlists' THEN target_id END, reason
             FROM legacy_moderation_notes""")
        q("DROP TABLE legacy_moderation_notes")

    # The intermediate schema stored each type of note separately.
    for table, column, prefix in (("media_moderation_notes", "media_id", "media:"),
                                  ("playlist_moderation_notes", "playlist_id", "playlists:")):
        if (table, column) in columns:
            q(f"""INSERT INTO moderation_notes (id, {column}, reason)
                  SELECT ? || {column}, {column}, reason FROM {table}""", prefix)
            q(f"DROP TABLE {table}")
    if ("users", "role_updated_by") in columns:
        q("ALTER TABLE users DROP COLUMN role_updated_by")


def initialize():
    DATA.mkdir(parents=True, exist_ok=True)
    with database() as q:
        # SQLite does not start a transaction for DDL by default.
        if not DSN:
            q("BEGIN IMMEDIATE")
        apply_schema(q)
        password = os.getenv("ADMIN_PASSWORD")
        if password and not q("SELECT id FROM users WHERE name='admin'"):
            q("INSERT INTO users (id,name,password_hash,role) VALUES (?, 'admin', ?, 'superuser') ON CONFLICT DO NOTHING",
              secrets.token_hex(16), password_hash(password))
        for key, title, tag in [
            ("rain", "Лёгкий дождь", "природа"),
            ("waves", "Прибой", "вода"),
            ("wind", "Ветер", "природа"),
            ("fire", "Костёр", "огонь"),
            ("city", "Город", "город"),
            ("birds", "Пение птиц", "природа"),
            ("river", "Ручей", "вода"),
            ("crowd", "Ликование толпы", "праздник"),
            ("fireworks", "Отдалённый салют", "праздник"),
        ]:
            # Keep existing playlist references when replacing the built-in WAVs.
            q("""INSERT INTO media VALUES (?, NULL, ?, 'sound', ?, 'audio/ogg', 'approved')
                 ON CONFLICT (id) DO UPDATE SET object_key=excluded.object_key, mime=excluded.mime
                 WHERE media.owner_id IS NULL AND media.object_key<>excluded.object_key""",
              key, title, f"media/{key}.ogg")
            q("INSERT INTO media_tags VALUES (?, ?) ON CONFLICT DO NOTHING", key, tag)


def seed_collection():
    """Publish the built-in collection under a non-login editorial profile."""
    with database() as q:
        q("""INSERT INTO users (id,name,password_hash) VALUES ('editor','MixFon','!')
             ON CONFLICT DO NOTHING""")
        # Retire only old editorial mixes. Keep tracks still used in personal copies.
        q("""DELETE FROM playlists WHERE owner_id='editor'
             AND id IN ('sunset','moon','forest','city','sea','lake')""")
        q("""DELETE FROM media WHERE owner_id IS NULL
             AND id IN ('piano','track0','track1','track2','track3','track4')
             AND NOT EXISTS (SELECT 1 FROM layers WHERE media_id=media.id)""")
        for key, title, kind, tag in [
            ("0", "Янтарный закат", "video", "горы"),
            ("1", "Лунная ночь", "video", "ночь"),
            ("lagoon", "Бирюзовая лагуна", "video", "пляж"),
            ("shore", "Волны у берега", "video", "море"),
            ("pines", "Солнце сквозь сосны", "video", "лес"),
            ("creek", "Лесной ручей", "video", "лес"),
            ("salute", "Фейерверк над площадью", "video", "праздник"),
            ("bokeh", "Золотые огни", "video", "праздник"),
            ("dusk", "Сумерки над городом", "video", "город"),
            ("skyline", "Вечерние огни", "video", "город"),
            ("avenue", "Ночная магистраль", "video", "город"),
            ("summit", "Снежные вершины", "video", "горы"),
            ("mist", "Над облаками", "video", "горы"),
            ("bassa", "Bassa Island Game Loop", "music", "пляж"),
            ("garden", "Garden Music", "music", "лес"),
            ("funk", "Celebration", "music", "праздник"),
            ("jazz", "Night on the Docks - Sax", "music", "джаз"),
            ("dreams", "Dreams Become Real", "music", "горы"),
        ]:
            ext, mime = ("webm", "video/webm") if kind == "video" else ("ogg", "audio/ogg")
            q("""INSERT INTO media VALUES (?, NULL, ?, ?, ?, ?, 'approved')
                 ON CONFLICT DO NOTHING""", key, title, kind, f"media/{key}.{ext}", mime)
            q("INSERT INTO media_tags VALUES (?, ?) ON CONFLICT DO NOTHING", key, tag)
        for key, title, layers in [
            ("beach", "Пляж", [("lagoon", 0), ("shore", 0), ("bassa", 41), ("waves", 68), ("wind", 20)]),
            ("woodland", "Лес", [("pines", 0), ("creek", 0), ("garden", 32), ("birds", 59), ("river", 45)]),
            ("festival", "Праздник", [("salute", 0), ("bokeh", 0), ("funk", 62),
                                      ("crowd", 32), ("fireworks", 48)]),
            ("metropolis", "Город", [("dusk", 0), ("skyline", 0), ("avenue", 0),
                                     ("jazz", 55), ("city", 50), ("rain", 25)]),
            ("mountains", "Горы", [("summit", 0), ("mist", 0), ("dreams", 44), ("wind", 52), ("fire", 31)]),
        ]:
            if q("""INSERT INTO playlists (id,owner_id,title,public,status)
                    VALUES (?,'editor',?,TRUE,'approved') ON CONFLICT DO NOTHING RETURNING id""", key, title):
                for i, (media_id, volume) in enumerate(layers):
                    q("INSERT INTO layers (playlist_id,media_id,position,volume) VALUES (?,?,?,?)", key, media_id, i, volume)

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
    """Upgrade either previous moderation schema in the same transaction as creation."""
    if DSN:
        columns = {(r["table_name"], r["column_name"]) for r in q("""
            SELECT table_name, column_name FROM information_schema.columns
            WHERE table_schema=current_schema()
              AND table_name IN ('users','site_settings','moderation_notes',
                                 'media_moderation_notes','playlist_moderation_notes')""")}
    else:
        tables = ("users", "site_settings", "moderation_notes",
                  "media_moderation_notes", "playlist_moderation_notes")
        columns = {(table, r["name"]) for table in tables for r in q(f"PRAGMA table_info({table})")}

    legacy = ("moderation_notes", "resource") in columns
    if legacy:
        q("ALTER TABLE moderation_notes RENAME TO legacy_moderation_notes")
    for statement in (ROOT / "schema.sql").read_text().split(";"):
        if statement.strip():
            q(statement)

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
        for key, title, kind, tag in [
            ("piano", "Тихое пиано", "music", "музыка"),
            ("rain", "Лёгкий дождь", "sound", "природа"),
            ("waves", "Прибой", "sound", "вода"),
            ("wind", "Ветер", "sound", "природа"),
        ]:
            q("""INSERT INTO media VALUES (?, NULL, ?, ?, ?, 'audio/wav', 'approved')
                 ON CONFLICT DO NOTHING""", key, title, kind, key + ".wav")
            q("INSERT INTO media_tags VALUES (?, ?) ON CONFLICT DO NOTHING", key, tag)


def seed_collection():
    """Publish the built-in collection under a non-login editorial profile."""
    with database() as q:
        q("""INSERT INTO users (id,name,password_hash) VALUES ('editor','MixFon','!')
             ON CONFLICT DO NOTHING""")
        for key, title, kind, tag in [
            ("0", "Янтарный закат", "video", "горы"),
            ("1", "Лунная ночь", "video", "ночь"),
            ("fire", "Костёр", "sound", "огонь"),
            ("city", "Город", "sound", "город"),
            ("track0", "Тёплый ветер", "music", "вечер"),
            ("track1", "Лунный свет", "music", "ночь"),
            ("track2", "На волнах", "music", "море"),
            ("track3", "После дождя", "music", "дождь"),
            ("track4", "Новый день", "music", "утро"),
        ]:
            ext, mime = ("webm", "video/webm") if kind == "video" else ("wav", "audio/wav")
            q("""INSERT INTO media VALUES (?, NULL, ?, ?, ?, ?, 'approved')
                 ON CONFLICT DO NOTHING""", key, title, kind, f"media/{key}.{ext}", mime)
            q("INSERT INTO media_tags VALUES (?, ?) ON CONFLICT DO NOTHING", key, tag)
        for key, title, layers in [
            ("sunset", "Янтарный закат", [("0", 0), ("track0", 65), ("fire", 40), ("wind", 20)]),
            ("moon", "Лунная ночь", [("1", 0), ("track1", 55), ("waves", 40)]),
            ("forest", "Дождь в лесу", [("track3", 42), ("rain", 65), ("wind", 32)]),
            ("city", "Город просыпается", [("track4", 45), ("city", 35), ("rain", 22)]),
            ("sea", "Морской бриз", [("track2", 55), ("waves", 60), ("wind", 15)]),
            ("lake", "Вечер у озера", [("piano", 45), ("rain", 65), ("waves", 30)]),
        ]:
            if q("""INSERT INTO playlists (id,owner_id,title,public,status)
                    VALUES (?,'editor',?,TRUE,'approved') ON CONFLICT DO NOTHING RETURNING id""", key, title):
                for i, (media_id, volume) in enumerate(layers):
                    q("INSERT INTO layers VALUES (?,?,?,?)", key, media_id, i, volume)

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


def initialize():
    DATA.mkdir(parents=True, exist_ok=True)
    with database() as q:
        for statement in (ROOT / "schema.sql").read_text().split(";"):
            if statement.strip():
                q(statement)
        password = os.getenv("ADMIN_PASSWORD")
        if password and not q("SELECT id FROM users WHERE name='admin'"):
            q("INSERT INTO users VALUES (?, 'admin', ?, 'superuser') ON CONFLICT DO NOTHING",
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

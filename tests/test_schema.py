import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import database


class SchemaTest(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(database, "DATA", Path(directory)))
        self.enterContext(patch.object(database, "DSN", None))

    def legacy_schema(self):
        with database.database() as q:
            q("""CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL,
                 password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user')""")
            q("CREATE TABLE site_settings (name TEXT PRIMARY KEY, enabled BOOLEAN NOT NULL)")
            q("INSERT INTO site_settings VALUES ('uploads', FALSE)")
            q("""CREATE TABLE moderation_notes (resource TEXT NOT NULL, target_id TEXT NOT NULL,
                 reason TEXT NOT NULL, PRIMARY KEY (resource, target_id))""")
            q("INSERT INTO moderation_notes VALUES ('media','rain','Файл')")

    def test_foreign_keys(self):
        database.initialize()
        database.seed_collection()
        with database.database() as q:
            self.assertFalse(q("PRAGMA foreign_key_list(users)"))
            for table, expected in [
                ("site_settings", {("updated_by", "users")}),
                ("moderation_notes", {("media_id", "media"), ("playlist_id", "playlists")}),
            ]:
                keys = q(f"PRAGMA foreign_key_list({table})")
                self.assertEqual({(k["from"], k["table"]) for k in keys}, expected)
            for media, playlist in [(None, None), ("rain", "beach"), (None, "rain"), ("beach", None)]:
                with self.assertRaises(sqlite3.IntegrityError):
                    q("INSERT INTO moderation_notes VALUES ('n',?,?, 'Ошибка')", media, playlist)
            q("INSERT INTO moderation_notes VALUES ('n','rain',NULL,'Файл')")
            with self.assertRaises(sqlite3.IntegrityError):
                q("INSERT INTO moderation_notes VALUES ('other','rain',NULL,'Повтор')")
            with self.assertRaises(sqlite3.IntegrityError):
                q("INSERT INTO site_settings VALUES ('uploads',TRUE,'missing')")

    def test_video_duration_upgrade(self):
        database.initialize()
        database.seed_collection()
        with database.database() as q:
            q("ALTER TABLE layers DROP COLUMN video_seconds")
            before = q("SELECT * FROM layers ORDER BY playlist_id, position")
        database.initialize()
        database.initialize()
        with database.database() as q:
            self.assertEqual(q("SELECT * FROM layers ORDER BY playlist_id, position"),
                             [dict(row, video_seconds=None) for row in before])

    def test_split_upgrade(self):
        database.initialize()
        database.seed_collection()
        with database.database() as q:
            q("DROP TABLE moderation_notes")
            q("ALTER TABLE users ADD COLUMN role_updated_by TEXT REFERENCES users(id) ON DELETE SET NULL")
            q("CREATE TABLE media_moderation_notes (media_id TEXT PRIMARY KEY, reason TEXT)")
            q("CREATE TABLE playlist_moderation_notes (playlist_id TEXT PRIMARY KEY, reason TEXT)")
            q("INSERT INTO media_moderation_notes VALUES ('rain','Файл')")
            q("INSERT INTO playlist_moderation_notes VALUES ('beach','Плейлист')")
            q("INSERT INTO site_settings VALUES ('registration',FALSE,'editor')")
        database.initialize()
        database.initialize()
        with database.database() as q:
            self.assertNotIn("role_updated_by", [r["name"] for r in q("PRAGMA table_info(users)")])
            self.assertEqual(q("SELECT updated_by FROM site_settings"), [{"updated_by": "editor"}])
            self.assertEqual(q("SELECT reason FROM moderation_notes WHERE media_id='rain'"), [{"reason": "Файл"}])
            self.assertEqual(q("SELECT reason FROM moderation_notes WHERE playlist_id='beach'"),
                             [{"reason": "Плейлист"}])
            self.assertFalse(q("PRAGMA foreign_key_check"))

    def test_upgrade(self):
        self.legacy_schema()
        with database.database() as q:
            q("INSERT INTO users VALUES ('u','user','!','user')")
            q("""CREATE TABLE playlists (id TEXT PRIMARY KEY, owner_id TEXT REFERENCES users(id),
                 title TEXT, public BOOLEAN, status TEXT, revision INTEGER)""")
            q("INSERT INTO playlists VALUES ('rain','u','Дождь',FALSE,'rejected',1)")
            q("INSERT INTO moderation_notes VALUES ('playlists','rain','Плейлист')")
            q("""CREATE TABLE media (id TEXT PRIMARY KEY, owner_id TEXT REFERENCES users(id),
                 title TEXT, kind TEXT, object_key TEXT UNIQUE, mime TEXT, status TEXT)""")
            q("INSERT INTO media VALUES ('rain','u','Дождь','sound','rain.wav','audio/wav','rejected')")
        database.initialize()
        database.initialize()
        with database.database() as q:
            self.assertEqual(q("SELECT email FROM users WHERE id='u'"), [{"email": None}])
            self.assertEqual(q("SELECT reason FROM moderation_notes WHERE media_id='rain'"), [{"reason": "Файл"}])
            self.assertEqual(q("SELECT reason FROM moderation_notes WHERE playlist_id='rain'"), [{"reason": "Плейлист"}])
            self.assertEqual(q("SELECT enabled, updated_by FROM site_settings"),
                             [{"enabled": 0, "updated_by": None}])
            q("DELETE FROM playlists WHERE id='rain'")
            self.assertFalse(q("SELECT * FROM moderation_notes WHERE playlist_id='rain'"))
            self.assertTrue(q("SELECT * FROM moderation_notes WHERE media_id='rain'"))
            self.assertFalse(q("PRAGMA foreign_key_check"))

    def test_failed_upgrade_rolls_back(self):
        self.legacy_schema()
        with self.assertRaises(sqlite3.IntegrityError):
            database.initialize()
        with database.database() as q:
            self.assertEqual(q("SELECT reason FROM moderation_notes"), [{"reason": "Файл"}])
            self.assertNotIn("updated_by", [row["name"] for row in q("PRAGMA table_info(site_settings)")])

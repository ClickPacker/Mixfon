import asyncio
import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app
import database
import recovery


class Client:
    cookie = b""

    def call(self, path, body=None, expected=200, page=False):
        path, _, query = (path if page else "/api/" + path).partition("?")
        headers = [(b"cookie", self.cookie)]
        if not isinstance(body, bytes):
            headers.append((b"content-type", b"application/json"))
            payload = json.dumps(body).encode() if body is not None else b""
        else:
            payload = body
        scope = dict(type="http", method="GET" if body is None else "POST", path=path,
                     headers=headers, query_string=query.encode(), scheme="http", server=("test", 80),
                     asgi={"spec_version": "2.4"})
        events = []

        async def receive():
            return {"type": "http.request", "body": payload}

        async def send(message):
            events.append(message)

        async def dispatch():
            task = asyncio.create_task(app.app(scope, receive, send))
            while not task.done():
                await asyncio.sleep(.005)
            await task

        asyncio.run(dispatch())
        data = b"".join(event["body"] for event in events[1:])
        assert events[0]["status"] == expected, (path, events[0]["status"], data[:300])
        for key, value in events[0]["headers"]:
            if key == b"set-cookie":
                self.cookie = value.split(b";")[0]
        if page:
            return data.decode()
        if data.startswith((b"RIFF", b"OggS", bytes.fromhex("1a45dfa3"), b"\xff\xd8")):
            return data
        return json.loads(data)

    def auth(self, name, action="register"):
        data = dict(name=name, password="testing123")
        if action == "register":
            data["email"] = ("alice" if name == "Алиса" else name) + "@example.com"
        self.call("auth/" + action, data)


class MixTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        for obj, attr, value in [(app, "STORAGE", None), (app, "DATA", Path(tmp.name)),
                                 (database, "DATA", Path(tmp.name)), (database, "DSN", None)]:
            self.enterContext(patch.object(obj, attr, value))
        self.enterContext(patch.dict(os.environ, ADMIN_PASSWORD="testing123"))
        database.initialize()
        self.owner, self.staff, self.guest = Client(), Client(), Client()
        self.owner.auth("Алиса")
        self.staff.auth("admin", "login")

    def test_recovery_unavailable(self):
        with patch.object(recovery.cache, "ttl", side_effect=recovery.redis.ConnectionError):
            for email in ("alice@example.com", "missing@example.com"):
                self.guest.call("auth/forgot", dict(email=email), 503)
        self.assertEqual(self.staff.call("admin/recovery"), [])

    def test_registration_email(self):
        data = dict(name="other", password="testing123")
        self.guest.call("auth/register", data, 422)
        self.guest.call("auth/register", dict(data, email="broken"), 422)
        self.guest.call("auth/register", dict(data, email=" ALICE@example.com "), 409)
        self.guest.call("auth/register", dict(data, email=" Other@example.com "))
        with database.database() as q:
            self.assertEqual(q("SELECT email FROM users WHERE name='other'")[0]["email"], "other@example.com")
        self.assertNotIn("email", self.guest.call("state")["user"])

    @unittest.skipUnless(os.getenv("REDIS_URL"), "Для проверки кодов нужен Redis")
    def test_recovery(self):
        email = dict(email="Alice@example.com")
        uid = self.owner.call("state")["user"]["id"]
        key = recovery.code_key(uid)
        self.addCleanup(recovery.cache.delete, key)
        path = "admin/recovery"
        self.guest.call(path, expected=401)
        self.owner.call(path, expected=403)
        generic = self.guest.call("auth/forgot", dict(email="missing@example.com"))
        self.assertEqual(self.staff.call(path), [])
        for _ in range(2):
            self.assertEqual(self.guest.call("auth/forgot", email), generic)
        pending, = self.staff.call(path)
        self.assertEqual(pending["email"], "alice@example.com")
        issue = path + "/" + pending["id"] + "/issue"
        self.owner.call(issue, {}, 403)
        with patch.object(recovery.cache, "pipeline", side_effect=recovery.redis.ConnectionError):
            self.staff.call(issue, {}, 503)
        self.assertEqual(self.staff.call(path), [pending])
        result = self.staff.call(issue, {})
        self.staff.call(issue, {}, 409)
        self.assertEqual(self.staff.call(path), [])
        self.assertTrue(1795 <= recovery.cache.ttl(key) <= 1800)
        self.assertNotIn(result["code"], str(self.staff.call("admin")["history"][0]["detail"]))
        data = dict(email, password="updated123", code=result["code"])
        wrong = str((int(result["code"]) + 1) % 100000000).zfill(8)
        self.guest.call("auth/reset", dict(data, code=wrong), 400)
        self.assertEqual(recovery.cache.hget(key, "attempts"), b"4")
        self.guest.call("auth/reset", data)
        self.assertFalse(recovery.cache.exists(key))
        self.guest.call("auth/reset", data, 400)
        self.assertIsNone(self.owner.call("state")["user"]["id"])
        self.owner.call("auth/login", dict(name="Алиса", password="testing123"), 401)
        self.owner.call("auth/login", dict(name="Алиса", password=data["password"]))

    @unittest.skipUnless(os.getenv("REDIS_URL"), "Для проверки кодов нужен Redis")
    def test_recovery_limits(self):
        uid = self.owner.call("state")["user"]["id"]
        key = recovery.code_key(uid)
        self.addCleanup(recovery.cache.delete, key)
        email = dict(email="alice@example.com")
        self.guest.call("auth/forgot", email)
        pending, = self.staff.call("admin/recovery")
        issue = "admin/recovery/" + pending["id"] + "/issue"
        self.staff.call(f"users/{uid}?role=admin", {})
        self.assertEqual(self.owner.call("admin/recovery"), [])
        self.owner.call(issue, {}, 403)
        result = self.staff.call(issue, {})
        self.guest.call("auth/forgot", email)
        self.assertEqual(self.staff.call("admin/recovery"), [])
        data = dict(email, password="testing234", code=result["code"])
        wrong = "11111111" if result["code"] != "11111111" else "22222222"
        for _ in range(5):
            self.guest.call("auth/reset", dict(data, code=wrong), 400)
        self.assertFalse(recovery.cache.exists(key))
        self.guest.call("auth/reset", data, 400)
        self.guest.call("auth/forgot", email)
        pending, = self.staff.call("admin/recovery")
        result = self.staff.call("admin/recovery/" + pending["id"] + "/issue", {})
        recovery.cache.expire(key, 0)
        self.guest.call("auth/reset", dict(data, code=result["code"]), 400)
        self.staff.call(f"admin/users/{uid}?state=blocked", {})
        self.guest.call("auth/forgot", email)
        self.assertEqual(self.staff.call("admin/recovery"), [])

    def test_publication(self):
        raw = b"RIFF0000WAVEdata"
        key = self.owner.call("media?title=Lake&kind=sound&tags=water,water", raw)
        self.guest.call("media/" + key, expected=404)
        self.assertEqual(self.staff.call("media/" + key), raw)
        mix = dict(title="Lake", public=True, layers=[dict(media_id=key, volume=42)])
        pid = self.owner.call("playlists", mix)
        approve = f"review/playlists/{pid}?revision=1&status=approved"
        self.owner.call(approve, {}, 403)
        self.staff.call(approve, {}, 409)
        self.staff.call(f"review/media/{key}?status=approved", {})
        self.assertEqual(self.guest.call("state")["playlists"], [])
        self.staff.call(approve, {})
        self.assertEqual(self.guest.call("state")["playlists"][0]["layers"], mix["layers"])
        mix.update(id=pid, revision=1, public=False)
        self.staff.call("playlists", mix, 409)
        self.owner.call("playlists", mix)
        self.staff.call(approve, {}, 409)
        self.staff.call(approve.replace("revision=1", "revision=2"), {})
        self.assertEqual(self.guest.call("state")["playlists"], [])
        self.assertEqual(self.owner.call("state")["playlists"][0]["status"], "approved")

    def test_roles_and_session(self):
        uid = self.owner.call("state")["user"]["id"]
        self.staff.call(f"users/{uid}?role=admin", {})
        self.assertEqual(self.owner.call("state")["user"]["role"], "admin")
        self.owner.call(f"users/{uid}?role=user", {}, 403)
        old = self.owner.cookie
        self.owner.call("logout", {})
        self.owner.cookie = old
        self.assertIsNone(self.owner.call("state")["user"]["id"])

    def test_rejection(self):
        self.owner.call("media?title=Lake&kind=video", b"wrong", 400)
        key = self.owner.call("media?title=Lake&kind=video", b"0000ftypisom")
        mix = dict(title="Lake", public=False, layers=[dict(media_id=key, volume=0)])
        self.guest.call("playlists", mix, 401)
        self.owner.call("playlists", mix)
        self.staff.call(f"review/media/{key}?status=rejected", {})
        self.assertEqual(self.owner.call("state")["playlists"][0]["status"], "rejected")
        self.owner.call("playlists", mix, 400)

    def test_layer_limits_and_order(self):
        for title in ("Lake", "Forest"):
            key = self.owner.call(f"media?title={title}&kind=video", b"0000ftypisom")
            self.staff.call(f"review/media/{key}?status=approved", {})
        videos = [m["id"] for m in self.owner.call("state")["media"] if m["kind"] == "video"]
        layers = [dict(media_id=key, volume=10) for key in videos]
        mix = dict(title="Lake", public=False, layers=layers)
        for seconds in (0, -1, 86401, 2.5):
            layers[0]["video_seconds"] = seconds
            self.owner.call("playlists", mix, 422)
        layers[0]["video_seconds"] = 30
        pid = self.owner.call("playlists", mix)
        self.assertEqual(self.owner.call("state")["playlists"][0]["layers"], layers)
        mix.update(id=pid, revision=1)
        layers.reverse()
        layers.insert(1, dict(media_id="rain", volume=101))
        self.owner.call("playlists", mix, 422)
        layers[1]["volume"] = 0
        layers[1]["video_seconds"] = 5
        self.owner.call("playlists", mix, 400)
        del layers[1]["video_seconds"]
        layers.append(dict(media_id="rain", volume=20))
        self.owner.call("playlists", mix, 400)
        layers[-1]["media_id"] = "wind"
        self.owner.call("playlists", mix)
        self.assertEqual(self.owner.call("state")["playlists"][0]["layers"], layers)

    def test_stock_sounds(self):
        mix = dict(title="Парк", public=False, layers=[dict(media_id="rain", volume=37)])
        self.owner.call("playlists", mix)
        with database.database() as q:
            q("UPDATE media SET object_key='rain.wav', mime='audio/wav' WHERE id='rain'")
            q("UPDATE media SET object_key='media/fire.wav', mime='audio/wav' WHERE id='fire'")
        database.initialize()
        self.assertEqual(self.owner.call("state")["playlists"][0]["layers"], mix["layers"])
        for key in ("rain", "waves", "wind", "city", "fire", "birds", "river"):
            with self.subTest(key=key):
                data = self.guest.call("media/" + key)
                self.assertTrue(data.startswith(b"OggS"))
                self.assertIn(b"OpusHead", data[:100])

    def test_retire_editor_examples(self):
        uid = self.owner.call("state")["user"]["id"]
        with database.database() as q:
            q("INSERT INTO users (id,name,password_hash) VALUES ('editor','MixFon','!')")
            q("INSERT INTO playlists (id,title,owner_id) VALUES ('sunset','Старый','editor')")
            q("INSERT INTO playlists (id,title,owner_id) VALUES ('city','Личный',?)", uid)
            for key in ("track0", "track1"):
                q("INSERT INTO media VALUES (?,NULL,?,'music',?,'audio/wav','approved')",
                  key, key, f"media/{key}.wav")
            q("INSERT INTO layers (playlist_id,media_id,position,volume) VALUES ('sunset','track0',0,50)")
            q("INSERT INTO layers (playlist_id,media_id,position,volume) VALUES ('city','track1',0,31)")
        database.seed_collection()
        database.seed_collection()
        with database.database() as q:
            self.assertFalse(q("SELECT id FROM playlists WHERE id='sunset'"))
            self.assertFalse(q("SELECT id FROM media WHERE id='track0'"))
            self.assertEqual(q("SELECT media_id,volume FROM layers WHERE playlist_id='city'"),
                             [dict(media_id="track1", volume=31)])

    def test_multi_page_collection(self):
        database.seed_collection()
        database.seed_collection()
        for path, marker in [("/", "featured"), ("/library", "profile"),
                             ("/authors/editor", "author-name"), ("/playlists/beach", "stage"),
                             ("/create", "master")]:
            html = self.guest.call(path, page=True)
            self.assertIn(f'id="{marker}"', html)
            self.assertNotIn("{{", html)
        items = self.guest.call("state")["playlists"]
        self.assertEqual({p["title"] for p in items}, {"Пляж", "Лес", "Праздник", "Город", "Горы"})
        media = {m["id"]: m for m in self.guest.call("state")["media"]}
        for playlist in items:
            ids = [layer["media_id"] for layer in playlist["layers"]]
            kinds = [media[key]["kind"] for key in ids]
            self.assertGreaterEqual(kinds.count("video"), 2)
            self.assertGreaterEqual(kinds.count("sound"), 2)
            self.assertIn("music", kinds)
            for key in ids:
                ext = "webm" if media[key]["kind"] == "video" else "ogg"
                self.assertTrue((app.ROOT / "static" / "media" / f"{key}.{ext}").is_file())
                if ext == "webm":
                    self.assertTrue((app.ROOT / "static" / "media" / f"{key}.jpg").is_file())
        self.assertTrue(all(p["author"] == "MixFon" and p["layers"] for p in items))
        self.assertGreater(len(self.guest.call("media/0")), 1000)
        self.assertGreater(len(self.guest.call("media/bassa")), 1000)
        self.assertGreater(len(self.guest.call("poster/0")), 100)

    @unittest.skipUnless(shutil.which("ffmpeg"), "ffmpeg не установлен")
    def test_video_poster(self):
        video = (Path(app.ROOT) / "static" / "media" / "0.webm").read_bytes()
        key = self.owner.call("media?title=Lake&kind=video", video)
        item = next(m for m in self.owner.call("state")["media"] if m["id"] == key)
        self.assertEqual(item["poster"], f"/api/poster/{key}")
        self.assertTrue(self.owner.call("poster/" + key).startswith(b"\xff\xd8"))
        self.guest.call("poster/" + key, expected=404)
        self.staff.call(f"review/media/{key}?status=approved", {})
        self.assertTrue(self.guest.call("poster/" + key).startswith(b"\xff\xd8"))

    def test_social_visibility(self):
        other = Client()
        other.auth("listener")
        mix = dict(title="Night", public=True, layers=[dict(media_id="rain", volume=55)])
        pid = self.owner.call("playlists", mix)
        mark = f"favorites/{pid}?enabled=true"
        self.guest.call(mark, {}, 401)
        other.call(mark, {}, 404)
        self.staff.call(f"review/playlists/{pid}?revision=1&status=approved", {})
        other.call(mark, {})
        other.call(mark, {})
        public = other.call("state")["playlists"][0]
        self.assertEqual(public["author"], "алиса")
        self.assertTrue(public["favorite"])
        self.assertFalse(self.owner.call("state")["playlists"][0]["favorite"])
        other.call(mark.replace("true", "false"), {})
        self.assertFalse(other.call("state")["playlists"][0]["favorite"])
        other.call(mark, {})
        copy = other.call("playlists", dict(mix, public=False))
        self.assertNotEqual(copy, pid)
        self.assertEqual(len(self.owner.call("state")["playlists"]), 1)
        self.owner.call("playlists", dict(mix, public=False, id=pid, revision=1))
        self.staff.call(f"review/playlists/{pid}?revision=2&status=approved", {})
        self.assertEqual([p["id"] for p in other.call("state")["playlists"]], [copy])
        other.call(mark, {}, 404)

    def test_admin_pages_and_restrictions(self):
        self.assertIn("register-tab", self.guest.call("/auth", page=True))
        self.guest.call("/admin", page=True, expected=307)
        self.owner.call("/admin", page=True, expected=403)
        self.assertIn('id="sections"', self.staff.call("/admin", page=True))
        self.guest.call("admin", expected=401)
        self.owner.call("admin", expected=403)
        uid = self.owner.call("state")["user"]["id"]
        root = self.staff.call("state")["user"]["id"]
        self.staff.call(f"admin/users/{root}?state=blocked", {}, 403)
        self.staff.call(f"admin/users/{uid}?state=blocked", {})
        self.assertIsNone(self.owner.call("state")["user"]["id"])
        self.owner.call("auth/login", dict(name="Алиса", password="testing123"), 403)
        self.staff.call(f"admin/users/{uid}?state=active", {})
        self.owner.auth("Алиса", "login")
        self.staff.call(f"users/{uid}?role=admin", {})
        self.assertIsNone(self.owner.call("admin")["settings"])
        self.owner.call("admin/settings/registration?enabled=false", {}, 403)
        self.owner.call(f"admin/users/{root}?state=blocked", {}, 403)
        listener = Client()
        listener.auth("listener")
        person = listener.call("state")["user"]["id"]
        self.owner.call(f"admin/users/{person}?state=blocked", {})
        self.owner.call(f"admin/users/{person}?state=archived", {}, 403)
        self.staff.call(f"admin/users/{person}?state=archived", {})
        self.owner.call(f"admin/users/{person}?state=active", {}, 403)
        self.staff.call(f"admin/users/{person}?state=active", {})
        listener.auth("listener", "login")
        self.staff.call(f"users/{uid}?role=user", {})
        self.owner.call("admin", expected=403)

    def test_last_editor(self):
        root = self.staff.call("state")["user"]["id"]
        self.staff.call("admin/settings/uploads?enabled=false", {})
        with database.database() as q:
            self.assertEqual(q("SELECT updated_by FROM site_settings WHERE name='uploads'")[0]["updated_by"], root)

    def test_settings(self):
        self.staff.call("admin/settings/registration?enabled=false", {})
        self.guest.call("auth/register", dict(name="listener", email="listener@example.com", password="testing123"), 403)
        self.staff.call("admin/settings/uploads?enabled=false", {})
        self.owner.call("media?title=Lake&kind=sound", b"RIFF0000WAVEdata", 403)
        database.initialize()
        self.assertEqual(self.staff.call("admin")["settings"], dict(registration=False, uploads=False))
        self.staff.call("admin/settings/registration?enabled=true", {})
        self.guest.auth("listener")

    def test_content_management(self):
        key = self.owner.call("media?title=Lake&kind=sound", b"RIFF0000WAVEdata")
        meta = dict(kind="music", tags=["Lake", "lake"])
        self.owner.call(f"admin/media/{key}", meta, 403)
        self.staff.call(f"admin/media/{key}", dict(meta, kind="video"), 400)
        self.staff.call(f"admin/media/{key}", meta)
        item = next(m for m in self.owner.call("state")["media"] if m["id"] == key)
        self.assertEqual((item["kind"], item["tags"]), ("music", ["lake"]))
        pid = self.owner.call("playlists", dict(title="Lake", public=True,
                                                layers=[dict(media_id=key, volume=52)]))
        self.assertEqual(self.staff.call("admin")["totals"]["pending"], 2)
        media = f"review/media/{key}?status="
        playlist = f"review/playlists/{pid}?revision=1&status="
        self.staff.call(media+"approved", {})
        self.staff.call(playlist+"approved", {})
        self.staff.call(media+"withdrawn", {}, 400)
        self.staff.call(media+"withdrawn", dict(reason="Шум в записи"))
        self.assertEqual(self.guest.call("state")["playlists"], [])
        self.guest.call("media/"+key, expected=404)
        item = next(m for m in self.owner.call("state")["media"] if m["id"] == key)
        self.assertEqual(item["reason"], "Шум в записи")
        dashboard = self.staff.call("admin")
        self.assertEqual(dashboard["history"][0]["detail"], "Шум в записи")
        self.assertEqual(dashboard["removed"][0]["id"], pid)
        self.staff.call(media+"pending", {})
        self.staff.call(media+"approved", {})
        self.staff.call(playlist+"pending", {})
        self.staff.call(playlist+"approved", {})
        self.assertNotIn("reason", self.guest.call("state")["playlists"][0])

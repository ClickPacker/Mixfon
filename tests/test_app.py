import asyncio
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app
import database


class Client:
    cookie = b""

    def call(self, path, body=None, expected=200):
        path, _, query = ("/api/" + path).partition("?")
        headers = [(b"cookie", self.cookie)]
        if not isinstance(body, bytes):
            headers.append((b"content-type", b"application/json"))
            payload = json.dumps(body).encode() if body is not None else b""
        else:
            payload = body
        scope = dict(type="http", method="GET" if body is None else "POST", path=path,
                     headers=headers, query_string=query.encode(), scheme="http", server=("test", 80))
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
        if data.startswith(b"RIFF"):
            return data
        return json.loads(data)

    def auth(self, name, action="register"):
        self.call("auth/" + action, dict(name=name, password="testing123"))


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
        self.owner.call("playlists", mix, 400)
        layers[1] = dict(media_id="rain", volume=101)
        self.owner.call("playlists", mix, 422)
        layers[1]["volume"] = 0
        layers.append(dict(media_id="rain", volume=20))
        self.owner.call("playlists", mix, 400)
        layers[2]["media_id"] = "piano"
        self.owner.call("playlists", mix)
        self.assertEqual(self.owner.call("state")["playlists"][0]["layers"], layers)

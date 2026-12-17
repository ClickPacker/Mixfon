import hashlib
import os
import secrets
import shutil
import subprocess
import time
from contextlib import asynccontextmanager
from pathlib import Path
from tempfile import SpooledTemporaryFile, TemporaryDirectory
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

import administration
import demo
import recovery
from database import DATA, ROOT, database, initialize, password_hash, seed_collection

STORAGE = os.getenv("STORAGE_ADDR")
LIMIT = 100 << 20


@asynccontextmanager
async def lifespan(app):
    initialize()
    seed_collection()
    demo.generate()
    yield


app = FastAPI(title="MixFon", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=ROOT / "static"))


def page(template, title, script):
    static = ROOT / "static"
    shell = (static / "index.html").read_text()
    content = (static / template).read_text()
    return HTMLResponse(shell.replace("{{title}}", title).replace("{{page}}", content)
                        .replace("{{script}}", script))


@app.get("/", include_in_schema=False)
def index():
    return page("feed.html", "Обзор", "browse")


@app.get("/library", include_in_schema=False)
def library():
    return page("library.html", "Мои плейлисты", "browse")


@app.get("/authors/{author_id}", include_in_schema=False)
def author(author_id: str):
    return page("author.html", "Автор", "browse")


@app.get("/create", include_in_schema=False)
@app.get("/playlists/{key}", include_in_schema=False)
def player():
    return page("player.html", "Плеер", "player")


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def visitor(request: Request):
    with database() as q:
        rows = q("""SELECT id,name,role FROM users JOIN sessions ON users.id=sessions.user_id
                    WHERE token_hash=? AND expires_at>?
                    AND NOT EXISTS (SELECT 1 FROM account_restrictions r WHERE r.user_id=users.id)""",
                 token_hash(request.cookies.get("session", "")), int(time.time()))
    return rows[0] if rows else {"id": None, "role": "guest"}


def member(user=Depends(visitor)):
    if not user["id"]:
        raise HTTPException(401, "Войдите в аккаунт")
    return user


def moderator(user=Depends(member)):
    if user["role"] not in ("admin", "superuser"):
        raise HTTPException(403, "Недостаточно прав")
    return user


app.include_router(administration.routes(moderator))
app.include_router(recovery.routes(moderator))


@app.get("/admin", include_in_schema=False)
def admin_page(user=Depends(visitor)):
    if not user["id"]:
        return RedirectResponse("/auth?next=/admin")
    if user["role"] not in ("admin", "superuser"):
        return HTMLResponse("""<!doctype html><html lang="ru"><meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <title>Доступ ограничен · MixFon</title><link rel="stylesheet" href="/static/style.css">
            <main class="empty"><h1>Доступ ограничен</h1>
            <p>Управление доступно только администраторам.</p>
            <a href="/">Вернуться в обзор</a></main></html>""", status_code=403)
    response = page("admin.html", "Управление", "admin")
    response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/auth", include_in_schema=False)
def auth_page():
    return page("auth.html", "Вход и регистрация", "auth")


class Credentials(BaseModel):
    name: str = Field(pattern=r"^[\w.-]{3,32}$")
    password: str = Field(min_length=8, max_length=128)


class Registration(Credentials, recovery.Email):
    pass


@app.post("/api/auth/register")
def register(data: Registration, response: Response):
    name = data.name.casefold()
    with database() as q:
        if not administration.settings(q)["registration"]:
            raise HTTPException(403, "Регистрация временно закрыта")
        if len(name) > 32:
            raise HTTPException(400, "После приведения к нижнему регистру имя длиннее 32 символов")
        uid = secrets.token_hex(16)
        if name in ("admin", "mixfon") or not q("""INSERT INTO users (id,name,email,password_hash)
                VALUES (?,?,?,?) ON CONFLICT DO NOTHING RETURNING id""",
                uid, name, data.email, password_hash(data.password)):
            raise HTTPException(409, "Имя или электронная почта уже заняты")
        start_session(q, response, uid)


@app.post("/api/auth/login")
def login(data: Credentials, response: Response):
    name = data.name.casefold()
    with database() as q:
        rows = q("SELECT * FROM users WHERE name=?", name)
        if not rows or not secrets.compare_digest(
            rows[0]["password_hash"], password_hash(data.password, rows[0]["password_hash"].split(".")[0])
        ):
            raise HTTPException(401, "Проверьте имя и пароль")
        if q("SELECT 1 FROM account_restrictions WHERE user_id=?", rows[0]["id"]):
            raise HTTPException(403, "Доступ к аккаунту ограничен")
        start_session(q, response, rows[0]["id"])


def start_session(q, response, uid):
    token = secrets.token_urlsafe(32)
    now = int(time.time())
    q("DELETE FROM sessions WHERE expires_at<=?", now)
    q("INSERT INTO sessions VALUES (?,?,?)", token_hash(token), uid, now + 604800)
    response.set_cookie("session", token, max_age=604800, httponly=True, samesite="strict",
                        secure=os.getenv("SECURE_COOKIE") == "1")


@app.post("/api/logout")
def logout(request: Request, response: Response):
    with database() as q:
        q("DELETE FROM sessions WHERE token_hash=?", token_hash(request.cookies.get("session", "")))
    response.delete_cookie("session")


@app.get("/api/state")
def state(user=Depends(visitor)):
    uid = user["id"]
    staff = user["role"] in ("admin", "superuser")
    with database() as q:
        media = q("""SELECT media.id,title,kind,status,owner_id,n.reason FROM media
                     LEFT JOIN moderation_notes n ON n.media_id=media.id
                     WHERE status='approved' OR owner_id=? OR ? ORDER BY title""", uid, staff)
        tags = {}
        for row in q("SELECT * FROM media_tags ORDER BY tag"):
            tags.setdefault(row["media_id"], []).append(row["tag"])
        for item in media:
            item["tags"] = tags.get(item["id"], [])
            if poster_exists(item):
                item["poster"] = f"/api/poster/{item['id']}"
        visibility = "(public AND status='approved') OR owner_id=? OR (? AND status='pending')"
        playlists = q(f"""SELECT p.*, n.reason, u.name AS author, f.playlist_id IS NOT NULL AS favorite
                          FROM playlists p JOIN users u ON u.id=p.owner_id
                          LEFT JOIN moderation_notes n ON n.playlist_id=p.id
                          LEFT JOIN favorites f ON f.playlist_id=p.id AND f.user_id=?
                          WHERE {visibility} ORDER BY (p.owner_id='editor'), p.title""", uid, uid, staff)
        layers = {}
        for row in q(f"""SELECT playlist_id, media_id, volume, video_seconds FROM layers JOIN playlists
                         ON playlist_id=playlists.id WHERE {visibility} ORDER BY position""", uid, staff):
            if row["video_seconds"] is None:
                del row["video_seconds"]
            layers.setdefault(row.pop("playlist_id"), []).append(row)
        for playlist in playlists:
            playlist["layers"] = layers.get(playlist["id"], [])
        for items in (media, playlists):
            for item in items:
                if not uid or item["status"] != "rejected" or item["reason"] is None:
                    del item["reason"]
    return dict(user=user, media=media, playlists=playlists)


@app.post("/api/favorites/{key}")
def favorite(key: str, enabled: bool, user=Depends(member)):
    with database() as q:
        if not enabled:
            q("DELETE FROM favorites WHERE user_id=? AND playlist_id=?", user["id"], key)
            return
        if not q("SELECT id FROM playlists WHERE id=? AND public AND status='approved'", key):
            raise HTTPException(404, "Плейлист недоступен")
        q("INSERT INTO favorites VALUES (?,?) ON CONFLICT DO NOTHING", user["id"], key)


def remote(method, key, file=None, mime=None):
    import grpc
    from google.protobuf.wrappers_pb2 import BoolValue, BytesValue, StringValue

    def chunks():
        yield BytesValue(value=key.encode())
        while chunk := file.read(256 * 1024):
            yield BytesValue(value=chunk)

    try:
        with grpc.insecure_channel(STORAGE) as channel:
            path = "/mixfon.Storage/" + method
            if file is not None:
                call = channel.stream_unary(path, BytesValue.SerializeToString, StringValue.FromString)
                return call(chunks(), timeout=120, metadata=(("media-type", mime),)).value
            if method == "Has":
                call = channel.unary_unary(path, StringValue.SerializeToString, BoolValue.FromString)
                return call(StringValue(value=key), timeout=5).value
            call = channel.unary_unary(path, StringValue.SerializeToString, StringValue.FromString)
            return call(StringValue(value=key), timeout=5).value
    except grpc.RpcError:
        raise HTTPException(503, "Хранилище недоступно")


def poster_object_key(key):
    return hashlib.sha256(("poster:" + key).encode()).hexdigest()[:32]


def make_poster(file, key):
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return False
    with TemporaryDirectory() as tmp:
        source, target = Path(tmp) / "source", Path(tmp) / "poster.jpg"
        file.seek(0)
        with source.open("wb") as out:
            shutil.copyfileobj(file, out)
        try:
            subprocess.run([ffmpeg, "-nostdin", "-loglevel", "error", "-y", "-i", str(source),
                            "-an", "-frames:v", "1", "-vf", "scale=640:-2", str(target)],
                           check=True, timeout=30, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except (subprocess.SubprocessError, OSError):
            return False
        if not target.is_file() or not target.stat().st_size:
            return False
        object_key = poster_object_key(key)
        try:
            with target.open("rb") as image:
                if STORAGE:
                    remote("Put", object_key, image, "image/jpeg")
                else:
                    with (DATA / object_key).open("wb") as out:
                        shutil.copyfileobj(image, out)
        except (HTTPException, OSError):
            return False
    return True


def poster_exists(item):
    if item["kind"] != "video":
        return False
    if not item["owner_id"]:
        return (ROOT / "static" / "media" / (item["id"] + ".jpg")).is_file()
    object_key = poster_object_key(item["id"])
    if STORAGE:
        try:
            return bool(remote("Has", object_key))
        except HTTPException:
            return False
    return (DATA / object_key).is_file()


def save_media(file, user, kind, title, tags):
    file.seek(0)
    head = file.read(16)
    file.seek(0)
    mime = None
    if kind == "video":
        if head[4:8] == b"ftyp":
            mime = "video/mp4"
        elif head.startswith(bytes.fromhex("1a45dfa3")):
            mime = "video/webm"
    elif head.startswith(b"RIFF") and head[8:12] == b"WAVE":
        mime = "audio/wav"
    elif head.startswith(b"OggS"):
        mime = "audio/ogg"
    elif head.startswith(b"ID3") or (len(head) >= 2 and head[0] == 255 and head[1] >= 224):
        mime = "audio/mpeg"
    if not mime:
        raise HTTPException(400, "Проверьте формат файла и категорию")
    key = secrets.token_hex(16)
    if STORAGE:
        remote("Put", key, file, mime)
    else:
        with (DATA / key).open("wb") as target:
            shutil.copyfileobj(file, target)
    if kind == "video":
        make_poster(file, key)
    with database() as q:
        q("INSERT INTO media VALUES (?,?,?,?,?,?,'pending')", key, user["id"], title, kind, key, mime)
        for tag in tags:
            q("INSERT INTO media_tags VALUES (?,?)", key, tag)
    return key


@app.post("/api/media")
async def upload(request: Request, title: str, kind: Literal["sound", "music", "video"],
                 tags: str = "", user=Depends(member)):
    with database() as q:
        if not administration.settings(q)["uploads"]:
            raise HTTPException(403, "Загрузка файлов временно отключена")
    labels = {s.strip().casefold() for s in tags.split(",") if s.strip()}
    if not 1 <= len(title.strip()) <= 80 or len(labels) > 10 or any(len(s) > 32 for s in labels):
        raise HTTPException(400, "Нужно название до 80 символов и до 10 тегов по 32 символа")
    with SpooledTemporaryFile(max_size=4 << 20) as file:
        async for chunk in request.stream():
            if file.tell() + len(chunk) > LIMIT:
                raise HTTPException(413, "Максимальный размер файла 100 МБ")
            await run_in_threadpool(file.write, chunk)
        return await run_in_threadpool(save_media, file, user, kind, title.strip(), labels)


@app.get("/api/media/{key}")
def playback(key: str, user=Depends(visitor)):
    with database() as q:
        rows = q("""SELECT * FROM media WHERE id=? AND
                    (status='approved' OR owner_id=? OR ?)""",
                 key, user["id"], user["role"] in ("admin", "superuser"))
    if not rows:
        raise HTTPException(404, "Файл недоступен")
    item = rows[0]
    if STORAGE and item["owner_id"]:
        return RedirectResponse(remote("Sign", key), headers={"Cache-Control": "no-store"})
    base = ROOT / "static" if item["object_key"].startswith("media/") else DATA
    return FileResponse(base / item["object_key"], media_type=item["mime"],
                        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"})


@app.get("/api/poster/{key}")
def poster(key: str, user=Depends(visitor)):
    with database() as q:
        rows = q("""SELECT * FROM media WHERE id=? AND kind='video' AND
                    (status='approved' OR owner_id=? OR ?)""",
                 key, user["id"], user["role"] in ("admin", "superuser"))
    if not rows or not poster_exists(rows[0]):
        raise HTTPException(404, "Постер недоступен")
    item = rows[0]
    headers = {"X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"}
    if not item["owner_id"]:
        return FileResponse(ROOT / "static" / "media" / (key + ".jpg"),
                            media_type="image/jpeg", headers=headers)
    object_key = poster_object_key(key)
    if STORAGE:
        return RedirectResponse(remote("Sign", object_key), headers={"Cache-Control": "no-store"})
    return FileResponse(DATA / object_key, media_type="image/jpeg", headers=headers)


class Layer(BaseModel):
    media_id: str
    volume: int = Field(ge=0, le=100)
    video_seconds: int | None = Field(default=None, strict=True, ge=1, le=86400)


class Mix(BaseModel):
    title: str = Field(max_length=80)
    public: bool
    layers: list[Layer] = Field(min_length=1, max_length=12)
    id: str | None = None
    revision: int = 0


@app.post("/api/playlists")
def save(mix: Mix, user=Depends(member)):
    key = mix.id or secrets.token_hex(16)
    ids = {layer.media_id for layer in mix.layers}
    if not mix.title.strip() or len(ids) != len(mix.layers):
        raise HTTPException(400, "Укажите название и уберите повторы")
    with database() as q:
        for layer in mix.layers:
            rows = q("""SELECT kind FROM media WHERE id=? AND
                        (status='approved' OR (owner_id=? AND status='pending'))""", layer.media_id, user["id"])
            if not rows:
                raise HTTPException(400, "Удалите недоступные или отклонённые файлы")
            if layer.video_seconds is not None and rows[0]["kind"] != "video":
                raise HTTPException(400, "Время показа можно задать только для видео")
        if mix.id:
            if not q("""UPDATE playlists SET title=?, public=?, status='pending', revision=revision+1
                        WHERE id=? AND owner_id=? AND revision=? RETURNING id""",
                     mix.title.strip(), mix.public, key, user["id"], mix.revision):
                raise HTTPException(409, "Нет доступа или версия изменилась. Откройте микс заново")
            administration.note(q, "playlists", key, None)
            q("DELETE FROM layers WHERE playlist_id=?", key)
        else:
            q("INSERT INTO playlists (id,owner_id,title,public) VALUES (?,?,?,?)",
              key, user["id"], mix.title.strip(), mix.public)
        for position, layer in enumerate(mix.layers):
            q("""INSERT INTO layers (playlist_id, media_id, position, volume, video_seconds)
                 VALUES (?,?,?,?,?)""", key, layer.media_id, position, layer.volume, layer.video_seconds)
    return key

"""Administrative operations. Write the audit record in the same transaction."""
import secrets
import time
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from database import database


def audit(q, user, action, target, detail=""):
    q("INSERT INTO admin_log VALUES (?,?,?,?,?,?)", secrets.token_hex(16),
      time.time_ns() // 1000, user["id"], action, target, detail)


def settings(q):
    flags = {"registration": True, "uploads": True}
    flags.update({row["name"]: bool(row["enabled"]) for row in q("SELECT * FROM site_settings")})
    return flags


def note(q, resource, key, reason):
    column = {"media": "media_id", "playlists": "playlist_id"}[resource]
    if reason is None:
        q(f"DELETE FROM moderation_notes WHERE {column}=?", key)
    else:
        q(f"""INSERT INTO moderation_notes (id,{column},reason) VALUES (?,?,?)
              ON CONFLICT ({column}) DO UPDATE SET reason=excluded.reason""",
          secrets.token_hex(16), key, reason)


class Decision(BaseModel):
    reason: str = Field(default="", max_length=400)


class Metadata(BaseModel):
    kind: Literal["music", "sound", "video"]
    tags: list[str] = Field(max_length=10)


def routes(moderator):
    router = APIRouter(prefix="/api")

    def root(user=Depends(moderator)):
        if user["role"] != "superuser":
            raise HTTPException(403, "Только для суперпользователя")
        return user

    @router.get("/admin")
    def dashboard(user=Depends(moderator)):
        with database() as q:
            people = q("""SELECT u.id,u.name,u.role,COALESCE(r.state,'active') AS state
                          FROM users u LEFT JOIN account_restrictions r ON r.user_id=u.id
                          WHERE u.id!='editor' ORDER BY u.name""")
            totals = q("""SELECT (SELECT COUNT(*) FROM playlists) AS playlists,
                                 (SELECT COUNT(*) FROM media) AS media,
                                 (SELECT COUNT(*) FROM playlists WHERE status='pending') +
                                 (SELECT COUNT(*) FROM media WHERE status='pending') AS pending""")[0]
            totals["users"] = len(people)
            history = q("""SELECT created_at, u.name AS actor, action,target,detail FROM admin_log
                           JOIN users u ON u.id=actor_id ORDER BY created_at DESC LIMIT 100""")
            removed = q("""SELECT id,title,revision,owner_id,status FROM playlists
                           WHERE public AND status='rejected'""")
            return dict(people=people, totals=totals, history=history, removed=removed,
                        settings=settings(q) if user["role"] == "superuser" else None)

    @router.post("/admin/settings/{name}")
    def configure(name: Literal["registration", "uploads"], enabled: bool, user=Depends(root)):
        with database() as q:
            q("""INSERT INTO site_settings (name,enabled,updated_by) VALUES (?,?,?)
                 ON CONFLICT (name) DO UPDATE SET enabled=excluded.enabled,
                 updated_by=excluded.updated_by""", name, enabled, user["id"])
            audit(q, user, "Включено" if enabled else "Отключено",
                  "Регистрация" if name == "registration" else "Загрузка файлов")

    @router.post("/users/{key}")
    def role(key: str, role: Literal["admin", "user"], user=Depends(root)):
        with database() as q:
            changed = q("""UPDATE users SET role=? WHERE id=? AND id!='editor' AND role!='superuser'
                           AND NOT EXISTS (SELECT 1 FROM account_restrictions WHERE user_id=?)
                           RETURNING name""", role, key, key)
            if not changed:
                raise HTTPException(409, "Нельзя изменить роль")
            audit(q, user, "Назначен администратор" if role == "admin" else "Сняты права", changed[0]["name"])

    @router.post("/admin/users/{key}")
    def restrict(key: str, state: Literal["active", "blocked", "archived"], user=Depends(moderator)):
        with database() as q:
            rows = q("""SELECT u.name,u.role,r.state FROM users u
                        LEFT JOIN account_restrictions r ON r.user_id=u.id WHERE u.id=?""", key)
            if not rows or key == "editor":
                raise HTTPException(404, "Аккаунт недоступен")
            target = rows[0]
            if target["role"] == "superuser" or key == user["id"]:
                raise HTTPException(403, "Защищённый аккаунт")
            if user["role"] != "superuser" and (
                target["role"] != "user" or "archived" in (target["state"], state)
            ):
                raise HTTPException(403, "Только для суперпользователя")
            if state == "active":
                q("DELETE FROM account_restrictions WHERE user_id=?", key)
            else:
                q("""INSERT INTO account_restrictions VALUES (?,?)
                     ON CONFLICT (user_id) DO UPDATE SET state=excluded.state""", key, state)
                q("DELETE FROM sessions WHERE user_id=?", key)
                q("DELETE FROM reset_requests WHERE user_id=?", key)
            labels = {"active": "Доступ восстановлен", "blocked": "Блокировка", "archived": "В архив"}
            audit(q, user, labels[state], target["name"])

    @router.post("/admin/media/{key}")
    def metadata(key: str, data: Metadata, user=Depends(moderator)):
        tags = sorted({tag.strip().casefold() for tag in data.tags if tag.strip()})
        if any(len(tag) > 32 or "," in tag for tag in tags):
            raise HTTPException(400, "Тег должен содержать до 32 символов без запятой")
        with database() as q:
            rows = q("""UPDATE media SET kind=? WHERE id=? AND owner_id IS NOT NULL
                        AND (kind='video')=? RETURNING title""", data.kind, key, data.kind == "video")
            if not rows:
                raise HTTPException(400, "Нельзя изменить тип файла или встроенную запись")
            q("DELETE FROM media_tags WHERE media_id=?", key)
            for tag in tags:
                q("INSERT INTO media_tags VALUES (?,?)", key, tag)
            audit(q, user, "Изменены категория и теги", rows[0]["title"], data.kind+" · "+", ".join(tags))

    @router.post("/review/{resource}/{key}")
    def review(resource: Literal["media", "playlists"], key: str,
               status: Literal["approved", "rejected", "withdrawn", "pending"],
               data: Decision | None = None, revision: int = 0, user=Depends(moderator)):
        previous = {"withdrawn": "approved", "pending": "rejected"}.get(status, "pending")
        result = "rejected" if status == "withdrawn" else status
        reason = data.reason.strip() if data else ""
        if status == "withdrawn" and not reason:
            raise HTTPException(400, "Укажите причину снятия с публикации")
        if result == "rejected" and not reason:
            reason = "Материал не прошёл проверку"
        with database() as q:
            if resource == "playlists":
                if status == "approved" and q("""SELECT 1 FROM layers JOIN media ON media_id=media.id
                                                WHERE playlist_id=? AND media.status!='approved'""", key):
                    raise HTTPException(409, "Сначала одобрите все файлы")
                changed = q("""UPDATE playlists SET status=? WHERE id=? AND status=?
                               AND owner_id!='editor' AND revision=? RETURNING title""",
                            result, key, previous, revision)
            else:
                changed = q("""UPDATE media SET status=? WHERE id=? AND status=?
                               AND owner_id IS NOT NULL RETURNING title""", result, key, previous)
                if changed and result == "rejected":
                    affected = q("""UPDATE playlists SET status='rejected'
                                    WHERE status IN ('pending','approved') AND id IN
                                    (SELECT playlist_id FROM layers WHERE media_id=?) RETURNING id""", key)
                    for mix in affected:
                        note(q, "playlists", mix["id"], "Недоступен файл «"+changed[0]["title"]+"». Замените его.")
            if not changed:
                raise HTTPException(409, "Статус или версия изменились. Обновите список")
            note(q, resource, key, reason if result == "rejected" else None)
            actions = {"approved": "Одобрено", "rejected": "Отклонено",
                       "withdrawn": "Снято с публикации", "pending": "Возвращено на проверку"}
            audit(q, user, actions[status], changed[0]["title"], reason)

    return router

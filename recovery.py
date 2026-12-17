"""Password recovery with a staff queue and one-time codes."""
import hashlib
import os
import secrets
import time
from contextlib import contextmanager

import redis
from email_validator import validate_email
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field, field_validator

from administration import audit
from database import database, password_hash

CODE_TTL = 30 * 60
ATTEMPTS = 5
cache = redis.Redis.from_url(os.getenv("REDIS_URL", "redis://localhost:6379/0"),
                             socket_connect_timeout=2, socket_timeout=2)

# Compare and consume atomically. A failed attempt must not extend the TTL.
VERIFY = """
local digest = redis.call('HGET', KEYS[1], 'digest')
if not digest then return 0 end
if digest == ARGV[1] then
    redis.call('DEL', KEYS[1])
    return 1
end
if redis.call('HINCRBY', KEYS[1], 'attempts', -1) <= 0 then
    redis.call('DEL', KEYS[1])
end
return 0
"""


class Email(BaseModel):
    email: str = Field(max_length=254)

    @field_validator("email")
    @classmethod
    def normalize(cls, value):
        address = validate_email(value.strip(), check_deliverability=False, allow_smtputf8=False)
        return address.ascii_email.lower()


class Reset(Email):
    code: str = Field(pattern=r"^[0-9]{8}$")
    password: str = Field(min_length=8, max_length=128)


def code_key(uid):
    return "mixfon:reset:" + uid


def digest(account, code):
    # Bind the code to the current credential and privilege level.
    return hashlib.sha256((account["password_hash"] + account["role"] + code).encode()).hexdigest()


@contextmanager
def recovery_database():
    try:
        with database() as q:
            yield q
    except redis.RedisError as exc:
        raise HTTPException(503, "Восстановление временно недоступно. Попробуйте позже") from exc


def find_account(q, email):
    return q("""SELECT id,role,password_hash FROM users WHERE email=? AND role!='superuser'
                AND NOT EXISTS (SELECT 1 FROM account_restrictions WHERE user_id=users.id)""", email)


def routes(moderator):
    router = APIRouter(prefix="/api")

    @router.post("/auth/forgot")
    def request_code(data: Email):
        with recovery_database() as q:
            accounts = find_account(q, data.email)
            # Use the same Redis operation for unknown emails, including during outages.
            uid = accounts[0]["id"] if accounts else "unknown"
            remaining = cache.ttl(code_key(uid))
            if accounts and remaining <= CODE_TTL - 60:
                q("""INSERT INTO reset_requests (id,user_id,created_at) VALUES (?,?,?)
                     ON CONFLICT (user_id) DO NOTHING""", secrets.token_hex(16), uid, int(time.time()))
        return {"message": "Если аккаунт доступен, администратор отправит код на указанную почту."}

    @router.get("/admin/recovery")
    def requests(response: Response, user=Depends(moderator)):
        response.headers["Cache-Control"] = "no-store"
        with database() as q:
            return q("""SELECT r.id,r.created_at,u.name,u.email FROM reset_requests r
                        JOIN users u ON u.id=r.user_id WHERE (u.role='user' OR (u.role='admin' AND ?))
                        AND NOT EXISTS (SELECT 1 FROM account_restrictions WHERE user_id=u.id)
                        ORDER BY r.created_at""", user["role"] == "superuser")

    @router.post("/admin/recovery/{key}/issue")
    def issue(key: str, response: Response, user=Depends(moderator)):
        response.headers["Cache-Control"] = "no-store"
        with recovery_database() as q:
            # Only one staff member can claim a request. Redis errors roll back the claim.
            claimed = q("DELETE FROM reset_requests WHERE id=? RETURNING user_id", key)
            if not claimed:
                raise HTTPException(409, "Заявка уже обработана. Обновите список")
            uid = claimed[0]["user_id"]
            rows = q("""SELECT name,email,role,password_hash FROM users WHERE id=?
                        AND (role='user' OR (role='admin' AND ?))
                        AND NOT EXISTS (SELECT 1 FROM account_restrictions WHERE user_id=users.id)""",
                     uid, user["role"] == "superuser")
            if not rows:
                raise HTTPException(403, "Аккаунт недоступен")
            account = rows[0]
            code = f"{secrets.randbelow(100_000_000):08d}"
            audit(q, user, "Выдан код восстановления", account["name"])
            with cache.pipeline() as pipe:
                pipe.hset(code_key(uid), mapping={"digest": digest(account, code), "attempts": ATTEMPTS})
                pipe.expire(code_key(uid), CODE_TTL)
                pipe.execute()
            return dict(email=account["email"], code=code, expires_at=int(time.time()) + CODE_TTL)

    @router.post("/auth/reset")
    def reset(data: Reset):
        with recovery_database() as q:
            accounts = find_account(q, data.email)
            uid = accounts[0]["id"] if accounts else "unknown"
            candidate = digest(accounts[0], data.code) if accounts else ""
            if not cache.eval(VERIFY, 1, code_key(uid), candidate) or not accounts:
                raise HTTPException(400, "Код неверен или истёк. После пяти ошибок запросите новый код")
            account = accounts[0]
            if not q("""UPDATE users SET password_hash=? WHERE id=? AND role=? AND password_hash=?
                        AND NOT EXISTS (SELECT 1 FROM account_restrictions WHERE user_id=users.id)
                        RETURNING id""", password_hash(data.password), uid, account["role"], account["password_hash"]):
                raise HTTPException(409, "Аккаунт изменился. Запросите новый код")
            q("DELETE FROM sessions WHERE user_id=?", uid)
            q("DELETE FROM reset_requests WHERE user_id=?", uid)

    return router

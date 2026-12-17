#!/bin/sh
# Local development with SQLite. Docker and the S3 service are optional.
set -eu
cd "$(dirname "$0")"
unset DATABASE_URL STORAGE_ADDR
if [ -z "${ADMIN_PASSWORD:-}" ] && [ -f .env ]; then
    ADMIN_PASSWORD=$(sed -n 's/^ADMIN_PASSWORD=//p' .env | head -n 1)
    export ADMIN_PASSWORD
fi
if [ -x .venv/bin/python ] && .venv/bin/python -c 'import fastapi, uvicorn, redis, email_validator' 2>/dev/null; then
    python=.venv/bin/python
elif python3 -c 'import fastapi, uvicorn, redis, email_validator' 2>/dev/null; then
    python=python3
else
    [ -x .venv/bin/python ] || python3 -m venv .venv
    python=.venv/bin/python
    "$python" -m pip install 'fastapi>=0.115,<1' 'uvicorn>=0.32,<1' 'redis>=5,<8' 'email-validator>=2,<3'
fi
exec "$python" -m uvicorn app:app --host 127.0.0.1 --port 8000

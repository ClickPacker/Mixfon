-- Общая схема PostgreSQL и локальной SQLite. Идентификаторы генерирует приложение.
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin','superuser'))
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS media (
    id TEXT PRIMARY KEY,
    owner_id TEXT REFERENCES users(id),
    title TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('music','sound','video')),
    object_key TEXT UNIQUE NOT NULL,
    mime TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected'))
);

CREATE TABLE IF NOT EXISTS media_tags (
    media_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    PRIMARY KEY (media_id, tag)
);

CREATE TABLE IF NOT EXISTS playlists (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    public BOOLEAN NOT NULL DEFAULT FALSE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    revision INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS layers (
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    media_id TEXT NOT NULL REFERENCES media(id),
    position INTEGER NOT NULL CHECK (position >= 0),
    volume INTEGER NOT NULL CHECK (volume BETWEEN 0 AND 100),
    PRIMARY KEY (playlist_id, media_id),
    UNIQUE (playlist_id, position)
);

CREATE INDEX IF NOT EXISTS playlists_owner ON playlists(owner_id);
CREATE INDEX IF NOT EXISTS media_owner ON media(owner_id);

CREATE TABLE IF NOT EXISTS favorites (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, playlist_id)
);
CREATE INDEX IF NOT EXISTS favorites_playlist ON favorites(playlist_id);

CREATE TABLE IF NOT EXISTS account_restrictions (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    state TEXT NOT NULL CHECK (state IN ('blocked','archived'))
);

CREATE TABLE IF NOT EXISTS site_settings (
    name TEXT PRIMARY KEY CHECK (name IN ('registration','uploads')),
    enabled BOOLEAN NOT NULL
);

CREATE TABLE IF NOT EXISTS moderation_notes (
    resource TEXT NOT NULL CHECK (resource IN ('media','playlists')),
    target_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    PRIMARY KEY (resource, target_id)
);

CREATE TABLE IF NOT EXISTS admin_log (
    id TEXT PRIMARY KEY,
    created_at BIGINT NOT NULL,
    actor_id TEXT NOT NULL REFERENCES users(id),
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    detail TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_log_date ON admin_log(created_at);

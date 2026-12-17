-- Общая схема PostgreSQL и локальной SQLite. Идентификаторы генерирует приложение.
CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(32) PRIMARY KEY,
    name VARCHAR(32) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    email VARCHAR(254),
    role VARCHAR(9) NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin','superuser'))
);

CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email);

CREATE TABLE IF NOT EXISTS reset_requests (
    id VARCHAR(32) PRIMARY KEY,
    user_id VARCHAR(32) UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash VARCHAR(64) PRIMARY KEY,
    user_id VARCHAR(32) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS media (
    id VARCHAR(32) PRIMARY KEY,
    owner_id VARCHAR(32) REFERENCES users(id),
    title VARCHAR(80) NOT NULL,
    kind VARCHAR(5) NOT NULL CHECK (kind IN ('music','sound','video')),
    object_key VARCHAR(255) UNIQUE NOT NULL,
    mime VARCHAR(100) NOT NULL,
    status VARCHAR(8) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected'))
);

CREATE TABLE IF NOT EXISTS media_tags (
    media_id VARCHAR(32) NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    tag VARCHAR(32) NOT NULL,
    PRIMARY KEY (media_id, tag)
);

CREATE TABLE IF NOT EXISTS playlists (
    id VARCHAR(32) PRIMARY KEY,
    owner_id VARCHAR(32) NOT NULL REFERENCES users(id),
    title VARCHAR(80) NOT NULL,
    public BOOLEAN NOT NULL DEFAULT FALSE,
    status VARCHAR(8) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    revision INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS layers (
    playlist_id VARCHAR(32) NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    media_id VARCHAR(32) NOT NULL REFERENCES media(id),
    position INTEGER NOT NULL CHECK (position >= 0),
    volume INTEGER NOT NULL CHECK (volume BETWEEN 0 AND 100),
    video_seconds INTEGER CHECK (video_seconds BETWEEN 1 AND 86400),
    PRIMARY KEY (playlist_id, media_id),
    UNIQUE (playlist_id, position)
);

CREATE INDEX IF NOT EXISTS playlists_owner ON playlists(owner_id);
CREATE INDEX IF NOT EXISTS media_owner ON media(owner_id);

CREATE TABLE IF NOT EXISTS favorites (
    user_id VARCHAR(32) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    playlist_id VARCHAR(32) NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, playlist_id)
);
CREATE INDEX IF NOT EXISTS favorites_playlist ON favorites(playlist_id);

CREATE TABLE IF NOT EXISTS account_restrictions (
    user_id VARCHAR(32) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    state VARCHAR(8) NOT NULL CHECK (state IN ('blocked','archived'))
);

CREATE TABLE IF NOT EXISTS site_settings (
    name VARCHAR(12) PRIMARY KEY CHECK (name IN ('registration','uploads')),
    enabled BOOLEAN NOT NULL,
    updated_by VARCHAR(32) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS moderation_notes (
    id VARCHAR(42) NOT NULL PRIMARY KEY,
    media_id VARCHAR(32) UNIQUE REFERENCES media(id) ON DELETE CASCADE,
    playlist_id VARCHAR(32) UNIQUE REFERENCES playlists(id) ON DELETE CASCADE,
    reason TEXT NOT NULL CHECK (length(reason) <= 400),
    CHECK ((media_id IS NULL) <> (playlist_id IS NULL))
);

CREATE TABLE IF NOT EXISTS admin_log (
    id VARCHAR(32) PRIMARY KEY,
    created_at BIGINT NOT NULL,
    actor_id VARCHAR(32) NOT NULL REFERENCES users(id),
    action VARCHAR(64) NOT NULL,
    target VARCHAR(80) NOT NULL,
    detail TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_log_date ON admin_log(created_at);

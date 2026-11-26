# winget install SQLite.SQLite

New-Item -ItemType Directory -Force -Path "data" | Out-Null

$sql = @"
CREATE TABLE IF NOT EXISTS lessons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topic TEXT NOT NULL,
    summary TEXT NOT NULL,
    content TEXT NOT NULL,
    source_urls TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
"@

$sql | sqlite3 data/lessons.db

# Checking content 
sqlite3 -header -column data/lessons.db "SELECT id, topic, summary, created_at FROM lessons;"

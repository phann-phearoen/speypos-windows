CREATE TABLE IF NOT EXISTS subscription_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  snapshot_json TEXT,
  store_id TEXT,
  install_id TEXT NOT NULL,
  first_launch_at TEXT NOT NULL,
  latest_trusted_time TEXT,
  last_checked_at TEXT,
  last_check_error TEXT,
  retry_at TEXT,
  failure_count INTEGER NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
  last_access_state TEXT,
  anchor_server_time TEXT,
  anchor_boot_id TEXT,
  anchor_uptime_seconds REAL,
  ignored_business_record_time TEXT,
  check_clock_offset_ms INTEGER,
  updated_at TEXT NOT NULL
);

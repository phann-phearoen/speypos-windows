# Data Maintenance & Automatic Deletion

SpeyPOS Local includes an automatic maintenance service to ensure optimal performance and manage local storage limits.

## Monthly Automatic Deletion

The system checks for scheduled cleanup at startup to keep the local database lean and responsive.

### Behavior Summary
- **Frequency:** At startup when at least 30 days have passed since the last successful cleanup (by default).
- **Retention Policy:** 
    - Orders and empty shifts older than **30 days** are eligible for deletion by default.
    - Admins can choose **30 days**, **60 days**, **120 days**, or a custom positive whole number of days under **Settings > Data Retention**.
    - Custom values must be safe integers (at most 9,007,199,254,740,991).
    - Saving does not delete data or change the cleanup schedule. The policy applies on the next scheduled cleanup at startup, without requiring a reboot to load the setting.
    - Increasing retention cannot restore previously deleted data.
- **Safety Protocol:**
    - Before deleting any order, the system attempts a final cloud sync if the order hasn't been synced yet.
    - If the sync attempt fails, the data is **still deleted** to prioritize local system health and disk space.
- **Scope of Deletion:**
    - **Orders:** All order data (items, payments, customizations) older than the configured retention period.
    - **Shifts:** Closed shift records with no remaining orders and an end time older than the configured retention period. Open shifts are kept.
    - **Logs:** Daily log files older than 30 days are permanently deleted.
    - **Outbox:** Successfully processed or permanently failed outbox events older than 30 days.

### Database Optimization (VACUUM)
After data is purged, the system executes a SQLite `VACUUM` command. This process:
1. Rebuilds the database file.
2. Reclaims unused disk space.
3. Defragments the file for faster access.

*Note: During the VACUUM process, the database may be briefly locked.*

## Internal Configuration
- `maintenance.retention_days`: Number of days to retain orders and empty shifts, default `30`. Persisted as a numeric System setting and exposed in Settings.

These settings remain internal and are not exposed to the user interface:
- `maintenance.last_run_at`: Timestamp of the last maintenance cycle.
- `maintenance.retention_interval_days`: Default is `30`.

## Implementation Details
The maintenance logic is located in `src/services/maintenance.service.js` and is triggered during system initialization via `src/system/lifecycle.js`.

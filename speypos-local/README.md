# SpeyPOS

SpeyPOS is a local, offline-first POS (Point of Sale) backend service designed for coffee shops. It runs directly on a Windows 10 POS machine, ensuring that core business operations continue even without an internet connection.

## Core Principles

- **Offline-First**: The system is designed to work completely offline. Internet is only required for cloud sync, which runs in background mini-batches and on final shift-close flush. The local SQLite database is the absolute source of truth.
- **POS-Grade Reliability**: Built to be resilient. It can recover from crashes and power loss without losing confirmed orders. All critical data is written to disk before any external action (like printing a receipt) is taken.
- **Windows Target**: While developed on macOS, the primary deployment target is a standard Windows 10 x64 machine. All filesystem and hardware interactions are designed with Windows compatibility in mind.

## Development vs. Production

### Production Environment (Windows 10)

- The service runs as a background process.
- It interacts with a local SQLite database file.
- It connects to a physical receipt printer.
- Data is synced to a cloud backend in background mini-batches during an active shift, with a final flush at shift close.

### Development Environment (macOS / Windows)

- Run the service using `npm run dev` for automatic restarts on file changes.
- Environment variables are loaded from a `.env` file (not committed to git).
- Printer output can be mocked to log to the console instead of a physical device.

## Getting Started

1.  **Install Node.js**: Make sure you have Node.js version 18. Use `nvm` or `nvs` for easy version management.

    ```sh
    nvm use
    ```

    The backend depends on `better-sqlite3`, so running it under Node 18 avoids native module version mismatches. If you hit `ERR_DLOPEN_FAILED`, switch the shell to Node 18 and reinstall dependencies if needed.

2.  **Install Dependencies**:

    ```sh
    npm install
    ```

3.  **Configure Environment**:
    Create a `.env` file in the root directory. See `src/config/env.js` for required variables.
    Example `.env`:

    ```env
    # Server
    PORT=8080

    # Database
    DB_PATH=./database/pos.sqlite

    # Printer
    # Shared Windows printer path (recommended; printer shared as "XP80"):
    # PRINTER_NAME="\\localhost\XP80"
    # Or a Windows printer name, which also requires PRINTER_DRIVER:
    PRINTER_NAME="POS-80C" # Example for a real printer on Windows
    # For development, you can use a special value like "CONSOLE"
    # PRINTER_NAME="CONSOLE"

    # Telegram Notifications (Optional)
    TELEGRAM_BOT_TOKEN="your_bot_token_here"
    TELEGRAM_CHAT_ID="your_chat_id_here"

    # Cloud Sync Mini-Batch
    # Optional. Defaults to 20 when omitted.
    # Valid range: 1..200
    SYNC_MINI_BATCH_SIZE=20
    ```

4.  **Run the application**:
    ```sh
    npm start
    ```

## Stress-test fixture

Use Node 18 and **stop the backend/nodemon first**. This creates a fresh database
with the application migrations, validates it, then replaces the configured
`DB_PATH` only when `--replace` is supplied:

```sh
nvm use 18
npm run db:stress -- --replace
npm run db:stress:verify
npm run dev
```

The fixture contains exactly **60,000 finalized orders** across **120 consecutive
store-local business days**, including today: **500 orders/day**, two shifts/day,
250 orders/shift. The previous 119 days are closed in both `BusinessDay` and
`DayClose`; today's first shift is closed and its second shift remains open.
Today's order timestamps are compressed into elapsed time, never into the future.
Historical shifts span 07:00-14:00 and 14:00-21:00 in `Asia/Phnom_Penh`.

The menu suite has 80 items, eight categories, three cup sizes, four customization
groups with 14 options, two topping groups with six options, and item/category
mappings. Orders have one to three lines, varied quantities and modifiers, cash/QR
payments, and 2% paid-then-voided orders. All monetary values are USD cents.

Retention is set to **120 days**. Printing, Telegram and cloud sync are disabled;
historical orders are marked delivered. The last 30 business days include 45,000
succeeded per-order outbox events, with no pending backlog. Maintenance's last-run
timestamp is initialized to the fixture anchor to avoid immediate startup pruning.
No application indexes, query optimizations or planner statistics are added.

The default random seed is fixed. For reproducible data and timestamps, pass both
`--seed=20261117` and `--as-of=2026-11-17T10:30:00+07:00`. Use a current anchor for
interactive POS testing: the application's real clock must agree with the open
business day. Anchors must be at least one second after store-local midnight.
`--db=data/stress-pos.db` selects a separate output instead of the configured DB.

The generator prints a randomly generated synthetic admin password and writes
noncredential metadata to `<database>.stress.json`, including counts and sample
shift/order/menu IDs for later benchmark requests. Credentials are not saved to
that metadata file. Verification is read-only and expects the untouched fixture;
new orders or closing the fixture's day intentionally cause it to fail. Reseed
before comparing benchmark runs. Existing browser sessions may need a reload;
sign in as `Benchmark Admin` using the newly generated password.

```sh
npm run test:stress-seed
```

## Project Structure

The project is organized into clear modules with distinct responsibilities:

- `src/index.js`: Main application entrypoint.
- `src/config/`: Environment and path configuration.
- `src/server/`: Localhost HTTP server for the POS frontend to communicate with.
- `src/storage/`: Database initialization, migrations, and data repositories.
- `src/printer/`: Service for connecting to and printing receipts.
- `src/sync/`: Manages the queue and transmission of data to the cloud backend.
- `src/system/`: Handles application lifecycle events like startup, shutdown, and crash recovery.
- `src/utils/`: Shared utilities like logging.
- `docs/`: Architectural and data flow documentation.

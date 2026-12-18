# Known Issues & Fallbacks

- `redis-server` is not yet installed/running on the host (no passwordless `sudo` in automated shell); run `sudo bash scripts/dev-setup.sh` to install `redis-server` and configure PostgreSQL user/database.
- `~/exam-analytics` was not found at `/home/soundar/exam-analytics` during initial workspace inspection; will verify or create compatible analytics warehouse structure in M3.
- Host machine has JRE (`java`) installed without JDK (`javac`), so local Java compilation returns `Compilation Error` until `default-jdk` is installed.

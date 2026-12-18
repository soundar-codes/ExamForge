#!/usr/bin/env bash
set -euo pipefail

echo "=== Exam Platform Dev Setup (Ubuntu 26.04) ==="

if ! command -v psql >/dev/null 2>&1 || ! command -v redis-server >/dev/null 2>&1 || ! command -v bwrap >/dev/null 2>&1; then
  echo "Installing postgresql, redis-server, bubblewrap..."
  sudo apt-get update
  sudo apt-get install -y postgresql redis-server bubblewrap
fi

sudo systemctl enable --now postgresql
sudo systemctl enable --now redis-server

echo "Configuring PostgreSQL user and database..."
sudo -u postgres psql -tc "SELECT 1 FROM pg_roles WHERE rolname='exam_user'" | grep -q 1 || \
  sudo -u postgres psql -c "CREATE USER exam_user WITH PASSWORD 'exam_pass' CREATEDB;"

sudo -u postgres psql -tc "SELECT 1 FROM pg_roles WHERE rolname='exam_analytics'" | grep -q 1 || \
  sudo -u postgres psql -c "CREATE USER exam_analytics WITH PASSWORD 'exam_analytics_pass';"

sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='exam_platform'" | grep -q 1 || \
  sudo -u postgres psql -c "CREATE DATABASE exam_platform OWNER exam_user;"

sudo -u postgres psql -d exam_platform -c "GRANT ALL PRIVILEGES ON DATABASE exam_platform TO exam_user;"

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example"
fi

echo "Setup complete! Next steps:"
echo "  pnpm install"
echo "  pnpm db:push"
echo "  pnpm db:seed"
echo "  pnpm dev:web"

#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Cài HOLO Bakery lên VPS Ubuntu/Debian (Docker + Caddy HTTPS). Chạy bằng quyền root:
#   curl -fsSL https://raw.githubusercontent.com/sondv18/holo_bakery/main/deploy/install.sh -o install.sh
#   sudo bash install.sh
# Chạy lại lệnh này bất cứ lúc nào để cập nhật lên bản mới (dữ liệu và .env được giữ nguyên).
set -euo pipefail

# Bản 0.1.0–0.1.1 cài vào /opt/holo-eat (tên thư mục cũ): máy đã cài thì cập nhật tại chỗ
if [ -z "${BK_INSTALL_DIR:-}" ] && [ ! -d /opt/holo-bakery ] && grep -qs '^BK_DOMAIN=' /opt/holo-eat/.env; then
  BK_INSTALL_DIR=/opt/holo-eat
fi
DIR=${BK_INSTALL_DIR:-/opt/holo-bakery}
RAW=${BK_RAW_URL:-https://raw.githubusercontent.com/sondv18/holo_bakery/main/deploy}

if [ "$(id -u)" -ne 0 ]; then echo "Hãy chạy bằng quyền root: sudo bash install.sh"; exit 1; fi

if ! command -v docker >/dev/null 2>&1; then
  echo ">> Cài Docker..."
  curl -fsSL https://get.docker.com | sh
fi

mkdir -p "$DIR" && cd "$DIR"
if [ ! -f .env ]; then
  DOMAIN=${BK_DOMAIN:-}
  if [ -z "$DOMAIN" ]; then
    read -rp "Tên miền cho HOLO Bakery (đã trỏ bản ghi A về IP máy này), vd. quan.example.vn: " DOMAIN
  fi
  DOMAIN=$(echo "$DOMAIN" | sed -E 's#^https?://##; s#/.*$##' | tr 'A-Z' 'a-z')
  [ -n "$DOMAIN" ] || { echo "Chưa nhập tên miền"; exit 1; }
  SECRET=$(head -c 32 /dev/urandom | base64 | tr -d '\n/+=')
  umask 077
  printf 'BK_DOMAIN=%s\nBK_SECRET=%s\nBK_VERSION=latest\nBK_BACKUP_KEEP=14\nTZ=Asia/Ho_Chi_Minh\n' "$DOMAIN" "$SECRET" > .env
  umask 022
  echo ">> Đã tạo $DIR/.env. Hãy chép BK_SECRET trong file này ra nơi an toàn: mất nó thì không giải mã được các thông tin bí mật đã lưu."
fi
curl -fsSL "$RAW/docker-compose.yml" -o docker-compose.yml
curl -fsSL "$RAW/Caddyfile" -o Caddyfile
curl -fsSL "$RAW/backup-now.sh" -o backup-now.sh && chmod +x backup-now.sh
mkdir -p data backup caddy-data caddy-config
chown -R 1000:1000 data backup   # tiến trình chạy bằng user 'node' (uid 1000) trong container

docker compose pull
docker compose up -d

DOMAIN=$(grep '^BK_DOMAIN=' .env | cut -d= -f2)
echo
echo "Đang khởi động. Sau khoảng 1 phút mở: https://$DOMAIN"
# Đợi máy chủ chạy xong (đã ghi mã khởi tạo nếu chưa có tài khoản chủ)
for _ in $(seq 1 45); do
  docker compose logs app 2>/dev/null | grep -q 'lắng nghe' && break
  sleep 2
done
T=$(cat data/setup-token.txt 2>/dev/null || true)
if [ -n "$T" ]; then
  echo "Mã khởi tạo lần đầu: $T"
  echo "(Xem lại: cat $DIR/data/setup-token.txt — file tự xóa sau khi tạo tài khoản chủ)"
fi

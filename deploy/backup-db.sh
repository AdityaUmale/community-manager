#!/usr/bin/env bash
#
# Nightly Postgres backup. Plain shell on purpose (pattern from Graspnote):
# it has to keep working on the day the app itself is broken.
#
# Settings come from /etc/cm/backup.env when it exists, so a run by hand behaves
# like the timer's. Keeps KEEP_LOCAL dumps in BACKUP_DIR (the encrypted volume in
# production). With BACKUP_AGE_RECIPIENT set, an age-encrypted copy of each dump
# also goes to BACKUP_ENCRYPTED_DIR on the root disk, which the host's whole-server
# backups carry off the box; only the private key, kept off the server, opens it.
set -euo pipefail

if [[ -r /etc/cm/backup.env ]]; then set -a; . /etc/cm/backup.env; set +a; fi

BACKUP_DIR=${BACKUP_DIR:-/var/backups/cm}
KEEP_LOCAL=${KEEP_LOCAL:-7}
CONTAINER=${CONTAINER:-cm-postgres}

log() { printf '{"scope":"backup","at":"%s","msg":"%s"}\n' "$(date -u +%FT%TZ)" "$1"; }
keep_newest() { ls -1t "$1"/cm-*."$2" 2>/dev/null | tail -n +$((KEEP_LOCAL + 1)) | xargs -r rm --; }

# Never write a plain dump anywhere but the device it is meant for.
if [[ -n "${BACKUP_REQUIRE_MOUNT:-}" ]]; then
  source_device=$(findmnt -n -o SOURCE --target "$BACKUP_DIR" 2>/dev/null || true)
  if [[ "$source_device" != "$BACKUP_REQUIRE_MOUNT" ]]; then
    log "refusing to run: $BACKUP_DIR is on '${source_device:-nothing}', not $BACKUP_REQUIRE_MOUNT"
    exit 1
  fi
fi

mkdir -p "$BACKUP_DIR"
file="$BACKUP_DIR/cm-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker exec "$CONTAINER" pg_dump -U cm -d cm -Fc > "$file.partial"
mv "$file.partial" "$file"
log "dumped $(du -h "$file" | cut -f1) to $file"

if [[ -n "${BACKUP_AGE_RECIPIENT:-}" ]]; then
  encrypted_dir=${BACKUP_ENCRYPTED_DIR:?BACKUP_ENCRYPTED_DIR must be set with BACKUP_AGE_RECIPIENT}
  mkdir -p "$encrypted_dir"
  chmod 700 "$encrypted_dir"
  copy="$encrypted_dir/$(basename "$file").age"
  age -r "$BACKUP_AGE_RECIPIENT" -o "$copy.partial" "$file"
  mv "$copy.partial" "$copy"
  log "encrypted copy at $copy"

  # What a rebuilt server needs besides the database: secrets, config, the volume's key and header.
  if [[ -n "${BACKUP_BUNDLE_FILES:-}" ]]; then
    bundle="$encrypted_dir/cm-config.tar.age"
    # shellcheck disable=SC2086
    tar --ignore-failed-read -cf - $BACKUP_BUNDLE_FILES 2>/dev/null | age -r "$BACKUP_AGE_RECIPIENT" -o "$bundle.partial"
    mv "$bundle.partial" "$bundle"
    log "encrypted config bundle at $bundle"
  fi
  keep_newest "$encrypted_dir" dump.age
fi

keep_newest "$BACKUP_DIR" dump
log "kept the newest $KEEP_LOCAL dumps"

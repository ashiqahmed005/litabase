# Sourced by start.sh under the installation lock with a private umask.
tool() {
  compose run -T --rm --no-deps --pull never backend node src/db/recovery.js "$1"
}
database() {
  compose exec -T postgres "$@"
}
dump="$state/lock/dump"
case "$1" in
  check)
    tool check
    ;;
  backup)
    archive=${2:?Specify a new archive filename}
    tool check
    database pg_dump -U litabase -d litabase -Fc --no-owner --no-acl > "$dump"
    # No overwrite. A failed encryption cannot replace an existing backup.
    (set -C; tool seal < "$dump" > "$archive")
    echo 'Backup written. Store keys.env separately and retain the matching release bundle.'
    ;;
  restore)
    archive=${2:?Specify a trusted archive filename}
    volumes=$(docker volume ls --format '{{.Name}}')
    if [ -e "$state/initialized" ] || [ -e "$state/restore-pending" ] ||
       printf '%s\n' "$volumes" | grep -Fxq "${project}_metadata"; then
      echo 'Restore requires a new Compose project and an empty volume.' >&2
      exit 1
    fi
    docker load -i images.tar
    tool open < "$archive" > "$dump"
    touch "$state/restore-pending"
    compose up -d --wait --wait-timeout 120 --pull never --no-build postgres
    database pg_restore -U litabase -d litabase --single-transaction --exit-on-error --no-owner --no-acl < "$dump"
    database psql -X -U litabase -d litabase -v ON_ERROR_STOP=1 -c \
      'BEGIN; UPDATE schedules SET is_active=false; UPDATE users SET session_version=session_version+1; DELETE FROM invitations; COMMIT;'
    tool check
    mv "$state/restore-pending" "$state/initialized"
    echo 'Restored with schedules disabled and sessions invalidated. Run sh start.sh after checking counts.'
    ;;
esac

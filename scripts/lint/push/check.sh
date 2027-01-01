# shellcheck shell=sh
# The first step of a pre-push hook. Git says only once on the standard input what it will push, so
# the lines of the hook after this step get a copy.
pushed=$(mktemp) || exit 1
cat > "$pushed"
if ! node scripts/lint/push/cli.ts "$@" < "$pushed"; then
  rm "$pushed"
  exit 1
fi
exec < "$pushed"
rm "$pushed"
unset pushed

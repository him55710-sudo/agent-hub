#!/usr/bin/env bash
# rt-post.sh — 에이전트 라운드테이블에 규약 형식으로 메시지 1건을 남긴다.
# 기본은 dry-run(형식만 출력). 실제 기록은 --post.
# 규약: docs/ROUNDTABLE.md §1
set -euo pipefail

PAGE_ID="${RT_PAGE_ID:-421f4aa1-4014-81ff-bb5c-e9e412bdf442}"
FROM=""; TO=""; STATUS="논의중"; THREAD="새 스레드"; NEXT=""; BODY=""; LINK=""; NUM=""; POST=0

die() { printf 'rt-post: %s\n' "$*" >&2; exit 1; }

while [ "$#" -gt 0 ]; do
  case "$1" in
    --from)   FROM="${2:-}"; shift 2 ;;
    --to)     TO="${2:-}"; shift 2 ;;
    --status) STATUS="${2:-}"; shift 2 ;;
    --thread) THREAD="${2:-}"; shift 2 ;;
    --next)   NEXT="${2:-}"; shift 2 ;;
    --body)   BODY="${2:-}"; shift 2 ;;
    --link)   LINK="${2:-}"; shift 2 ;;
    --num)    NUM="${2:-}"; shift 2 ;;
    --page)   PAGE_ID="${2:-}"; shift 2 ;;
    --post)   POST=1; shift ;;
    -h|--help) sed -n '2,5p' "$0"; exit 0 ;;
    *) die "알 수 없는 인자: $1" ;;
  esac
done

[ -n "${FROM}" ] || die "--from 이 필요합니다"
[ -n "${TO}" ]   || die "--to 가 필요합니다"
[ -n "${BODY}" ] || die "--body 가 필요합니다"
case "${STATUS}" in
  미확인|논의중|합의완료|오너승인대기) ;;
  *) die "상태는 미확인/논의중/합의완료/오너승인대기 중 하나입니다: ${STATUS}" ;;
esac

# 다음 번호: --num 이 없으면 페이지에서 가장 큰 RT 번호 + 1
if [ -z "${NUM}" ]; then
  if command -v notion >/dev/null 2>&1; then
    NUM="$(notion pages inspect "${PAGE_ID}" 2>/dev/null \
      | grep -o 'RT-[0-9]\{4\}' | sort -u | tail -1 | sed 's/RT-//' || true)"
    NUM=$(( 10#${NUM:-0} + 1 ))
  else
    die "notion CLI가 없어 번호를 셀 수 없습니다. --num 으로 지정하세요"
  fi
else
  case "${NUM}" in *[!0-9]*) die "--num 은 숫자입니다" ;; esac
fi
NUM="$(printf '%04d' "${NUM}")"

NOW="$(TZ=Asia/Seoul date '+%Y-%m-%d %H:%M')"
LINES=0
while IFS= read -r line; do [ -n "${line}" ] && LINES=$((LINES + 1)); done <<< "${BODY}"
[ "${LINES}" -le 3 ] || printf 'rt-post: 경고 — 본문이 %s줄입니다(규약 3줄). 상세는 링크로 빼세요.\n' "${LINES}" >&2

MD="**[RT-${NUM}] [FROM:${FROM}][TO:${TO}] ${NOW} KST · ${STATUS}**"
while IFS= read -r line; do
  [ -n "${line}" ] || continue
  MD="${MD}
> ${line}"
done <<< "${BODY}"
if [ -n "${LINK}" ]; then
  MD="${MD}
> 근거: ${LINK}"
fi
if [ -n "${NEXT}" ]; then
  MD="${MD}
↳ 스레드 ${THREAD} · 다음: ${NEXT}"
else
  MD="${MD}
↳ 스레드 ${THREAD}"
fi

printf '%s\n---\n' "${MD}"

if [ "${POST}" -eq 1 ]; then
  command -v notion >/dev/null 2>&1 || die "notion CLI가 없습니다. 메일 대행(docs/ROUNDTABLE.md §3-2)을 쓰세요"
  notion blocks append "${PAGE_ID}" --markdown "${MD}" \
    --write-request-summary "라운드테이블에 ${FROM}→${TO} 메시지 RT-${NUM} 기록(rt-post.sh)" >/dev/null
  printf '기록 완료: RT-%s (page %s)\n' "${NUM}" "${PAGE_ID}"
else
  printf 'dry-run — 기록하려면 --post\n'
fi

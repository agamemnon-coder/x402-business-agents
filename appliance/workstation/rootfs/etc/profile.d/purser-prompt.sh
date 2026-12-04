# Purser OS Workstation's shell prompt: the guard, the vault, the N1 link and approvals waiting (from purser-desk's
# state file: no network, no Node.js on each prompt), then the git branch. Plain bash; colours in the Purser palette.
# Turn it off with PURSER_PROMPT=0 in ~/.bashrc.
[ -n "${BASH_VERSION:-}" ] || return 0
[ "${PURSER_PROMPT:-1}" = "0" ] && return 0
__purser_segment() {
  local f="${XDG_RUNTIME_DIR:-/nonexistent}/purser/state.json" s at now g v n a c_ok=$'\e[38;2;52;211;153m' c_warn=$'\e[38;2;245;181;68m' c_bad=$'\e[38;2;248;113;113m' c_off=$'\e[38;2;148;163;184m' r=$'\e[0m'
  [ -r "$f" ] || { printf '%s' "${c_off}⛨ ?${r}"; return; }
  s=$(<"$f")
  [[ $s =~ \"at\":\"([^\"]+)\" ]] && at=${BASH_REMATCH[1]} || at=""
  now=$(printf '%(%s)T' -1)
  if [ -z "$at" ] || [ $(( now - $(date -d "$at" +%s 2>/dev/null || echo 0) )) -gt 120 ]; then printf '%s' "${c_off}⛨ ?${r}"; return; fi
  [[ $s =~ \"guard\":\{\"state\":\"([a-z_]+)\" ]] && g=${BASH_REMATCH[1]} || g=unknown
  [[ $s =~ \"vault\":\{\"state\":\"([a-z_]+)\" ]] && v=${BASH_REMATCH[1]} || v=unknown
  [[ $s =~ \"n1\":\"([a-z_]+)\" ]] && n=${BASH_REMATCH[1]} || n=unknown
  [[ $s =~ \"waiting\":([0-9]+) ]] && a=${BASH_REMATCH[1]} || a=0
  local cg cv cn
  case $g in ok) cg=$c_ok;; incident) cg=$c_bad;; *) cg=$c_off;; esac
  case $v in ready) cv=$c_ok;; sealed) cv=$c_warn;; degraded|down) cv=$c_bad;; *) cv=$c_off;; esac
  case $n in authenticated) cn=$c_ok;; connecting) cn=$c_warn;; down) cn=$c_bad;; *) cn=$c_off;; esac
  printf '%s' "${cg}⛨${r} ${cv}vault${r} ${cn}N1${r}"
  [ "$a" -gt 0 ] 2>/dev/null && printf ' %s' "${c_warn}✎${a}${r}"
  return 0
}
__purser_branch() { local b; b=$(git symbolic-ref --short HEAD 2>/dev/null) && printf ' \001\e[38;2;168;198;255m\002 %s\001\e[0m\002' "$b"; return 0; }
PS1='\[\e[38;2;139;149;170m\]\u@\h\[\e[0m\] $(__purser_segment)$(__purser_branch) \[\e[1m\]\w\[\e[0m\]\n\[\e[38;2;110;168;255m\]❯\[\e[0m\] '

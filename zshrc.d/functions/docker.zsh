docker-list-tags() {
  i=0

  img="${1:-50}"
  max="${2:-50}"

  tags="[]"
  while [[ $? == 0 ]]; do
    i=$((i + 1))
    tags="$(curl -s "https://registry.hub.docker.com/v2/repositories/$img/tags/?page=$i" | jq -r --arg old_tags "$tags" '. + [."results"[]["name"]]')"
    if [[ "$(echo "$tags" | jq '. | length')" -ge "$max" ]]; then
      break
    fi
  done

  echo "$tags" | jq -r '. | @tsv' # todo actually we want to separate them at intervals
}

# docker() — adds `docker compose inspect <service>...`, which compose v2 does
# not ship. Services are resolved to their container(s) — running or not — and
# handed to `docker inspect`:
#
#   docker inspect $(docker compose ps -a -q <service>)
#
# Globals are forwarded: docker globals before `compose` (-c/--context, -H/--host,
# ...) and compose globals before `inspect` (-f/--file, -p/--project-name, ...).
# Arguments after `inspect` are `docker inspect` arguments, in any position:
#
#   docker compose inspect postgres
#   docker compose inspect -f '{{.State.Status}}' postgres
#   docker -c sumin compose -p test inspect db
#
# Anything that isn't `docker ... compose ... inspect` passes through untouched.
#
# docker() also adds --watch, --interval and --stats to `docker top` and
# `docker compose top`. Only long forms, because ps already owns -w and every
# other token after the container is ps's. `docker compose top` hardcodes empty
# ps arguments (compose v5.7.0, internal/inspect/top.go) and offers no flag to
# pass any, so its services are resolved to containers and rendered through
# `docker top`. With neither --watch nor --stats both commands pass straight
# through.
docker() {
  local -i topi=${argv[(i)top]} compi=${argv[(i)compose]}
  if (( topi <= $# )); then
    local -i shape=1 twatch=0 tstats=0 tpreflight=0 hdr=0 ti k tinterval_set=0 tfill=1 tf
    local tinterval=1 tctr='' a id svc rep
    local -a tpre pcpre ttail topts tcompose_tail t_ids t_meta out cand m frame

    if (( compi < topi )); then
      shape=2
      tpre=( "${(@)argv[1,compi-1]}" )
      pcpre=( "${(@)argv[compi+1,topi-1]}" )
    else
      tpre=( "${(@)argv[1,topi-1]}" )
    fi

    ttail=( "${(@)argv[topi+1,-1]}" )
    while (( ${#ttail} )); do
      a=$ttail[1]
      case $a in
      --watch) twatch=1; ttail=( "${(@)ttail[2,-1]}" ) ;;
      --stats) tstats=1; ttail=( "${(@)ttail[2,-1]}" ) ;;
      --interval=*)
        tinterval=${a#--interval=}
        tinterval_set=1
        ttail=( "${(@)ttail[2,-1]}" )
        ;;
      --interval)
        if (( ${#ttail} < 2 )); then
          print -u2 'docker top: --interval needs a value'
          return 2
        fi
        tinterval=$ttail[2]
        tinterval_set=1
        ttail=( "${(@)ttail[3,-1]}" )
        ;;
      -h|--help)
        # Real help first, then the flags only this shell knows about. Past the
        # container, -h stays ps's.
        if [[ -z $tctr ]]; then
          command docker "$@"
          printf '%s\n' \
            '' \
            'This shell also accepts, before or after the container:' \
            '  --watch          redraw until interrupted' \
            '  --interval N     seconds between redraws (default 1)' \
            '  --stats          container CPU and memory line above the table'
          return 0
        fi
        topts+=("$a")
        ttail=( "${(@)ttail[2,-1]}" )
        ;;
      -*)
        # An option before the container belongs to the CLI, not to ps, so hand
        # the command back untouched and let the real parser have its say.
        if (( shape == 2 )); then
          tcompose_tail+=("$a")
          ttail=( "${(@)ttail[2,-1]}" )
        elif [[ -z $tctr ]]; then
          break
        else
          topts+=("$a")
          ttail=( "${(@)ttail[2,-1]}" )
        fi
        ;;
      *)
        if (( shape == 2 )); then
          tcompose_tail+=("$a")
        elif [[ -z $tctr ]]; then
          tctr=$a
        else
          # Past the container everything is ps's, in its original order.
          topts+=("$a")
        fi
        ttail=( "${(@)ttail[2,-1]}" )
        ;;
      esac
    done

    # A bare --interval is stripped before passthrough, so say why it is
    # refused instead of letting the real CLI call it an unknown flag.
    if (( tinterval_set && !twatch && !tstats )); then
      print -u2 'docker top: --interval only applies with --watch or --stats'
      return 2
    fi

    if (( twatch || tstats )); then
      if [[ $tinterval != <-> || $tinterval -lt 1 ]]; then
        print -u2 "docker top: --interval needs a positive integer, got '$tinterval'"
        return 2
      fi
      if (( shape == 1 )) && [[ -z $tctr ]]; then
        print -u2 'docker top: --watch and --stats need a CONTAINER'
        return 2
      fi

      while true; do
        if (( shape == 2 )); then
          t_ids=( ${(f)"$(command docker "${tpre[@]}" compose "${pcpre[@]}" ps -a -q "${tcompose_tail[@]}" 2>/dev/null)"} )
          t_ids=( "${(@)t_ids:#}" )
          if (( ${#t_ids} )); then
            t_meta=( ${(f)"$(command docker "${tpre[@]}" inspect \
              --format '{{index .Config.Labels "com.docker.compose.service"}} {{index .Config.Labels "com.docker.compose.container-number"}}' \
              "${t_ids[@]}" 2>/dev/null)"} )
          else
            t_meta=()
          fi
        else
          t_ids=( "$tctr" )
        fi

        # Columns are whatever the image's ps supports, so pin them once up
        # front and fall back to a narrower format busybox still understands.
        if (( ! tpreflight && ${#t_ids} && (shape == 2 || ${#topts} == 0) )); then
          tpreflight=1
          for cand in "-eo pid,ppid,user,pcpu,pmem,etime,args" "-o pid,ppid,user,etime,args" "-ef"; do
            command docker "${tpre[@]}" top "${t_ids[1]}" ${=cand} >/dev/null 2>&1 || continue
            topts=( ${=cand} )
            break
          done
        fi

        if (( ${#t_ids} == 0 )); then
          print -u2 "docker compose top: no containers for project${tcompose_tail:+ matching ${tcompose_tail[*]}}"
        fi

        frame=()
        if (( tstats && ${#t_ids} )); then
          frame+=( ${(f)"$(command docker "${tpre[@]}" stats --no-stream \
            --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.PIDs}}' "${t_ids[@]}" 2>&1)"} )
          frame+=('')
        fi

        hdr=0
        for (( ti = 1; ti <= ${#t_ids}; ti++ )); do
          id=$t_ids[ti]
          if (( shape == 2 )); then
            m=( ${(s: :)t_meta[ti]} )
            svc=${m[1]:--}
            rep=${m[2]:--}
          fi
          out=( ${(f)"$(command docker "${tpre[@]}" top "$id" "${topts[@]}" 2>&1)"} )
          for (( k = 1; k <= ${#out}; k++ )); do
            if (( shape == 1 )); then
              frame+=("$out[k]")
            elif (( k == 1 )); then
              (( hdr )) && continue
              hdr=1
              frame+=("$(printf '%-14s %-3s %s' SERVICE '#' "$out[k]")")
            else
              frame+=("$(printf '%-14s %-3s %s' "$svc" "$rep" "$out[k]")")
            fi
          done
        done

        # Repaint in place: a full clear leaves a blank screen for a moment,
        # which reads as a flash. Home the cursor, wipe each line as it is
        # rewritten, and drop whatever the previous, longer frame left below.
        if (( twatch )) && [[ -t 1 ]]; then
          if (( tfill )); then
            printf '\033[H\033[2J'
            tfill=0
          else
            printf '\033[H'
          fi
          for (( tf = 1; tf <= ${#frame}; tf++ )); do
            printf '\033[K%s\n' "$frame[tf]"
          done
          printf '\033[J'
        else
          for (( tf = 1; tf <= ${#frame}; tf++ )); do
            print -r -- "$frame[tf]"
          done
        fi

        (( twatch )) || break
        sleep "$tinterval"
      done
      return
    fi
  fi

  local -i ci=${argv[(i)compose]} ii=${argv[(i)inspect]}
  if (( ci > $# || ii > $# || ii <= ci )); then
    command docker "$@"
    return
  fi

  local -a docker_pre=( "${(@)argv[1,ci-1]}" )
  local -a compose_pre=( "${(@)argv[ci+1,ii-1]}" )

  local -a inspect_opts services
  local a
  set -- "${(@)argv[ii+1,-1]}"
  while (( $# )); do
    a="$1"
    shift
    case $a in
    -f | --format | --type)
      inspect_opts+=("$a" "${1:-}")
      shift
      ;;
    -f=* | --format=* | --type=* | -s | --size)
      inspect_opts+=("$a")
      ;;
    -h | --help)
      command docker inspect --help | sed 's/docker inspect/docker compose inspect/g'
      return 0
      ;;
    -*)
      print -u2 "docker compose inspect: unknown option '$a'"
      print -u2 "$(command docker inspect --help | sed -n '1s/docker inspect/docker compose inspect/p')"
      return 2
      ;;
    *)
      services+=("$a")
      ;;
    esac
  done

  if (( ${#services} == 0 )); then
    print -u2 "$(command docker inspect --help | sed -n '1s/docker inspect/docker compose inspect/p')"
    return 2
  fi

  local -a ids
  local s
  for s in "${services[@]}"; do
    ids+=( "${(@f)$(command docker "${docker_pre[@]}" compose "${compose_pre[@]}" ps -a -q "$s" 2>/dev/null)}" )
  done
  ids=( "${(@)ids:#}" )
  if (( ${#ids} == 0 )); then
    print -u2 "docker compose inspect: no container for service(s): ${services[*]}"
    return 1
  fi

  command docker "${docker_pre[@]}" inspect "${inspect_opts[@]}" "${ids[@]}"
}

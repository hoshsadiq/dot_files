#!/usr/bin/env zsh
# zsh-appearance-control io script: appearance-dispatch runs it once per
# appearance change as `<script> <0|1>`, 1 for dark and 0 for light.
#
# A non-zero exit aborts the whole dispatch, so nothing here may fail: every
# step skips a tool that is not installed on this host. Only a malformed
# argument is fatal, because that is a caller bug rather than a tool missing.
#
# The zsh shebang is deliberate. Without -f it sources ~/.zshenv, so PATH and
# DOT_FILES are available even when launchd starts the dispatch.

emulate -L zsh

DOT_FILES=${DOT_FILES:-$HOME/dot_files}

case $1 in
  0 | 1) is_dark=$1 ;;
  *)
    print -u2 -- "usage: ${0:t} <0|1>"
    exit 2
    ;;
esac

if (( is_dark )); then
  theme=dark
else
  theme=light
fi

# delta picks light/dark default colours on its own but cannot choose a syntax
# theme per appearance (dandavison/delta#1976), so the included file is a
# symlink pointing at the matching Catppuccin gitconfig.
delta_dir=$DOT_FILES/config/git
delta_link=$delta_dir/delta.theme.gitconfig
delta_target=$delta_dir/delta.$theme.gitconfig
if [[ -f $delta_target && $(readlink -- $delta_link) != $delta_target ]]; then
  ln -sfn $delta_target $delta_link
  print -- "delta: $theme"
fi

# k9s only has skins, no appearance detection, and reads the skin at startup.
if (( $+commands[k9s] )) && [[ -d $DOT_FILES/config/k9s/skins ]]; then
  if (( is_dark )); then
    k9s_skin=catppuccin-mocha
  else
    k9s_skin=catppuccin-latte
  fi

  k9s_config=$(k9s info 2>/dev/null | sed -nE 's/^Config:[[:space:]]*//p' | head -1)
  if [[ -z $k9s_config ]]; then
    for candidate in \
      "$HOME/Library/Application Support/k9s/config.yaml" \
      "$HOME/.config/k9s/config.yaml" \
      "$HOME/.k9s/config.yaml"; do
      if [[ -f $candidate ]]; then
        k9s_config=$candidate
        break
      fi
    done
  fi
  # k9s writes this file on first run, so its absence just means "not yet".
  k9s_config=${k9s_config:-$HOME/Library/Application Support/k9s/config.yaml}
  k9s_skins=${k9s_config:h}/skins

  mkdir -p $k9s_skins
  for skin_file in $DOT_FILES/config/k9s/skins/*.yaml(N); do
    if [[ ! -e $k9s_skins/${skin_file:t} ]]; then
      ln -sfn $skin_file $k9s_skins/${skin_file:t}
    fi
  done

  if (( $+commands[jq] )); then
    current=$(jq --yaml-input -r '.k9s.ui.skin // ""' $k9s_config 2>/dev/null) || current=
    if [[ $current != $k9s_skin ]]; then
      tmp=$(mktemp)
      if jq --yaml-input --yaml-output \
        ".k9s = (.k9s // {}) | .k9s.ui = (.k9s.ui // {}) | .k9s.ui.skin = \"$k9s_skin\"" \
        $k9s_config >$tmp 2>/dev/null; then
        mv $tmp $k9s_config
        print -- "k9s: $k9s_skin"
      else
        rm -f $tmp
      fi
    fi
  fi
fi

# reviewr ships no light/dark detection (an upstream roadmap item) and its
# plugin config is not herdr's, so the theme name is written here. It re-reads
# the file on every refresh, so a running pane picks the change up. The names
# differ from k9s and herdr, which call the dark one "catppuccin" as well.
reviewr_config=$HOME/.config/herdr/plugins/config/persiyanov.reviewr/config.toml
if (( $+commands[herdr] )); then
  if (( is_dark )); then
    reviewr_theme=catppuccin
  else
    reviewr_theme=catppuccin-latte
  fi

  mkdir -p ${reviewr_config:h}
  # sed rather than grep on the config: it prints nothing and still succeeds
  # when the key is absent, which is the normal case for a fresh install.
  current=$(sed -nE 's/^theme[[:space:]]*=[[:space:]]*"?([^"]*)"?.*/\1/p' \
    $reviewr_config 2>/dev/null | head -1)
  if [[ $current != $reviewr_theme ]]; then
    tmp=$(mktemp)
    if grep -qE '^theme[[:space:]]*=' $reviewr_config 2>/dev/null; then
      sed -E "s|^theme[[:space:]]*=.*|theme = \"$reviewr_theme\"|" $reviewr_config >$tmp
    else
      {
        print -r -- "theme = \"$reviewr_theme\""
        [[ -f $reviewr_config ]] && cat $reviewr_config
      } >$tmp
    fi
    mv $tmp $reviewr_config
    print -- "reviewr: $reviewr_theme"
  fi
fi

# herdr re-reads the host terminal's palette on SIGWINCH, and until it does the
# panes keep answering colour queries with the previous appearance. This is the
# nudge herdr's own docs describe. `herdr server` is a different process and must
# not get this signal, hence the anchor on the end of the command line.
if (( $+commands[herdr] )); then
  for pid in ${(f)"$(pgrep -f '(^|/)herdr$' 2>/dev/null)"}; do
    kill -WINCH $pid 2>/dev/null
  done
fi

exit 0

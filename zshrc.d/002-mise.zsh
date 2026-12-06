# Sets up mise. Replaces zim's mise module, which cached and sourced the same
# activation output a second time.
#
# Activation lives here rather than in dots/zshenv so that p10k's instant prompt,
# sourced at the top of ~/.zshrc, hides its cost. zshenv only puts mise's shims
# on PATH, and only for non-interactive shells.
#
# Everything must run before zim sources its modules in 003-zimfw.zsh: the
# activation applies the current directory's tool versions to PATH, and mise's
# own completion has to be on fpath before compinit runs.

if [[ -f ~/.local/bin/mise ]]; then
  _mise_bin=~/.local/bin/mise
  _mise_activate=~/.cache/zsh/mise-activate.zsh
  _mise_completion=~/.cache/zsh/functions/_mise

  if [[ ! -s "$_mise_activate" || "$_mise_bin" -nt "$_mise_activate" ]]; then
    mkdir -p "${_mise_activate:h}"
    "$_mise_bin" activate zsh >| "$_mise_activate"
  fi
  # Compiled copy saves a few ms when sourcing, and zsh picks the .zwc up on its
  # own. Most of activation's cost is the `mise hook-env` child it runs, which no
  # amount of caching removes.
  if [[ ! "${_mise_activate}.zwc" -nt "$_mise_activate" ]]; then
    zcompile -UR "$_mise_activate"
  fi
  source "$_mise_activate"
  # The activation snapshot can carry mise's shims dir. It sits behind the
  # install dirs, so it is dead weight here, and non-interactive shells already
  # get it from zshenv.
  path=(${path:#$HOME/.local/share/mise/shims})

  if [[ ! -s "$_mise_completion" || "$_mise_bin" -nt "$_mise_completion" ]]; then
    mkdir -p "${_mise_completion:h}"
    "$_mise_bin" complete --shell zsh >| "$_mise_completion"
  fi
  fpath=("${_mise_completion:h}" $fpath)

  unset _mise_bin _mise_activate _mise_completion
fi

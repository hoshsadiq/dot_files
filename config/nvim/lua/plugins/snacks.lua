return {
  {
    "folke/snacks.nvim",
    opts = {
      image = { enabled = false },
      picker = {
        sources = {
          -- Dotfiles shown by default. `ignored` stays off so .gitignore still applies.
          files = { hidden = true },
          grep = { hidden = true },
          explorer = { hidden = true },
        },
      },
    },
  },
}

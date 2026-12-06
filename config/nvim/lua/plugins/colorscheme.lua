return {
  -- Add catppuccin colorscheme
  {
    "catppuccin/nvim",
    name = "catppuccin",
    lazy = false,
    priority = 1000,
    opts = {
      flavour = "auto", -- auto, latte, frappe, macchiato, mocha
      background = {
        light = "latte",
        dark = "mocha",
      },
      -- Inline code should read the same as block code, which uses mantle.
      custom_highlights = function(colors)
        return {
          RenderMarkdownCodeInline = { bg = colors.mantle },
        }
      end,
    },
    config = function(_, opts)
      require("catppuccin").setup(opts)
      require("config.appearance")

      -- herdr reports the terminal's light/dark change, nvim turns that into a
      -- fresh 'background', and flavour = "auto" only reads it during setup, so
      -- the colourscheme has to be re-applied. The guard stops setup's own
      -- background assignment from re-entering this callback.
      local reapplying = false
      vim.api.nvim_create_autocmd("OptionSet", {
        pattern = "background",
        callback = function()
          if reapplying then
            return
          end
          reapplying = true
          pcall(vim.cmd.colorscheme, "catppuccin")
          reapplying = false
        end,
      })
    end,
  },

  -- Configure LazyVim to use catppuccin as default
  {
    "LazyVim/LazyVim",
    opts = {
      colorscheme = "catppuccin",
    },
  },
}

-- Autocmds are automatically loaded on the VeryLazy event
-- Default autocmds that are always set: https://github.com/LazyVim/LazyVim/blob/main/lua/lazyvim/config/autocmds.lua
--
-- Add any additional autocmds here
-- with `vim.api.nvim_create_autocmd`
--
-- Or remove existing autocmds by their group name (which is prefixed with `lazyvim_` for the defaults)
-- e.g. vim.api.nvim_del_augroup_by_name("lazyvim_wrap_spell")

-- Markdownlint reports everything as a warning, and diagnostic colours are shared by
-- severity, so mute the warning groups inside markdown windows via a highlight namespace.
local md_diag_ns = vim.api.nvim_create_namespace("markdown_muted_diagnostics")
local function mute_markdown_diagnostics()
  local ok, palette = pcall(function()
    return require("catppuccin.palettes").get_palette()
  end)
  local shade = (ok and palette and palette.overlay0) or "#808080"
  vim.api.nvim_set_hl(md_diag_ns, "DiagnosticVirtualTextWarn", { fg = shade })
  vim.api.nvim_set_hl(md_diag_ns, "DiagnosticUnderlineWarn", { sp = shade })
  vim.api.nvim_set_hl(md_diag_ns, "DiagnosticSignWarn", { fg = shade })
end
mute_markdown_diagnostics()
vim.api.nvim_create_autocmd("ColorScheme", { callback = mute_markdown_diagnostics })
vim.api.nvim_create_autocmd({ "BufWinEnter", "WinEnter" }, {
  callback = function()
    if vim.bo.filetype:match("^markdown") then
      vim.api.nvim_win_set_hl_ns(0, md_diag_ns)
    elseif vim.api.nvim_get_hl_ns({ winid = 0 }) == md_diag_ns then
      vim.api.nvim_win_set_hl_ns(0, 0)
    end
  end,
})

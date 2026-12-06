-- Follows the macOS appearance through zsh-appearance-control's cache file.
--
-- herdr does report the change to the applications in its panes, but it reports
-- before its own palette has been re-read from the host terminal, so a query
-- made at that moment returns the previous background. The cache file is written
-- after our io script has nudged herdr, which makes it the reliable trigger.

local uv = vim.uv or vim.loop

local function cache_dir()
  local dir = os.getenv("ZAC_CACHE_DIR")
  if dir and dir ~= "" then
    return dir
  end
  return (os.getenv("XDG_CACHE_HOME") or (os.getenv("HOME") .. "/.cache")) .. "/zac"
end

local function read_mode(path)
  local handle = io.open(path, "r")
  if not handle then
    return nil
  end
  local line = handle:read("*line")
  handle:close()
  if line == "1" then
    return "dark"
  elseif line == "0" then
    return "light"
  end
end

local function apply(mode)
  if mode and vim.o.background ~= mode then
    vim.o.background = mode
  end
end

local dir = cache_dir()
local path = dir .. "/appearance"

apply(read_mode(path))

-- The appearance report can arrive while herdr still answers with its previous
-- palette, so re-read once the dust has settled.
local function apply_soon()
  vim.defer_fn(function()
    apply(read_mode(path))
  end, 1000)
end

local watcher = uv.new_fs_event()
if watcher then
  -- Watch the directory, not the file: ZAC_CACHE_ATOMIC replaces the file, which
  -- detaches a watch on the file itself.
  watcher:start(dir, {}, function()
    vim.schedule(function()
      apply(read_mode(path))
      apply_soon()
    end)
  end)
end

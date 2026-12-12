# Optional Windows x64 user-local runtime. Does not change PATH or replace existing files.
# Upstream builds and licensing: https://github.com/shinchiro/mpv-winbuild-cmake/releases/tag/20261210
if ($env:OS -ne 'Windows_NT' -or ![Environment]::Is64BitOperatingSystem) { throw 'Requires Windows x64' }
$ErrorActionPreference="Stop"
$dir = Join-Path $env:LOCALAPPDATA 'Seamind/tools/mpv'
$stage=Join-Path $env:TEMP ('Seamind-mpv-' + [guid]::NewGuid().ToString('N'))
New-Item -Force -ItemType Directory -Path $stage,$dir | Out-Null
$hashes = @{'mpv-dev'='9f7cb0c52e4e1297aa5ab2e33fe59273b81646a8d93b9361042d8d4c875d3af5';'mpv'='f91b579ecbbf620c7dcd4de100e5a79589fb5ea224e9d2e95c78c792d5eea63a'}
foreach ($asset in 'mpv-dev','mpv') {
  $filename="$asset-x86_64-20261210-git-afd386480c.7z"
  $archive=Join-Path $stage $filename
  if (!(Test-Path -LiteralPath $archive) -or (Get-FileHash -LiteralPath $archive).Hash -ne $hashes[$asset]) {
    Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/shinchiro/mpv-winbuild-cmake/releases/download/20261210/$filename" -OutFile $archive -TimeoutSec 240
  }
  if ((Get-FileHash -LiteralPath $archive).Hash -ne $hashes[$asset]) {throw 'SHA-256 mismatch'}
  $files = tar.exe -tf $archive
  if ($LASTEXITCODE) { throw 'Cannot read the runtime archive' }
  if ($files -match '(^[\\/]|(^|[\\/])\.\.([\\/]|$)|:)') {throw 'invalid member'}
  $dst=Join-Path $stage $asset
  New-Item -Force -ItemType Directory -Path $dst | Out-Null
  tar.exe -xf $archive -C $dst
  if ($LASTEXITCODE) {throw "unpack failed"}
  $required = if ($asset -eq 'mpv-dev') { @('libmpv-2.dll') } else { @('mpv.exe','mpv.com') }
  foreach ($name in $required) {
    $source = @(Get-ChildItem -LiteralPath $dst -Filter $name -File -Recurse)
    if ($source.Count -ne 1) { throw "Missing or duplicate runtime file $name" }
    $target = Join-Path $dir $name
    if (Test-Path -LiteralPath $target) {
      if ((Get-FileHash -LiteralPath $target).Hash -ne (Get-FileHash -LiteralPath $source[0].FullName).Hash) {
        throw "A different runtime already exists at $target"
      }
    } else {
      Copy-Item -LiteralPath $source[0].FullName -Destination $target
    }
  }
}
Get-ChildItem -LiteralPath $dir | Select-Object Name,Length

# Builds docs/qixel.wasm from core/qixel.c (needs clang with the wasm32 target and wasm-ld).
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$flags = @(
  '--target=wasm32', '-std=c11', '-O3', '-ffreestanding', '-nostdlib', '-mbulk-memory',
  '-Wall', '-Wextra', '-Wno-unused-function', '-Icore/libc',
  '-Wl,--no-entry', '-Wl,--strip-all'
)
& clang @flags -o docs/qixel.wasm core/qixel.c
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$kb = [math]::Round((Get-Item docs/qixel.wasm).Length / 1KB, 1)
Write-Host "docs/qixel.wasm  $kb KB"

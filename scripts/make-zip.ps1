# 배포용 압축 파일 만들기 → ..\sumbada_v<번호>.zip (이미 있으면 번호를 올립니다)
# 빼는 것: node_modules, data(DB), backups, .env, 올린 사진·이미지(uploads 안은 .gitkeep 만), 테스트 흔적
# 실행: powershell -ExecutionPolicy Bypass -File scripts\make-zip.ps1
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$parent = Split-Path $root -Parent
# 가장 큰 번호 + 1 (옛 번호를 지웠어도 빈 번호를 다시 쓰지 않음)
$nums = @(Get-ChildItem $parent -Filter 'sumbada_v*.zip' -File | ForEach-Object { if ($_.Name -match '^sumbada_v(\d+)\.zip$') { [int]$Matches[1] } })
$n = 1 + (($nums + 0) | Measure-Object -Maximum).Maximum
$zip = Join-Path $parent "sumbada_v$n.zip"

$stage = Join-Path ([IO.Path]::GetTempPath()) ('sumbada-zip-' + [Guid]::NewGuid().ToString('N'))
$dest = Join-Path $stage 'sumbada'
New-Item -ItemType Directory -Force $dest | Out-Null
robocopy $root $dest /E /XD node_modules data backups .tmp-check .superpowers .git /XF .env *.zip /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "파일 복사 실패 (robocopy $LASTEXITCODE)" }
Get-ChildItem (Join-Path $dest 'uploads') -Recurse -File | Where-Object { $_.Name -ne '.gitkeep' } | Remove-Item -Force

$tmpZip = Join-Path $stage 'sumbada.zip'
$tar = Get-Command tar.exe -ErrorAction SilentlyContinue
if ($tar) {
  # tar(bsdtar)는 zip 안 경로를 / 로 저장해서 맥·리눅스에서도 제대로 풀립니다.
  Push-Location $stage
  try { & $tar.Source -a -c -f 'sumbada.zip' 'sumbada'; if ($LASTEXITCODE -ne 0) { throw "tar 실패 ($LASTEXITCODE)" } } finally { Pop-Location }
} else {
  Compress-Archive -Path $dest -DestinationPath $tmpZip
}
Move-Item $tmpZip $zip
Remove-Item $stage -Recurse -Force
$size = [Math]::Round((Get-Item $zip).Length / 1KB)
Write-Host "만들었어요: $zip ($size KB)"

# 로고 복사본 만들기 — 원본 로고 파일은 읽기만 하고 고치지 않습니다.
# 결과: public\assets\brand\ 에 여백을 자른 정사각형 PNG (투명 배경) + 파비콘 + 애플 터치 아이콘(흰 배경)
# 실행: powershell -ExecutionPolicy Bypass -File scripts\make-logo.ps1 [-Source <원본 경로>]
param(
  [string]$Source = (Join-Path $PSScriptRoot '..\..\AI4AX.png')
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public static class LogoTool {
  // 흰색이 아닌 픽셀의 경계 상자
  public static Rectangle Bounds(Bitmap bmp, int threshold) {
    var rect = new Rectangle(0, 0, bmp.Width, bmp.Height);
    var data = bmp.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
    int stride = data.Stride; byte[] px = new byte[stride * bmp.Height];
    Marshal.Copy(data.Scan0, px, 0, px.Length); bmp.UnlockBits(data);
    int minX = bmp.Width, minY = bmp.Height, maxX = -1, maxY = -1;
    for (int y = 0; y < bmp.Height; y++) for (int x = 0; x < bmp.Width; x++) {
      int i = y * stride + x * 4; byte b = px[i], g = px[i + 1], r = px[i + 2], a = px[i + 3];
      if (a > 16 && Math.Min(r, Math.Min(g, b)) < threshold) { if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y; }
    }
    return maxX < 0 ? rect : Rectangle.FromLTRB(minX, minY, maxX + 1, maxY + 1);
  }
  // 흰색 → 투명 (안티앨리어싱과 노란 빛 번짐을 살리는 color-to-alpha)
  public static void WhiteToAlpha(Bitmap bmp) {
    var rect = new Rectangle(0, 0, bmp.Width, bmp.Height);
    var data = bmp.LockBits(rect, ImageLockMode.ReadWrite, PixelFormat.Format32bppArgb);
    int stride = data.Stride; byte[] px = new byte[stride * bmp.Height];
    Marshal.Copy(data.Scan0, px, 0, px.Length);
    for (int y = 0; y < bmp.Height; y++) for (int x = 0; x < bmp.Width; x++) {
      int i = y * stride + x * 4; double b = px[i], g = px[i + 1], r = px[i + 2], a0 = px[i + 3] / 255.0;
      double alpha = Math.Max(255 - r, Math.Max(255 - g, 255 - b)) / 255.0;
      if (alpha < 0.02) { px[i + 3] = 0; continue; }
      Func<double, byte> un = c => (byte)Math.Max(0, Math.Min(255, Math.Round((c - 255 * (1 - alpha)) / alpha)));
      px[i] = un(b); px[i + 1] = un(g); px[i + 2] = un(r); px[i + 3] = (byte)Math.Round(alpha * a0 * 255);
    }
    Marshal.Copy(px, 0, data.Scan0, px.Length); bmp.UnlockBits(data);
  }
}
'@

$src = (Resolve-Path $Source).Path
$out = Join-Path $PSScriptRoot '..\public\assets\brand'
New-Item -ItemType Directory -Force $out | Out-Null
$img = New-Object System.Drawing.Bitmap $src
try {
  $b = [LogoTool]::Bounds($img, 235)
  $side = [Math]::Max($b.Width, $b.Height)
  $side = [int]($side * 1.08)   # 4% 여백
  $cx = $b.X + $b.Width / 2; $cy = $b.Y + $b.Height / 2
  $square = New-Object System.Drawing.Bitmap $side, $side, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($square)
  $g.Clear([System.Drawing.Color]::White)
  $g.InterpolationMode = 'HighQualityBicubic'
  $g.DrawImage($img, [int]($side / 2 - $cx), [int]($side / 2 - $cy), $img.Width, $img.Height)
  $g.Dispose()
  $transparent = $square.Clone()
  [LogoTool]::WhiteToAlpha($transparent)

  function Save-Resized($bmp, $size, $name, $bg) {
    $r = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $gr = [System.Drawing.Graphics]::FromImage($r)
    if ($bg) { $gr.Clear($bg) } else { $gr.Clear([System.Drawing.Color]::Transparent) }
    $gr.InterpolationMode = 'HighQualityBicubic'; $gr.SmoothingMode = 'HighQuality'; $gr.PixelOffsetMode = 'HighQuality'
    $gr.DrawImage($bmp, 0, 0, $size, $size)
    $gr.Dispose()
    $r.Save((Join-Path $out $name), [System.Drawing.Imaging.ImageFormat]::Png)
    $r.Dispose()
    Write-Host "  저장: $name ($size x $size)"
  }
  Save-Resized $transparent 512 'logo-512.png' $null
  Save-Resized $transparent 128 'logo-128.png' $null
  Save-Resized $transparent 32 'favicon-32.png' $null
  Save-Resized $square 180 'apple-touch-180.png' ([System.Drawing.Color]::White)
  Save-Resized $square 512 'logo-512-white.png' ([System.Drawing.Color]::White)
  $square.Dispose(); $transparent.Dispose()
  Write-Host "완료: 원본 경계 상자 $($b.Width)x$($b.Height) → $out"
} finally { $img.Dispose() }

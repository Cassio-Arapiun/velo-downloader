Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$buildDir = Join-Path $root "build"
$publicDir = Join-Path $root "public"
New-Item -ItemType Directory -Force -Path $buildDir | Out-Null
New-Item -ItemType Directory -Force -Path $publicDir | Out-Null

function Render-VeloBitmap([int]$size) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $s = [float]($size / 256.0)

    # Rounded squircle background
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $pad = 12.0 * $s
    $w = 232.0 * $s
    $r = 56.0 * $s
    $d = $r * 2.0
    $path.AddArc($pad, $pad, $d, $d, 180, 90)
    $path.AddArc($pad + $w - $d, $pad, $d, $d, 270, 90)
    $path.AddArc($pad + $w - $d, $pad + $w - $d, $d, $d, 0, 90)
    $path.AddArc($pad, $pad + $w - $d, $d, $d, 90, 90)
    $path.CloseFigure()

    $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF(0, 0)),
        (New-Object System.Drawing.PointF($size, $size)),
        [System.Drawing.Color]::FromArgb(255, 26, 27, 36),
        [System.Drawing.Color]::FromArgb(255, 9, 11, 16)
    )
    $g.FillPath($bgBrush, $path)

    # Subtle border
    $borderBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF(0, 0)),
        (New-Object System.Drawing.PointF($size, $size)),
        [System.Drawing.Color]::FromArgb(75, 255, 255, 255),
        [System.Drawing.Color]::FromArgb(95, 52, 211, 153)
    )
    $borderPen = New-Object System.Drawing.Pen($borderBrush, [Math]::Max(1.0, 4.0 * $s))
    $g.DrawPath($borderPen, $path)

    # Accent V chevron
    $accentBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF((60 * $s), (50 * $s))),
        (New-Object System.Drawing.PointF((200 * $s), (210 * $s))),
        [System.Drawing.Color]::FromArgb(255, 129, 140, 248),
        [System.Drawing.Color]::FromArgb(255, 52, 211, 153)
    )
    $vPen = New-Object System.Drawing.Pen($accentBrush, [Math]::Max(2.0, 24.0 * $s))
    $vPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $vPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $vPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round

    $vPoints = @(
        (New-Object System.Drawing.PointF((72 * $s), (80 * $s))),
        (New-Object System.Drawing.PointF((128 * $s), (166 * $s))),
        (New-Object System.Drawing.PointF((184 * $s), (80 * $s)))
    )
    $g.DrawLines($vPen, $vPoints)

    # Center white arrow stem
    $stemPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(250, 250, 250, 252), [Math]::Max(1.8, 18.0 * $s))
    $stemPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $stemPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $g.DrawLine($stemPen, (128 * $s), (56 * $s), (128 * $s), (144 * $s))

    # Minimal base bar
    $barPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(230, 244, 244, 245), [Math]::Max(1.5, 14.0 * $s))
    $barPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $barPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $g.DrawLine($barPen, (84 * $s), (196 * $s), (172 * $s), (196 * $s))

    $barPen.Dispose()
    $stemPen.Dispose()
    $vPen.Dispose()
    $accentBrush.Dispose()
    $borderPen.Dispose()
    $borderBrush.Dispose()
    $bgBrush.Dispose()
    $path.Dispose()
    $g.Dispose()
    return $bmp
}

# Save 256x256 PNG for Electron runtime & web
$png256 = Render-VeloBitmap 256
$png256.Save((Join-Path $buildDir "icon.png"), [System.Drawing.Imaging.ImageFormat]::Png)
$png256.Save((Join-Path $publicDir "icon.png"), [System.Drawing.Imaging.ImageFormat]::Png)
$png256.Dispose()

# Build multi-resolution Windows ICO (16, 32, 48, 64, 128, 256) using PNG-compressed ICO frames
$sizes = @(16, 32, 48, 64, 128, 256)
$frames = @()
foreach ($sz in $sizes) {
    $b = Render-VeloBitmap $sz
    $ms = New-Object System.IO.MemoryStream
    $b.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $frames += ,@($sz, $ms.ToArray())
    $ms.Dispose()
    $b.Dispose()
}

$icoPath = Join-Path $buildDir "icon.ico"
$fs = [System.IO.File]::Open($icoPath, [System.IO.FileMode]::Create)
$bw = New-Object System.IO.BinaryWriter($fs)

# ICONDIR header
$bw.Write([uint16]0)             # Reserved
$bw.Write([uint16]1)             # Type 1 = ICO
$bw.Write([uint16]$frames.Count) # Image count

$offset = 6 + (16 * $frames.Count)
foreach ($frame in $frames) {
    $sz = [int]$frame[0]
    $bytes = [byte[]]$frame[1]
    $dimByte = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
    $bw.Write($dimByte)          # Width
    $bw.Write($dimByte)          # Height
    $bw.Write([byte]0)           # Color palette
    $bw.Write([byte]0)           # Reserved
    $bw.Write([uint16]1)         # Color planes
    $bw.Write([uint16]32)        # Bits per pixel
    $bw.Write([uint32]$bytes.Length)
    $bw.Write([uint32]$offset)
    $offset += $bytes.Length
}

foreach ($frame in $frames) {
    $bw.Write([byte[]]$frame[1])
}

$bw.Flush()
$bw.Dispose()
$fs.Dispose()

Write-Output "Generated build/icon.png, public/icon.png, and build/icon.ico successfully."

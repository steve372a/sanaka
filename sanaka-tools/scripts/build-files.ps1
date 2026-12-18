$ErrorActionPreference='Stop'
$project=Split-Path -Parent $PSScriptRoot
$refs="${env:ProgramFiles(x86)}\Reference Assemblies\Microsoft\Framework\v3.0"
$refs35="${env:ProgramFiles(x86)}\Reference Assemblies\Microsoft\Framework\v3.5"
$logo=Join-Path $project '..\assets\icons\sanakafish.png'
$icon=Join-Path $project 'dist\SanakaTools.ico'
# Icon.Save on Windows PowerShell converts GetHicon() to an indexed grayscale icon.
# Store real BGRA frames with an AND mask for the Windows 7 notification area.
Add-Type -AssemblyName System.Drawing
$source=[System.Drawing.Image]::FromFile($logo)
$writer=New-Object IO.BinaryWriter([IO.File]::Create($icon))
try {
  $sizes=@(16,20,24,32,48,64)
  $writer.Write([UInt16]0); $writer.Write([UInt16]1); $writer.Write([UInt16]$sizes.Length)
  $offset=6+16*$sizes.Length
  foreach($size in $sizes){
    $length=[int](40+4*$size*$size+4*[Math]::Ceiling($size/32)*$size)
    $writer.Write([byte]$size); $writer.Write([byte]$size); $writer.Write([UInt16]0)
    $writer.Write([UInt16]1); $writer.Write([UInt16]32); $writer.Write($length); $writer.Write([int]$offset)
    $offset+=$length
  }
  foreach($size in $sizes){
    $bitmap=New-Object System.Drawing.Bitmap $size,$size
    $graphics=[System.Drawing.Graphics]::FromImage($bitmap)
    try {
      $graphics.InterpolationMode=[System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $graphics.PixelOffsetMode=[System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $graphics.DrawImage($source,0,0,$size,$size)
      $writer.Write(40); $writer.Write([int]$size); $writer.Write([int](2*$size))
      $writer.Write([UInt16]1); $writer.Write([UInt16]32); $writer.Write((New-Object byte[] 24))
      $stride=[int](4*[Math]::Ceiling($size/32)); $mask=New-Object byte[] ($stride*$size)
      for($row=0;$row -lt $size;$row++){
        for($x=0;$x -lt $size;$x++){
          $pixel=$bitmap.GetPixel($x,$size-1-$row)
          $writer.Write($pixel.ToArgb())
          if(!$pixel.A){$mask[$row*$stride+($x -shr 3)]=$mask[$row*$stride+($x -shr 3)] -bor (128 -shr ($x%8))}
        }
      }
      $writer.Write($mask)
    } finally { $graphics.Dispose(); $bitmap.Dispose() }
  }
} finally { $source.Dispose(); $writer.Dispose() }
$common=@('/nologo','/target:winexe','/platform:anycpu','/optimize+','/codepage:65001',
  "/r:$refs\WindowsBase.dll","/r:$refs\UIAutomationClient.dll","/r:$refs\UIAutomationTypes.dll",
  "/r:$refs\System.Runtime.Serialization.dll","/r:$refs35\System.ServiceModel.Web.dll",'/r:System.Drawing.dll',
  '/r:System.Windows.Forms.dll','/r:System.ServiceProcess.dll',"$project\src\Files.cs")
$csc="$env:WINDIR\Microsoft.NET\Framework\v3.5\csc.exe"
Push-Location $project
try {
  & windres -I dist src/native.rc -o dist/native.res.o
  if ($LASTEXITCODE) { throw 'Tools resources failed' }
  & gcc -Os -c src/sanaka_tools.c -o dist/clipboard.o
  if ($LASTEXITCODE) { throw 'Clipboard compilation failed' }
  & g++ -std=c++17 -D_GLIBCXX_USE_CXX11_ABI=0 -Os -static -mwindows -s '-Wl,--major-subsystem-version,5,--minor-subsystem-version,0' `
    src/native.cpp dist/native.res.o dist/clipboard.o -o dist/SanakaTools.exe -lws2_32 -liphlpapi -lshell32 -lole32 -loleaut32 -luuid -loleacc -lsetupapi -lcfgmgr32 -ladvapi32 -lwininet -lcomdlg32
  if ($LASTEXITCODE) { throw 'Native Sanaka Tools compilation failed' }
} finally { Pop-Location }
# The desktop shell helper is shipped only with Electron, never installed in the guest.
& $csc /main:SanakaFiles "/out:$project\dist\sanaka_files.exe" @common
if($LASTEXITCODE -ne 0){throw 'Desktop shell helper compilation failed'}

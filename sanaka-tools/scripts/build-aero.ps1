# Extract original XPDM, WDDM and NetKVM driver sets without editing INF files.
param([string]$Gcc32=$env:MINGW32_GCC,[string]$Gcc64=$env:MINGW64_GCC,
      [string]$SevenZip="$env:ProgramFiles\7-Zip\7z.exe", [string]$PackageDir=$env:SANAKA_VMWARE_PACKAGES)
$ErrorActionPreference='Stop'
$project=Split-Path -Parent $PSScriptRoot
if (!$PackageDir) { $PackageDir=Join-Path $project 'dist\vmware' }
if (!$Gcc32) { $Gcc32='i686-w64-mingw32-gcc.exe' }
if (!$Gcc64) { $Gcc64='x86_64-w64-mingw32-gcc.exe' }
$packages=@(
    @{dir='x86';cpu='i386';gcc=$Gcc32;sha='72AA997C89E377D961E40B291F39F52880E16932A909117BA1A490C0014658E0'},
    @{dir='x64';cpu='x86_64';gcc=$Gcc64;sha='F533F44FC4F03D872F428114A451ADD35D1BAB3E7D446C96F2407F2DE9A43BA6'}
)
New-Item -ItemType Directory -Force -Path $PackageDir | Out-Null
foreach ($pkg in $packages) {
    $arch=$pkg.dir
    $name="VMware-tools-9.4.10-2068191-$($pkg.cpu).exe"
    $exe=Join-Path $PackageDir $name
    if (!(Test-Path -LiteralPath $exe)) {
        Invoke-WebRequest -UseBasicParsing -Uri "https://packages.vmware.com/tools/esx/5.5u2/windows/$arch/$name" -OutFile $exe
    }
    if ((Get-FileHash -LiteralPath $exe).Hash -ne $pkg.sha) { throw "VMware package checksum mismatch ($arch)" }
    $dest=Join-Path $project "dist\aero\$arch"
    $machine=& $pkg.gcc -dumpmachine
    if (($arch -eq 'x64' -and $machine -notmatch '^x86_64-') -or ($arch -eq 'x86' -and $machine -notmatch '^i.86-')) { throw "Incorrect compiler for $arch" }
    $cab=Join-Path $dest 'cab'
    $video=Join-Path $dest 'video'
    New-Item -ItemType Directory -Force -Path $cab,$video | Out-Null
    & $SevenZip e -y -bso0 "-o$cab" $exe VmVideo.cab
    if ($LASTEXITCODE -gt 1) { throw 'Cannot extract VmVideo.cab' }
    & $SevenZip e -y -bso0 "-o$cab" (Join-Path $cab 'VmVideo.cab') '_vm3d*' '_vmx_*' '_vmwogl*'
    if ($LASTEXITCODE) { throw 'Cannot extract WDDM files' }
    $files=@('vm3d.inf','vm3d.cat','vm3dmp.sys','vm3dum.dll','vm3dgl.dll')
    if ($arch -eq 'x64') { $files+=@('vm3dum64.dll','vm3dgl64.dll') }
    foreach ($file in $files) {
        $original=Join-Path $cab "_$file.515AA82B_247C_4806_8675_6E6A2FF62731"
        Copy-Item -LiteralPath $original -Destination (Join-Path $video $file) -Force
    }
    if ((Get-AuthenticodeSignature -LiteralPath (Join-Path $video 'vm3d.cat')).Status -ne 'Valid') { throw "Invalid WDDM catalog ($arch)" }
    foreach($src in Get-ChildItem $cab -File | Where-Object Name -Match '^_vm(x_|wogl)') {
        $group=if($src.Name -like '*_win2k.*'){'win2k'}else{'xp'}
        $name=$src.Name.Substring(1) -replace '(_win2k)?\.[0-9A-F_]{36}$',''
        $legacy=New-Item -Force -ItemType Directory -Path "$dest\$group"
        Copy-Item -LiteralPath $src.FullName -Destination (Join-Path $legacy $name) -Force
    }
    $cpu=if($arch -eq 'x64'){'amd64'}else{'x86'}
    if($arch -eq 'x64'){
        $modernCab=Join-Path $PackageDir 'w11.cab'
        if(!(Test-Path $modernCab)){
            Invoke-WebRequest -UseBasicParsing -Uri 'https://catalog.s.download.windowsupdate.com/c/msdownload/update/driver/drvs/2026/07/dcd2d2b2-2160-49bb-8800-7e7d03849d87_8fbdc3d32b36417105ea7dcef91f69b269a65991.cab' -OutFile $modernCab
        }
        if((Get-FileHash $modernCab).Hash -ne 'E8BF674E525C370DFA52035D5F4C1F2120E9C9B0A2D7B2A644CEB8C79D20F295'){throw 'Invalid modern SVGA driver'}
        & $SevenZip e -y -bso0 "-o$dest\modern" $modernCab
        if($LASTEXITCODE -gt 1 -or (Get-AuthenticodeSignature "$dest\modern\vm3d.cat").Status -ne 'Valid'){throw 'Invalid modern SVGA catalog'}
    }
    foreach($os in 'xp','2k3','2k8','w7','w8','w8.1','early10','w10','w11') {
        if($os -eq 'w11' -and $arch -eq 'x86'){continue}
        $from=if($os -in 'w10','w11'){"$PackageDir\modern\NetKVM\$os\$cpu"}elseif($os -eq 'early10'){"$PackageDir\NetKVM\w10\$cpu"}else{"$PackageDir\NetKVM\$os\$cpu"}
        $to=New-Item -ItemType Directory -Force -Path "$dest\net\$os"
        if((Get-AuthenticodeSignature "$from\netkvm.cat").Status -ne 'Valid'){throw "Invalid NetKVM catalog $os $arch"}
        Copy-Item "$from\netkvm*" -Destination $to -Force
    }
    Copy-Item "$PackageDir\modern\virtio-win_license.txt" "$dest\net" -Force
    $savedPath=$env:PATH
    try {
        $compiler=(Get-Command $pkg.gcc).Source
        $env:PATH="$(Split-Path -Parent $compiler);$savedPath"
        & $compiler -std=c11 -Os -mwindows -nostdlib -s -Wall -Wextra -fno-stack-protector -fno-builtin `
          -o (Join-Path $dest 'aero.exe') (Join-Path $project 'src\aero.c') `
          -lsetupapi -lnewdev -lcfgmgr32 -ldwmapi -lshell32 -ladvapi32 -luser32 -lkernel32 -lgcc
        if ($LASTEXITCODE) { throw "Cannot build Aero helper ($arch)" }
        $minor=if($arch -eq 'x64'){2}else{0}
        & $compiler -std=c11 -Os -mwindows -nostdlib -s -Wall -Wextra -fno-stack-protector -fno-builtin `
          "-Wl,--major-subsystem-version,5,--minor-subsystem-version,$minor" -o "$dest\drivers.exe" "$project\src\drivers.c" `
          -lsetupapi -lnewdev -lcfgmgr32 -lshell32 -luser32 -lkernel32 -lgcc
        if ($LASTEXITCODE) { throw "Cannot build driver helper ($arch)" }
    } finally { $env:PATH=$savedPath }
}

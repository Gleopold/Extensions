# Registers the Shift+click helper with Brave and Chrome (current user only).
# Re-run this if you move the ShiftClickTabEnd folder.
$name = 'shift_click_tab_end'
$extDir = Split-Path $PSScriptRoot -Parent
# An unpacked extension's ID comes from its folder path: SHA-256 of the path
# (UTF-16), first 32 hex digits mapped 0-f -> a-p.
$sha = [Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::Unicode.GetBytes($extDir))
$extId = -join ($sha[0..15] | ForEach-Object { [char](97 + ($_ -shr 4)); [char](97 + ($_ -band 15)) })
$manifestPath = Join-Path $PSScriptRoot "$name.json"

@{
    name            = $name
    description     = 'Shift-Click Tab to End: reports Shift+mouse presses'
    path            = (Join-Path $PSScriptRoot 'host.bat')
    type            = 'stdio'
    allowed_origins = @("chrome-extension://$extId/")
} | ConvertTo-Json | Set-Content -Path $manifestPath -Encoding ascii

foreach ($browser in 'Google\Chrome', 'BraveSoftware\Brave-Browser') {
    $key = "HKCU:\Software\$browser\NativeMessagingHosts\$name"
    New-Item -Path $key -Force | Out-Null
    Set-ItemProperty -Path $key -Name '(default)' -Value $manifestPath
    "Registered $name for $browser (extension $extId)"
}

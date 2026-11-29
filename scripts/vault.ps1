<#
.SYNOPSIS
  Keep JobPilot API keys in the Windows Credential Manager vault.

.DESCRIPTION
  Values are stored as "Web Credentials" under the resource "JobPilot".
  Windows encrypts them with your account key, so only your Windows login
  can read them. To view one without this script: Control Panel ->
  Credential Manager -> Web Credentials -> JobPilot -> Show (Windows asks
  for your password or PIN first).

  Needs Windows PowerShell 5.1 (it re-launches itself there from pwsh).

.EXAMPLE
  .\scripts\vault.ps1 set APIFY_TOKEN       # prompts; what you type is hidden
  .\scripts\vault.ps1 get APIFY_TOKEN       # prints the value
  .\scripts\vault.ps1 list                  # names only, never values
  .\scripts\vault.ps1 to-env APIFY_TOKEN    # copies into .env without printing it
  .\scripts\vault.ps1 remove APIFY_TOKEN
#>
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('set', 'get', 'list', 'remove', 'to-env')]
    [string]$Action,
    [Parameter(Position = 1)]
    [string]$Name,
    # Non-interactive set. Prefer the hidden prompt: a value typed on the
    # command line can end up in shell history.
    [string]$Value
)

$ErrorActionPreference = 'Stop'
$Resource = 'JobPilot'

if ($PSVersionTable.PSEdition -ne 'Desktop') {
    $argv = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $PSCommandPath, $Action)
    if ($Name) { $argv += $Name }
    if ($Value) { $argv += @('-Value', $Value) }
    & powershell.exe @argv
    exit $LASTEXITCODE
}

if ($Action -ne 'list' -and -not $Name) {
    throw "Give a name, for example: .\scripts\vault.ps1 $Action APIFY_TOKEN"
}
if ($Name -and $Name -notmatch '^[A-Za-z0-9_.-]+$') {
    throw "Names may use letters, digits, '_', '.' and '-' only."
}

[void][Windows.Security.Credentials.PasswordVault, Windows.Security.Credentials, ContentType = WindowsRuntime]
$vault = New-Object Windows.Security.Credentials.PasswordVault

function Find-Entry([string]$entryName) {
    try {
        $entry = $vault.Retrieve($Resource, $entryName)
        $entry.RetrievePassword()
        return $entry
    } catch {
        return $null
    }
}

switch ($Action) {
    'set' {
        $plain = $Value
        if (-not $plain) {
            $secure = Read-Host -AsSecureString "Value for $Name"
            $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
            try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
            finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
        }
        $plain = $plain.Trim()
        if (-not $plain) { throw 'Empty value; nothing saved.' }
        $old = Find-Entry $Name
        if ($old) { $vault.Remove($old) }
        $vault.Add((New-Object Windows.Security.Credentials.PasswordCredential($Resource, $Name, $plain)))
        Write-Output "Saved $Name to the Windows vault (resource '$Resource')."
    }
    'get' {
        $entry = Find-Entry $Name
        if (-not $entry) { throw "$Name is not in the vault. Run: .\scripts\vault.ps1 list" }
        Write-Output $entry.Password
    }
    'list' {
        try { $all = $vault.FindAllByResource($Resource) } catch { $all = @() }
        if (-not $all -or $all.Count -eq 0) { Write-Output 'The vault has no JobPilot entries yet.'; break }
        $all | ForEach-Object { $_.UserName } | Sort-Object
    }
    'remove' {
        $entry = Find-Entry $Name
        if (-not $entry) { Write-Output "$Name was not in the vault."; break }
        $vault.Remove($entry)
        Write-Output "Removed $Name from the vault."
    }
    'to-env' {
        $entry = Find-Entry $Name
        if (-not $entry) { throw "$Name is not in the vault." }
        $envPath = Join-Path (Split-Path -Parent $PSScriptRoot) '.env'
        if (-not (Test-Path $envPath)) { throw ".env not found at $envPath. Run scripts\generate-keys.ps1 first." }
        $text = [IO.File]::ReadAllText($envPath)
        $nl = "`n"
        if ($text.Contains("`r`n")) { $nl = "`r`n" }
        $lines = New-Object System.Collections.Generic.List[string]
        $text.TrimEnd("`r", "`n") -split "\r?\n" | ForEach-Object { $lines.Add($_) }
        $line = "$Name=$($entry.Password)"
        $found = $false
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -match "^\s*$([regex]::Escape($Name))\s*=") { $lines[$i] = $line; $found = $true }
        }
        if (-not $found) { $lines.Add($line) }
        [IO.File]::WriteAllText($envPath, (($lines -join $nl) + $nl), (New-Object Text.UTF8Encoding $false))
        if ($found) { Write-Output "Updated $Name in .env (value not shown)." }
        else { Write-Output "Added $Name to .env (value not shown)." }
    }
}

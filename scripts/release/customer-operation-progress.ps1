Set-StrictMode -Version Latest

function Initialize-VortexCustomerOperationLog {
    param([Parameter(Mandatory = $true)][string]$Path)

    $directory = Split-Path -Parent $Path
    New-Item -ItemType Directory -Force -Path $directory | Out-Null
    New-Item -ItemType File -Path $Path -ErrorAction Stop | Out-Null
    Write-VortexCustomerProgress -Stage "START" -Message "Operation started." -LogPath $Path
}

function Write-VortexCustomerProgress {
    param(
        [Parameter(Mandatory = $true)][string]$Stage,
        [Parameter(Mandatory = $true)][string]$Message,
        [Parameter(Mandatory = $true)][string]$LogPath,
        [ValidateRange(-1, 100)][int]$PercentComplete = -1
    )

    $progressLabel = if ($PercentComplete -ge 0) { " [$PercentComplete%]" } else { "" }
    $line = "[{0}] [{1}]{2} {3}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Stage, $progressLabel, $Message
    Write-Host $line -ForegroundColor Cyan
    Add-Content -LiteralPath $LogPath -Value $line -Encoding UTF8
    if ($PercentComplete -ge 0) {
        Write-Progress -Activity "Vortex ERP installation or update" -Status "$Stage — $Message" -PercentComplete $PercentComplete
    }
}

function ConvertTo-VortexWindowsArgument {
    param([AllowEmptyString()][Parameter(Mandatory = $true)][string]$Value)

    if ($Value.Length -gt 0 -and $Value -notmatch '[\s"]') { return $Value }

    $builder = [System.Text.StringBuilder]::new()
    [void]$builder.Append('"')
    $backslashes = 0
    foreach ($character in $Value.ToCharArray()) {
        if ($character -eq [char]92) {
            $backslashes += 1
            continue
        }
        if ($character -eq [char]34) {
            for ($i = 0; $i -lt (($backslashes * 2) + 1); $i++) { [void]$builder.Append([char]92) }
            [void]$builder.Append('"')
            $backslashes = 0
            continue
        }
        if ($backslashes -gt 0) {
            for ($i = 0; $i -lt $backslashes; $i++) { [void]$builder.Append([char]92) }
            $backslashes = 0
        }
        [void]$builder.Append($character)
    }
    for ($i = 0; $i -lt ($backslashes * 2); $i++) { [void]$builder.Append([char]92) }
    [void]$builder.Append('"')
    return $builder.ToString()
}

function Invoke-VortexCustomerProcess {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [Parameter(Mandatory = $true)][string[]]$Arguments,
        [Parameter(Mandatory = $true)][string]$Description,
        [Parameter(Mandatory = $true)][string]$LogPath,
        [int]$HeartbeatSeconds = 15,
        [ValidateRange(-1, 100)][int]$ProgressPercent = -1
    )

    $process = $null
    $stdoutTask = $null
    $stderrTask = $null
    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    $lastHeartbeat = 0L
    $allOutput = [System.Collections.Generic.List[string]]::new()

    Write-VortexCustomerProgress -Stage "RUNNING" -Message "$Description — starting." -LogPath $LogPath -PercentComplete $ProgressPercent
    try {
        $quotedArguments = @($Arguments | ForEach-Object { ConvertTo-VortexWindowsArgument -Value $_ })
        $argumentLine = $quotedArguments -join ' '
        $startInfo = [System.Diagnostics.ProcessStartInfo]::new()
        $startInfo.FileName = $FilePath
        $startInfo.Arguments = $argumentLine
        $startInfo.UseShellExecute = $false
        $startInfo.RedirectStandardOutput = $true
        $startInfo.RedirectStandardError = $true
        $startInfo.CreateNoWindow = $true
        $process = [System.Diagnostics.Process]::new()
        $process.StartInfo = $startInfo
        if (-not $process.Start()) { throw "Could not start process: $FilePath" }
        # Drain both redirected streams asynchronously to avoid deadlocks while
        # retaining the real process ExitCode (Start-Process can leave it null
        # on Windows PowerShell when it is polled without -Wait).
        $stdoutTask = $process.StandardOutput.ReadToEndAsync()
        $stderrTask = $process.StandardError.ReadToEndAsync()

        while (-not $process.WaitForExit(2000)) {
            $elapsedSeconds = [long]$timer.Elapsed.TotalSeconds
            if ($elapsedSeconds -ge ($lastHeartbeat + $HeartbeatSeconds)) {
                $status = "Process is active. Elapsed: $([TimeSpan]::FromSeconds($elapsedSeconds).ToString('hh\:mm\:ss'))."
                $progressParameters = @{
                    Activity = "Vortex ERP installation or update"
                    Status = "$Description — $status"
                }
                if ($ProgressPercent -ge 0) { $progressParameters.PercentComplete = $ProgressPercent }
                Write-Progress @progressParameters
                Write-VortexCustomerProgress -Stage "WAITING" -Message $status -LogPath $LogPath -PercentComplete $ProgressPercent
                $lastHeartbeat = $elapsedSeconds
            }
        }

        # Wait for the process and redirected output streams before reading its exit code.
        $process.WaitForExit()
        $processExitCode = [int]$process.ExitCode
        foreach ($streamText in @([string]$stdoutTask.GetAwaiter().GetResult(), [string]$stderrTask.GetAwaiter().GetResult())) {
            foreach ($line in ($streamText -split "`r?`n")) {
                if ($line.Length -eq 0) { continue }
                $allOutput.Add($line)
                Add-Content -LiteralPath $LogPath -Value $line -Encoding UTF8
            }
        }

        $duration = [TimeSpan]::FromSeconds($timer.Elapsed.TotalSeconds).ToString('hh\:mm\:ss')
        if ($processExitCode -ne 0) {
            $diagnostic = ($allOutput | Select-Object -Last 25) -join "`n"
            Write-VortexCustomerProgress -Stage "FAILED" -Message "$Description failed with exit code $processExitCode after $duration." -LogPath $LogPath -PercentComplete $ProgressPercent
            throw "$Description failed with exit code $processExitCode after $duration. Log: $LogPath`n$diagnostic"
        }

        if ($ProgressPercent -ge 0) {
            Write-Progress -Activity "Vortex ERP installation or update" -Status "$Description completed" -PercentComplete $ProgressPercent
        }
        Write-VortexCustomerProgress -Stage "DONE" -Message "$Description completed in $duration." -LogPath $LogPath -PercentComplete $ProgressPercent
        return [pscustomobject]@{ ExitCode = $processExitCode; Output = [string[]]$allOutput.ToArray() }
    }
    catch {
        Write-Progress -Activity "Vortex ERP installation or update" -Completed
        throw
    }
    finally {
        if ($null -ne $process) { $process.Dispose() }
        $timer.Stop()
    }
}

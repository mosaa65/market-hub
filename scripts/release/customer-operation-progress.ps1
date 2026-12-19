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
        [Parameter(Mandatory = $true)][string]$LogPath
    )

    $line = "[{0}] [{1}] {2}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Stage, $Message
    Write-Host $line -ForegroundColor Cyan
    Add-Content -LiteralPath $LogPath -Value $line -Encoding UTF8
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
        [int]$HeartbeatSeconds = 15
    )

    $stdoutPath = Join-Path ([System.IO.Path]::GetTempPath()) "vortex-customer-$([guid]::NewGuid().ToString('N')).stdout.log"
    $stderrPath = Join-Path ([System.IO.Path]::GetTempPath()) "vortex-customer-$([guid]::NewGuid().ToString('N')).stderr.log"
    $process = $null
    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    $lastHeartbeat = 0L
    $lastObservedBytes = 0L
    $lastOutputChangeSeconds = 0L
    $allOutput = [System.Collections.Generic.List[string]]::new()

    Write-VortexCustomerProgress -Stage "RUNNING" -Message "$Description — starting." -LogPath $LogPath
    try {
        $quotedArguments = @($Arguments | ForEach-Object { ConvertTo-VortexWindowsArgument -Value $_ })
        $argumentLine = $quotedArguments -join ' '
        $process = Start-Process -FilePath $FilePath -ArgumentList $argumentLine `
            -NoNewWindow -PassThru -RedirectStandardOutput $stdoutPath -RedirectStandardError $stderrPath -ErrorAction Stop

        while ($true) {
            $process.Refresh()
            if ($process.HasExited) { break }
            Start-Sleep -Seconds 2

            $elapsedSeconds = [long]$timer.Elapsed.TotalSeconds
            if ($elapsedSeconds -ge ($lastHeartbeat + $HeartbeatSeconds)) {
                $currentBytes = 0L
                foreach ($outputPath in @($stdoutPath, $stderrPath)) {
                    if (Test-Path -LiteralPath $outputPath) {
                        $currentBytes += (Get-Item -LiteralPath $outputPath).Length
                    }
                }
                if ($currentBytes -gt $lastObservedBytes) {
                    $lastObservedBytes = $currentBytes
                    $lastOutputChangeSeconds = $elapsedSeconds
                    $latestOutputLine = $null
                    foreach ($outputPath in @($stdoutPath, $stderrPath)) {
                        if (-not (Test-Path -LiteralPath $outputPath)) { continue }
                        $tail = @(Get-Content -LiteralPath $outputPath -Tail 1 -ErrorAction SilentlyContinue)
                        if ($tail.Count -gt 0 -and -not [string]::IsNullOrWhiteSpace([string]$tail[-1])) {
                            $latestOutputLine = [string]$tail[-1]
                        }
                    }
                    if ($latestOutputLine -and $latestOutputLine.Length -gt 240) {
                        $latestOutputLine = $latestOutputLine.Substring(0, 237) + "..."
                    }
                    $lastLineStatus = if ($latestOutputLine) { " Latest output: $latestOutputLine" } else { "" }
                    $status = "Process is active; output is arriving.$lastLineStatus Elapsed: $([TimeSpan]::FromSeconds($elapsedSeconds).ToString('hh\:mm\:ss'))."
                } else {
                    $quietSeconds = $elapsedSeconds - $lastOutputChangeSeconds
                    $status = "Process is still active; no new output for ${quietSeconds}s, likely waiting on Docker or a health check. Elapsed: $([TimeSpan]::FromSeconds($elapsedSeconds).ToString('hh\:mm\:ss'))."
                }
                Write-Progress -Activity $Description -Status $status
                Write-VortexCustomerProgress -Stage "WAITING" -Message $status -LogPath $LogPath
                $lastHeartbeat = $elapsedSeconds
            }
        }

        $process.WaitForExit()
        foreach ($outputPath in @($stdoutPath, $stderrPath)) {
            if (-not (Test-Path -LiteralPath $outputPath)) { continue }
            foreach ($line in (Get-Content -LiteralPath $outputPath -ErrorAction SilentlyContinue)) {
                $text = [string]$line
                $allOutput.Add($text)
                Write-Host "    $text"
                Add-Content -LiteralPath $LogPath -Value $text -Encoding UTF8
            }
        }

        $duration = [TimeSpan]::FromSeconds($timer.Elapsed.TotalSeconds).ToString('hh\:mm\:ss')
        if ($process.ExitCode -ne 0) {
            $diagnostic = ($allOutput | Select-Object -Last 25) -join "`n"
            Write-VortexCustomerProgress -Stage "FAILED" -Message "$Description failed with exit code $($process.ExitCode) after $duration." -LogPath $LogPath
            throw "$Description failed with exit code $($process.ExitCode) after $duration. Log: $LogPath`n$diagnostic"
        }

        Write-Progress -Activity $Description -Completed
        Write-VortexCustomerProgress -Stage "DONE" -Message "$Description completed in $duration." -LogPath $LogPath
        return [pscustomobject]@{ ExitCode = [int]$process.ExitCode; Output = [string[]]$allOutput.ToArray() }
    }
    catch {
        Write-Progress -Activity $Description -Completed
        throw
    }
    finally {
        if ($null -ne $process) { $process.Dispose() }
        Remove-Item -LiteralPath $stdoutPath, $stderrPath -Force -ErrorAction SilentlyContinue
        $timer.Stop()
    }
}

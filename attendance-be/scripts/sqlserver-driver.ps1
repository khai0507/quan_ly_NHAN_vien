param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('ensure-db', 'run-sql-file', 'load-state', 'sync-database')]
  [string]$Action,

  [Parameter(Mandatory = $true)]
  [string]$SqlHost,

  [Parameter(Mandatory = $true)]
  [int]$SqlPort,

  [Parameter(Mandatory = $true)]
  [string]$DatabaseName,

  [string]$Username,
  [string]$Password,
  [int]$ConnectTimeoutSeconds = 15,
  [switch]$Encrypt,
  [switch]$TrustServerCertificate,
  [switch]$UseIntegratedSecurity,
  [string]$SqlFile,
  [string]$InputJsonPath
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Data

function Escape-SqlIdentifier {
  param([Parameter(Mandatory = $true)][string]$Value)

  return '[' + $Value.Replace(']', ']]') + ']'
}

function Convert-DbValue {
  param([object]$Value)

  if ($null -eq $Value -or $Value -is [System.DBNull]) {
    return $null
  }

  return $Value
}

function Get-ConnectionString {
  param([Parameter(Mandatory = $true)][string]$InitialCatalog)

  $builder = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
  if ($SqlPort -gt 0) {
    $builder['Data Source'] = "$SqlHost,$SqlPort"
  } else {
    $builder['Data Source'] = $SqlHost
  }
  $builder['Initial Catalog'] = $InitialCatalog
  $builder['Connect Timeout'] = $ConnectTimeoutSeconds
  $builder['Application Name'] = 'attendance-management-system'
  $builder['Encrypt'] = [bool]$Encrypt.IsPresent
  $builder['TrustServerCertificate'] = [bool]$TrustServerCertificate.IsPresent

  if ($UseIntegratedSecurity.IsPresent) {
    $builder['Integrated Security'] = $true
  } else {
    $builder['User ID'] = $Username
    $builder['Password'] = $Password
  }

  return $builder.ToString()
}

function New-SqlConnection {
  param([Parameter(Mandatory = $true)][string]$InitialCatalog)

  $connection = New-Object System.Data.SqlClient.SqlConnection (Get-ConnectionString -InitialCatalog $InitialCatalog)
  $connection.Open()
  return $connection
}

function Invoke-NonQuery {
  param(
    [Parameter(Mandatory = $true)][System.Data.SqlClient.SqlConnection]$Connection,
    [Parameter(Mandatory = $true)][string]$SqlText,
    [System.Data.SqlClient.SqlTransaction]$Transaction,
    [hashtable]$Parameters
  )

  $command = $Connection.CreateCommand()
  $command.CommandText = $SqlText
  if ($null -ne $Transaction) {
    $command.Transaction = $Transaction
  }

  if ($null -ne $Parameters) {
    foreach ($entry in $Parameters.GetEnumerator()) {
      $value = if ($null -eq $entry.Value) { [System.DBNull]::Value } else { $entry.Value }
      $null = $command.Parameters.AddWithValue($entry.Key, $value)
    }
  }

  $null = $command.ExecuteNonQuery()
}

function Invoke-QueryTable {
  param(
    [Parameter(Mandatory = $true)][System.Data.SqlClient.SqlConnection]$Connection,
    [Parameter(Mandatory = $true)][string]$SqlText
  )

  $command = $Connection.CreateCommand()
  $command.CommandText = $SqlText
  $adapter = New-Object System.Data.SqlClient.SqlDataAdapter $command
  $table = New-Object System.Data.DataTable
  $null = $adapter.Fill($table)
  return ,$table
}

function Invoke-SqlFile {
  param(
    [Parameter(Mandatory = $true)][System.Data.SqlClient.SqlConnection]$Connection,
    [Parameter(Mandatory = $true)][string]$FilePath
  )

  $script = Get-Content -Raw -Path $FilePath
  $batches = $script -split "(?im)^\s*GO\s*$"
  foreach ($batch in $batches) {
    $trimmed = $batch.Trim()
    if ([string]::IsNullOrWhiteSpace($trimmed)) {
      continue
    }

    Invoke-NonQuery -Connection $Connection -SqlText $trimmed
  }
}

function Convert-TableToList {
  param([Parameter(Mandatory = $true)][object]$Table)

  if ($Table -is [System.Array]) {
    if ($Table.Length -eq 0) {
      return (New-Object System.Collections.Generic.List[object])
    }
    $Table = $Table[0]
  }

  $items = New-Object System.Collections.Generic.List[object]
  foreach ($row in $Table.Rows) {
    $item = [ordered]@{}
    foreach ($column in $Table.Columns) {
      $item[$column.ColumnName] = Convert-DbValue $row[$column.ColumnName]
    }
    $items.Add([pscustomobject]$item) | Out-Null
  }

  return $items
}

function Insert-Records {
  param(
    [Parameter(Mandatory = $true)][System.Data.SqlClient.SqlConnection]$Connection,
    [Parameter(Mandatory = $true)][System.Data.SqlClient.SqlTransaction]$Transaction,
    [Parameter(Mandatory = $true)][string]$TableName,
    [Parameter(Mandatory = $true)][array]$Columns,
    [Parameter(Mandatory = $true)][AllowEmptyCollection()][array]$Records
  )

  if ($null -eq $Records -or $Records.Count -eq 0) {
    return
  }

  $columnNames = @($Columns | ForEach-Object { $_.Column })
  $parameterNames = @()
  for ($index = 0; $index -lt $Columns.Count; $index++) {
    $parameterNames += "@p$index"
  }

  $sql = "INSERT INTO $TableName (" + ($columnNames -join ', ') + ") VALUES (" + ($parameterNames -join ', ') + ")"

  foreach ($record in $Records) {
    $command = $Connection.CreateCommand()
    $command.Transaction = $Transaction
    $command.CommandText = $sql

    for ($index = 0; $index -lt $Columns.Count; $index++) {
      $column = $Columns[$index]
      $propertyName = [string]$column.Property
      $property = $record.PSObject.Properties[$propertyName]
      $value = if ($null -ne $property) { $property.Value } else { $null }

      $isJsonColumn = $false
      if ($column -is [System.Collections.IDictionary] -and $column.Contains('Json')) {
        $isJsonColumn = [bool]$column['Json']
      } elseif ($null -ne $column.PSObject.Properties['Json']) {
        $isJsonColumn = [bool]$column.Json
      }

      if ($isJsonColumn) {
        if ($null -eq $value) {
          $value = if ($propertyName -match 'Ids$') { '[]' } else { '{}' }
        } elseif ($value -is [string]) {
          $trimmed = $value.Trim()
          if (($trimmed.StartsWith('{') -and $trimmed.EndsWith('}')) -or ($trimmed.StartsWith('[') -and $trimmed.EndsWith(']'))) {
            $value = $trimmed
          } else {
            $value = $value | ConvertTo-Json -Depth 10 -Compress
          }
        } else {
          $value = $value | ConvertTo-Json -Depth 10 -Compress
        }
      } elseif ($null -ne $value -and $value -isnot [string] -and ($value -is [System.Management.Automation.PSObject] -or $value -is [hashtable] -or $value -is [System.Collections.IEnumerable])) {
        if ($value -isnot [byte[]]) {
          $value = $value | ConvertTo-Json -Depth 10 -Compress
        }
      }

      if ($null -eq $value) {
        $value = [System.DBNull]::Value
      }

      $null = $command.Parameters.AddWithValue($parameterNames[$index], $value)
    }

    $null = $command.ExecuteNonQuery()
  }
}

switch ($Action) {
  'ensure-db' {
    $connection = New-SqlConnection -InitialCatalog 'master'
    try {
      $databaseLiteral = $DatabaseName.Replace("'", "''")
      $databaseIdentifier = Escape-SqlIdentifier -Value $DatabaseName
      $sql = "IF DB_ID(N'$databaseLiteral') IS NULL EXEC(N'CREATE DATABASE $databaseIdentifier')"
      Invoke-NonQuery -Connection $connection -SqlText $sql
    } finally {
      $connection.Dispose()
    }
    break
  }

  'run-sql-file' {
    if ([string]::IsNullOrWhiteSpace($SqlFile)) {
      throw 'SqlFile is required for run-sql-file.'
    }

    $connection = New-SqlConnection -InitialCatalog $DatabaseName
    try {
      Invoke-SqlFile -Connection $connection -FilePath $SqlFile
    } finally {
      $connection.Dispose()
    }
    break
  }

  'load-state' {
    $connection = New-SqlConnection -InitialCatalog $DatabaseName
    try {
      $state = [ordered]@{
        users = Convert-TableToList -Table (Invoke-QueryTable -Connection $connection -SqlText 'SELECT id, username, password, full_name AS fullName, role, status, employee_id AS employeeId, failed_login_attempts AS failedLoginAttempts, lockout_until AS lockoutUntil, login_window_started_at AS loginWindowStartedAt, login_attempt_count AS loginAttemptCount FROM users ORDER BY id')
        departments = Convert-TableToList -Table (Invoke-QueryTable -Connection $connection -SqlText 'SELECT id, code, name, status, parent_department_id AS parentDepartmentId FROM departments ORDER BY id')
        employees = Convert-TableToList -Table (Invoke-QueryTable -Connection $connection -SqlText 'SELECT id, code, full_name AS fullName, email, phone, department_id AS departmentId, position, manager_id AS managerId, status FROM employees ORDER BY id')
        shifts = Convert-TableToList -Table (Invoke-QueryTable -Connection $connection -SqlText 'SELECT id, code, name, start_time AS startTime, end_time AS endTime, late_grace_minutes AS lateGraceMinutes FROM shifts ORDER BY id')
        schedules = Convert-TableToList -Table (Invoke-QueryTable -Connection $connection -SqlText 'SELECT id, employee_id AS employeeId, shift_id AS shiftId, work_date AS workDate, note FROM schedules ORDER BY id')
        attendances = Convert-TableToList -Table (Invoke-QueryTable -Connection $connection -SqlText 'SELECT id, employee_id AS employeeId, work_date AS workDate, check_in AS checkIn, check_out AS checkOut, status, source FROM attendances ORDER BY id')
        requests = Convert-TableToList -Table (Invoke-QueryTable -Connection $connection -SqlText 'SELECT id, employee_id AS employeeId, type, title, reason, from_date AS fromDate, to_date AS toDate, status, created_by AS createdBy, reviewer FROM requests ORDER BY id')
        auditLogs = Convert-TableToList -Table (Invoke-QueryTable -Connection $connection -SqlText 'SELECT id, action, entity, entity_id AS entityId, actor, actor_role AS actorRole, created_at AS createdAt, summary, metadata FROM audit_logs ORDER BY id DESC')
        faceEvents = Convert-TableToList -Table (Invoke-QueryTable -Connection $connection -SqlText 'SELECT id, employee_id AS employeeId, attendance_id AS attendanceId, device_code AS deviceCode, device_location AS deviceLocation, captured_at AS capturedAt, event_type AS eventType, recognition_status AS recognitionStatus, confidence, matched_label AS matchedLabel, processing_ms AS processingMs, note FROM face_events ORDER BY id DESC')
        passwordResetSessions = Convert-TableToList -Table (Invoke-QueryTable -Connection $connection -SqlText 'SELECT id, user_id AS userId, username, delivery_target AS deliveryTarget, otp_code AS otpCode, reset_token AS resetToken, created_at AS createdAt, expires_at AS expiresAt, verified_at AS verifiedAt, completed_at AS completedAt, attempts, status FROM password_reset_sessions ORDER BY id DESC')
        notifications = Convert-TableToList -Table (Invoke-QueryTable -Connection $connection -SqlText 'SELECT id, title, message, scope, department_id AS departmentId, employee_id AS employeeId, created_by AS createdBy, created_at AS createdAt, is_read_by_employee_ids AS isReadByEmployeeIds FROM notifications ORDER BY id DESC')
        attendanceDevices = Convert-TableToList -Table (Invoke-QueryTable -Connection $connection -SqlText 'SELECT id, code, name, location, type, status, last_sync_at AS lastSyncAt, note FROM attendance_devices ORDER BY id')
      }

      Write-Output ($state | ConvertTo-Json -Depth 10 -Compress)
    } finally {
      $connection.Dispose()
    }
    break
  }

  'sync-database' {
    if ([string]::IsNullOrWhiteSpace($InputJsonPath)) {
      throw 'InputJsonPath is required for sync-database.'
    }

    $database = Get-Content -Raw -Path $InputJsonPath | ConvertFrom-Json
    $connection = New-SqlConnection -InitialCatalog $DatabaseName
    $transaction = $connection.BeginTransaction()

    try {
      $deleteOrder = @(
        'password_reset_sessions',
        'face_events',
        'audit_logs',
        'requests',
        'attendances',
        'schedules',
        'notifications',
        'attendance_devices',
        'users',
        'employees',
        'shifts',
        'departments'
      )

      foreach ($tableName in $deleteOrder) {
        Invoke-NonQuery -Connection $connection -Transaction $transaction -SqlText "DELETE FROM $tableName"
      }

      Insert-Records -Connection $connection -Transaction $transaction -TableName 'departments' -Columns @(
        @{ Column = 'id'; Property = 'id' },
        @{ Column = 'code'; Property = 'code' },
        @{ Column = 'name'; Property = 'name' },
        @{ Column = 'status'; Property = 'status' },
        @{ Column = 'parent_department_id'; Property = 'parentDepartmentId' }
      ) -Records @($database.departments)

      Insert-Records -Connection $connection -Transaction $transaction -TableName 'employees' -Columns @(
        @{ Column = 'id'; Property = 'id' },
        @{ Column = 'code'; Property = 'code' },
        @{ Column = 'full_name'; Property = 'fullName' },
        @{ Column = 'email'; Property = 'email' },
        @{ Column = 'phone'; Property = 'phone' },
        @{ Column = 'department_id'; Property = 'departmentId' },
        @{ Column = 'position'; Property = 'position' },
        @{ Column = 'manager_id'; Property = 'managerId' },
        @{ Column = 'status'; Property = 'status' }
      ) -Records @($database.employees)

      Insert-Records -Connection $connection -Transaction $transaction -TableName 'users' -Columns @(
        @{ Column = 'id'; Property = 'id' },
        @{ Column = 'username'; Property = 'username' },
        @{ Column = 'password'; Property = 'password' },
        @{ Column = 'full_name'; Property = 'fullName' },
        @{ Column = 'role'; Property = 'role' },
        @{ Column = 'status'; Property = 'status' },
        @{ Column = 'employee_id'; Property = 'employeeId' },
        @{ Column = 'failed_login_attempts'; Property = 'failedLoginAttempts' },
        @{ Column = 'lockout_until'; Property = 'lockoutUntil' },
        @{ Column = 'login_window_started_at'; Property = 'loginWindowStartedAt' },
        @{ Column = 'login_attempt_count'; Property = 'loginAttemptCount' }
      ) -Records @($database.users)

      Insert-Records -Connection $connection -Transaction $transaction -TableName 'shifts' -Columns @(
        @{ Column = 'id'; Property = 'id' },
        @{ Column = 'code'; Property = 'code' },
        @{ Column = 'name'; Property = 'name' },
        @{ Column = 'start_time'; Property = 'startTime' },
        @{ Column = 'end_time'; Property = 'endTime' },
        @{ Column = 'late_grace_minutes'; Property = 'lateGraceMinutes' }
      ) -Records @($database.shifts)

      Insert-Records -Connection $connection -Transaction $transaction -TableName 'schedules' -Columns @(
        @{ Column = 'id'; Property = 'id' },
        @{ Column = 'employee_id'; Property = 'employeeId' },
        @{ Column = 'shift_id'; Property = 'shiftId' },
        @{ Column = 'work_date'; Property = 'workDate' },
        @{ Column = 'note'; Property = 'note' }
      ) -Records @($database.schedules)

      Insert-Records -Connection $connection -Transaction $transaction -TableName 'attendances' -Columns @(
        @{ Column = 'id'; Property = 'id' },
        @{ Column = 'employee_id'; Property = 'employeeId' },
        @{ Column = 'work_date'; Property = 'workDate' },
        @{ Column = 'check_in'; Property = 'checkIn' },
        @{ Column = 'check_out'; Property = 'checkOut' },
        @{ Column = 'status'; Property = 'status' },
        @{ Column = 'source'; Property = 'source' }
      ) -Records @($database.attendances)

      Insert-Records -Connection $connection -Transaction $transaction -TableName 'requests' -Columns @(
        @{ Column = 'id'; Property = 'id' },
        @{ Column = 'employee_id'; Property = 'employeeId' },
        @{ Column = 'type'; Property = 'type' },
        @{ Column = 'title'; Property = 'title' },
        @{ Column = 'reason'; Property = 'reason' },
        @{ Column = 'from_date'; Property = 'fromDate' },
        @{ Column = 'to_date'; Property = 'toDate' },
        @{ Column = 'status'; Property = 'status' },
        @{ Column = 'created_by'; Property = 'createdBy' },
        @{ Column = 'reviewer'; Property = 'reviewer' }
      ) -Records @($database.requests)

      Insert-Records -Connection $connection -Transaction $transaction -TableName 'audit_logs' -Columns @(
        @{ Column = 'id'; Property = 'id' },
        @{ Column = 'action'; Property = 'action' },
        @{ Column = 'entity'; Property = 'entity' },
        @{ Column = 'entity_id'; Property = 'entityId' },
        @{ Column = 'actor'; Property = 'actor' },
        @{ Column = 'actor_role'; Property = 'actorRole' },
        @{ Column = 'created_at'; Property = 'createdAt' },
        @{ Column = 'summary'; Property = 'summary' },
        @{ Column = 'metadata'; Property = 'metadata'; Json = $true }
      ) -Records @($database.auditLogs)

      Insert-Records -Connection $connection -Transaction $transaction -TableName 'face_events' -Columns @(
        @{ Column = 'id'; Property = 'id' },
        @{ Column = 'employee_id'; Property = 'employeeId' },
        @{ Column = 'attendance_id'; Property = 'attendanceId' },
        @{ Column = 'device_code'; Property = 'deviceCode' },
        @{ Column = 'device_location'; Property = 'deviceLocation' },
        @{ Column = 'captured_at'; Property = 'capturedAt' },
        @{ Column = 'event_type'; Property = 'eventType' },
        @{ Column = 'recognition_status'; Property = 'recognitionStatus' },
        @{ Column = 'confidence'; Property = 'confidence' },
        @{ Column = 'matched_label'; Property = 'matchedLabel' },
        @{ Column = 'processing_ms'; Property = 'processingMs' },
        @{ Column = 'note'; Property = 'note' }
      ) -Records @($database.faceEvents)

      Insert-Records -Connection $connection -Transaction $transaction -TableName 'password_reset_sessions' -Columns @(
        @{ Column = 'id'; Property = 'id' },
        @{ Column = 'user_id'; Property = 'userId' },
        @{ Column = 'username'; Property = 'username' },
        @{ Column = 'delivery_target'; Property = 'deliveryTarget' },
        @{ Column = 'otp_code'; Property = 'otpCode' },
        @{ Column = 'reset_token'; Property = 'resetToken' },
        @{ Column = 'created_at'; Property = 'createdAt' },
        @{ Column = 'expires_at'; Property = 'expiresAt' },
        @{ Column = 'verified_at'; Property = 'verifiedAt' },
        @{ Column = 'completed_at'; Property = 'completedAt' },
        @{ Column = 'attempts'; Property = 'attempts' },
        @{ Column = 'status'; Property = 'status' }
      ) -Records @($database.passwordResetSessions)

      Insert-Records -Connection $connection -Transaction $transaction -TableName 'notifications' -Columns @(
        @{ Column = 'id'; Property = 'id' },
        @{ Column = 'title'; Property = 'title' },
        @{ Column = 'message'; Property = 'message' },
        @{ Column = 'scope'; Property = 'scope' },
        @{ Column = 'department_id'; Property = 'departmentId' },
        @{ Column = 'employee_id'; Property = 'employeeId' },
        @{ Column = 'created_by'; Property = 'createdBy' },
        @{ Column = 'created_at'; Property = 'createdAt' },
        @{ Column = 'is_read_by_employee_ids'; Property = 'isReadByEmployeeIds'; Json = $true }
      ) -Records @($database.notifications)

      Insert-Records -Connection $connection -Transaction $transaction -TableName 'attendance_devices' -Columns @(
        @{ Column = 'id'; Property = 'id' },
        @{ Column = 'code'; Property = 'code' },
        @{ Column = 'name'; Property = 'name' },
        @{ Column = 'location'; Property = 'location' },
        @{ Column = 'type'; Property = 'type' },
        @{ Column = 'status'; Property = 'status' },
        @{ Column = 'last_sync_at'; Property = 'lastSyncAt' },
        @{ Column = 'note'; Property = 'note' }
      ) -Records @($database.attendanceDevices)

      $transaction.Commit()
    } catch {
      $transaction.Rollback()
      throw
    } finally {
      $transaction.Dispose()
      $connection.Dispose()
    }
    break
  }
}

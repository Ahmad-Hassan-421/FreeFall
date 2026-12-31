$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$ae = [System.Windows.Automation.AutomationElement]
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$types = [System.Windows.Automation.ControlType]

function Get-Target($element) {
  $data = $element.Current
  if (-not $data.IsEnabled -or $data.IsOffscreen) { return }
  $rect = $data.BoundingRectangle
  if ($rect.IsEmpty -or $rect.Width -lt 3 -or $rect.Height -lt 3) { return }
  $point = New-Object System.Windows.Point
  if (-not $element.TryGetClickablePoint([ref]$point)) {
    $point = New-Object System.Windows.Point ($rect.X + $rect.Width / 2), ($rect.Y + $rect.Height / 2)
  }
  return @{ x = [int][Math]::Round($point.X); y = [int][Math]::Round($point.Y); focused = $data.HasKeyboardFocus }
}

function Is-Control($data, $kind) {
  if ($kind -eq 'icon') {
    return $data.ControlType -eq $types::Button -and (
      $data.AutomationId -match '^Appid:\s*Chrome$' -or $data.Name -match '^Google Chrome(?:$|\s*[-–])'
    )
  }
  if ($kind -eq 'newTab') {
    return $data.ControlType -eq $types::Button -and (
      $data.ClassName -match '^(?:NewTabButton|NewTabButtonView)$' -or
      $data.AutomationId -eq 'NewTabButton' -or $data.Name -eq 'New tab'
    )
  }
  return $data.ControlType -eq $types::Edit -and (
    $data.ClassName -eq 'OmniboxViewViews' -or $data.AutomationId -eq 'addressEditBox' -or
    $data.Name -eq 'Address and search bar'
  )
}

if ($env:FREEFALL_CHROME_POINT_KIND) {
  $kind = $env:FREEFALL_CHROME_POINT_KIND
  $point = [System.Windows.Point]::new([int]$env:FREEFALL_CHROME_POINT_X, [int]$env:FREEFALL_CHROME_POINT_Y)
  $under = $ae::FromPoint($point)
  for ($i = 0; $null -ne $under -and $i -lt 5; $i++) {
    $info = $under.Current
    if (Is-Control $info $kind) {
      @{ valid = ($info.IsEnabled -and -not $info.IsOffscreen -and $info.BoundingRectangle.Contains($point)) } |
        ConvertTo-Json -Compress
      exit
    }
    if ($info.ControlType -eq $types::Document) { break }
    $under = $walker.GetParent($under)
  }
  '{"valid":false}'
  exit
}

$root = $ae::FromHandle([IntPtr][long]$env:FREEFALL_CHROME_WINDOW)
$queue = New-Object 'System.Collections.Generic.Queue[System.Windows.Automation.AutomationElement]'
$queue.Enqueue($root)
$result = @{}
for ($i = 0; $queue.Count -gt 0 -and $i -lt 320; $i++) {
  $element = $queue.Dequeue()
  $data = $element.Current
  if ($data.ControlType -eq $types::Document) { continue }
  if ($env:FREEFALL_CHROME_SCAN -eq 'taskbar') {
    if ($data.ControlType -eq $types::Button -and (
      $data.AutomationId -match '^Appid:\s*Chrome$' -or $data.Name -match '^Google Chrome(?:$|\s*[-–])'
    )) {
      $target = Get-Target $element
      if ($null -ne $target) { $result.icon = $target; break }
    }
  } else {
    if ($data.ControlType -eq $types::Button -and (
      $data.ClassName -match '^(?:NewTabButton|NewTabButtonView)$' -or
      $data.AutomationId -eq 'NewTabButton' -or $data.Name -eq 'New tab'
    )) {
      $target = Get-Target $element
      if ($null -ne $target) { $result.newTab = $target }
    }
    if ($data.ControlType -eq $types::Edit -and (
      $data.ClassName -eq 'OmniboxViewViews' -or $data.AutomationId -eq 'addressEditBox' -or
      $data.Name -eq 'Address and search bar'
    )) {
      $target = Get-Target $element
      if ($null -ne $target) {
        $result.address = $target
        if ($env:FREEFALL_CHROME_EXPECT) {
          $pattern = [System.Windows.Automation.ValuePattern]::Pattern
          $value = $element.GetCurrentPattern($pattern).Current.Value
          $result.addressMatches = ($value -eq $env:FREEFALL_CHROME_EXPECT)
        }
      }
    }
    if ($result.address -and ($env:FREEFALL_CHROME_SCAN -eq 'address' -or $result.newTab)) { break }
  }
  try {
    $child = $walker.GetFirstChild($element)
    while ($null -ne $child -and $queue.Count -lt 320) {
      $queue.Enqueue($child)
      $child = $walker.GetNextSibling($child)
    }
  } catch [System.Windows.Automation.ElementNotAvailableException] {}
}
$result | ConvertTo-Json -Compress

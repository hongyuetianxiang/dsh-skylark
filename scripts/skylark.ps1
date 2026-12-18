# skylark.ps1 — dsh-skylark 的 Windows 原生感知/执行引擎（UI Automation）
# 用法 A（单次）: pwsh -NoProfile -File skylark.ps1 -SpecB64 <base64(utf8 json)>
# 用法 B（常驻）: pwsh -NoProfile -File skylark.ps1 -Daemon   （stdin 每行一个 base64 spec，stdout 每行一个 JSON）
param(
  [string]$SpecB64,
  [switch]$Daemon
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms

if (-not ('SkylarkNative' -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class SkylarkNative {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
}

$AE = [System.Windows.Automation.AutomationElement]
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker

function Get-Rect($el) {
  try {
    $r = $el.Current.BoundingRectangle
    if ([double]::IsInfinity($r.Left) -or [double]::IsNaN($r.Width)) { return $null }
    return @([int]$r.Left, [int]$r.Top, [int]$r.Width, [int]$r.Height)
  } catch { return $null }
}

function Get-ElementInfo($el, [int]$idx) {
  $info = [ordered]@{ i = $idx }
  try { $ct = $el.Current.ControlType.ProgrammaticName -replace '^ControlType\.', '' } catch { $ct = 'Unknown' }
  $info.t = $ct
  try { $n = $el.Current.Name; if ($n) { $info.n = if ($n.Length -gt 70) { $n.Substring(0, 70) + '…' } else { $n } } } catch {}
  try { $id = $el.Current.AutomationId; if ($id) { $info.id = $id } } catch {}
  $r = Get-Rect $el
  if ($r) { $info.r = $r }
  try { if (-not $el.Current.IsEnabled) { $info.dis = $true } } catch {}
  try { if ($el.Current.IsOffscreen) { $info.off = $true } } catch {}

  $pat = @()
  $p = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $pat += 'invoke' }
  $p = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) {
    $pat += 'value'
    try {
      if (-not $p.Current.IsPassword) {
        $v = [string]$p.Current.Value
        if ($v.Length -gt 120) { $v = $v.Substring(0, 120) + '…' }
        if ($v) { $info.val = $v }
      } else { $info.pw = $true }
      if ($p.Current.IsReadOnly) { $info.ro = $true }
    } catch {}
  }
  $p = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$p)) {
    $pat += 'toggle'
    try { $info.tog = [string]$p.Current.ToggleState } catch {}
  }
  $p = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$p)) {
    $pat += 'select'
    try { if ($p.Current.IsSelected) { $info.sel = $true } } catch {}
  }
  $p = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$p)) {
    $pat += 'expand'
    try { $info.exp = [string]$p.Current.ExpandCollapseState } catch {}
  }
  if ($pat.Count -gt 0) { $info.pat = $pat }
  return $info
}

function Get-WindowByElement($el) {
  $hw = [IntPtr]$el.Current.NativeWindowHandle
  if ($hw -eq [IntPtr]::Zero) {
    try { $w = $el.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern); if ($w) { $hw = [IntPtr]$w.Current.NativeWindowHandle } } catch {}
  }
  $rect = Get-Rect $el
  $title = ''
  try { $title = [string]$el.Current.Name } catch {}
  $pidVal = 0
  try { $pidVal = [int]$el.Current.ProcessId } catch {}
  $proc = ''
  if ($pidVal -gt 0) { try { $proc = (Get-Process -Id $pidVal -ErrorAction SilentlyContinue).ProcessName } catch {} }
  $cls = ''
  try { $cls = [string]$el.Current.ClassName } catch {}
  $win = [ordered]@{ title = $title; pid = $pidVal; proc = $proc; cls = $cls; hwnd = [int64]$hw }
  if ($rect) { $win.rect = $rect }
  return $win
}

function Get-TopWindows() {
  $root = $AE::RootElement
  $cond = [System.Windows.Automation.Condition]::TrueCondition
  $kids = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
  $out = @()
  foreach ($k in $kids) {
    try {
      $n = [string]$k.Current.Name
      $cls = [string]$k.Current.ClassName
      if (-not $n -and $cls -notmatch 'Cabinet|Chrome|Notepad|ApplicationFrame') { continue }
      $w = Get-WindowByElement $k
      if ($w.hwnd -ne 0) { $out += $w }
    } catch {}
  }
  return $out
}

function Resolve-TargetWindow($spec) {
  $sel = ''
  if ($spec.PSObject.Properties.Name -contains 'window' -and $spec.window) { $sel = [string]$spec.window }
  if (-not $sel -or $sel -eq 'active') {
    $hw = [SkylarkNative]::GetForegroundWindow()
    if ($hw -eq [IntPtr]::Zero) { throw 'no foreground window' }
    return $AE::FromHandle($hw)
  }
  $wins = Get-TopWindows
  foreach ($w in $wins) {
    if ($w.title -and ($w.title -match $sel)) {
      try { return $AE::FromHandle([IntPtr]$w.hwnd) } catch {}
    }
  }
  throw "window not found: $sel"
}

function Get-Snapshot($winEl, [int]$maxElements, [int]$maxDepth) {
  $script:skCount = 0
  $script:skElems = New-Object System.Collections.ArrayList
  $script:skTrunc = $false

  function WalkNode($node, [int]$depth) {
    if ($script:skCount -ge $maxElements) { $script:skTrunc = $true; return }
    $script:skCount++
    try { [void]$script:skElems.Add((Get-ElementInfo $node $script:skCount)) } catch {}
    if ($depth -ge $maxDepth) { return }
    try {
      $child = $walker.GetFirstChild($node)
      while ($child -ne $null) {
        WalkNode $child ($depth + 1)
        if ($script:skCount -ge $maxElements) { $script:skTrunc = $true; break }
        $child = $walker.GetNextSibling($child)
      }
    } catch {}
  }

  WalkNode $winEl 0
  return @{ elements = $script:skElems; truncated = $script:skTrunc; total = $script:skCount }
}

function Get-SnapshotFromHandle([IntPtr]$hwnd, [int]$maxElements, [int]$maxDepth) {
  $winEl = $AE::FromHandle($hwnd)
  $w = Get-WindowByElement $winEl
  $snap = Get-Snapshot $winEl $maxElements $maxDepth
  return @{ window = $w; elements = $snap.elements; truncated = $snap.truncated; total = $snap.total }
}

function Find-ElementByRef([IntPtr]$hwnd, [string]$ref, [int]$maxElements, [int]$maxDepth) {
  $n = 0
  if ($ref -match '^e?(\d+)$') { $n = [int]$Matches[1] } else { throw "bad ref: $ref" }
  $winEl = $AE::FromHandle($hwnd)
  $script:skTarget = $null
  $script:skRefCount = 0
  function WalkFind($node, [int]$depth) {
    if ($script:skRefCount -ge $maxElements) { return }
    $script:skRefCount++
    if ($script:skRefCount -eq $n) { $script:skTarget = $node; return }
    if ($depth -ge $maxDepth) { return }
    try {
      $child = $walker.GetFirstChild($node)
      while ($child -ne $null) {
        WalkFind $child ($depth + 1)
        if ($script:skTarget -ne $null) { return }
        if ($script:skRefCount -ge $maxElements) { return }
        $child = $walker.GetNextSibling($child)
      }
    } catch {}
  }
  WalkFind $winEl 0
  return $script:skTarget
}

function Find-ElementByName([IntPtr]$hwnd, [string]$name, [string]$ctrl) {
  $winEl = $AE::FromHandle($hwnd)
  $script:skHits = @()
  $script:skNameCount = 0
  $script:skNameMax = 400
  function WalkName($node, [int]$depth) {
    if ($script:skNameCount -ge $script:skNameMax -or $depth -gt 12) { return }
    $script:skNameCount++
    try {
      $nm = [string]$node.Current.Name
      $ct = $node.Current.ControlType.ProgrammaticName -replace '^ControlType\.', ''
      if ($nm -and $nm -ieq $name -and (-not $ctrl -or $ct -ieq $ctrl)) {
        if (-not $node.Current.IsOffscreen) { $script:skHits += $node }
      }
    } catch {}
    try {
      $c = $walker.GetFirstChild($node)
      while ($c -ne $null) { WalkName $c ($depth + 1); $c = $walker.GetNextSibling($c) }
    } catch {}
  }
  WalkName $winEl 0
  if ($script:skHits.Count -eq 0) { return $null }
  if ($script:skHits.Count -gt 1) { throw "ambiguous name '$name' ($($script:skHits.Count) matches); use a ref from sky_snapshot" }
  return $script:skHits[0]
}

function Send-Keys([string]$combo) {
  $parts = @($combo.ToLower() -split '\+' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
  if ($parts.Count -eq 0) { throw 'empty keys' }
  $map = @{
    'enter' = '{ENTER}'; 'return' = '{ENTER}'; 'esc' = '{ESC}'; 'escape' = '{ESC}'; 'tab' = '{TAB}'
    'space' = ' '; 'backspace' = '{BACKSPACE}'; 'del' = '{DELETE}'; 'delete' = '{DELETE}'
    'up' = '{UP}'; 'down' = '{DOWN}'; 'left' = '{LEFT}'; 'right' = '{RIGHT}'
    'home' = '{HOME}'; 'end' = '{END}'; 'pageup' = '{PGUP}'; 'pagedown' = '{PGDN}'; 'pgdn' = '{PGDN}'; 'pgup' = '{PGUP}'
    'insert' = '{INSERT}'; 'ins' = '{INSERT}'
    'plus' = '{+}'; 'minus' = '{-}'
  }
  $mods = ''
  $keyTok = $null
  foreach ($p in $parts) {
    if ($p -eq 'ctrl' -or $p -eq 'control') { $mods += '^' }
    elseif ($p -eq 'alt') { $mods += '%' }
    elseif ($p -eq 'shift') { $mods += '+' }
    elseif ($p -eq 'win' -or $p -eq 'meta' -or $p -eq 'super') { throw 'win key combos are not supported yet; use sky_act open <app> instead' }
    else { $keyTok = $p }
  }
  if (-not $keyTok) { throw 'no key in chord' }
  if ($map.ContainsKey($keyTok)) { $tok = $map[$keyTok] }
  elseif ($keyTok -match '^f([1-9]|1[0-2])$') { $tok = '{' + $keyTok.ToUpper() + '}' }
  elseif ($keyTok -match '^([a-z0-9])$') { $tok = $keyTok }
  elseif ($keyTok.Length -eq 1) { $tok = '{' + $keyTok + '}' }
  else { throw "unknown key: $keyTok" }
  [System.Windows.Forms.SendKeys]::SendWait($mods + $tok)
}

function Invoke-Element($el) {
  $p = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); return 'invoke' }
  $p = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$p)) { $p.Select(); return 'select' }
  $p = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$p)) { $p.Expand(); return 'expand' }
  $p = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$p)) { $p.Toggle(); return 'toggle' }
  throw 'element has no invoke/select/expand/toggle pattern; try click with its ref'
}

function Click-Point([int]$x, [int]$y, [string]$button, [bool]$double) {
  [void][SkylarkNative]::SetCursorPos($x, $y)
  Start-Sleep -Milliseconds 60
  $down = 0x0002; $up = 0x0004
  if ($button -eq 'right') { $down = 0x0008; $up = 0x0010 }
  $times = 1; if ($double) { $times = 2 }
  for ($i = 0; $i -lt $times; $i++) {
    [SkylarkNative]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 35
    [SkylarkNative]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
    if ($i -lt $times - 1) { Start-Sleep -Milliseconds 90 }
  }
}

function Invoke-Spec($spec) {
  try {
    $op = [string]$spec.op
    $maxEl = 80; $maxDep = 8
    if ($spec.PSObject.Properties.Name -contains 'maxElements' -and $spec.maxElements) { $maxEl = [int]$spec.maxElements }
    if ($spec.PSObject.Properties.Name -contains 'maxDepth' -and $spec.maxDepth) { $maxDep = [int]$spec.maxDepth }

    if ($op -eq 'ping') { return @{ ok = $true; op = 'ping'; pshost = $PSVersionTable.PSVersion.ToString(); os = [Environment]::OSVersion.VersionString } }

    if ($op -eq 'list') {
      $wins = @(Get-TopWindows)
      return @{ ok = $true; op = 'list'; windows = $wins; count = $wins.Count }
    }

    if ($op -eq 'snapshot') {
      $winEl = Resolve-TargetWindow $spec
      $w = Get-WindowByElement $winEl
      $snap = Get-Snapshot $winEl $maxEl $maxDep
      return @{ ok = $true; op = 'snapshot'; window = $w; elements = $snap.elements; truncated = $snap.truncated; total = $snap.total }
    }

    if ($op -eq 'act') {
      $winEl = Resolve-TargetWindow $spec
      $win = Get-WindowByElement $winEl
      $hwnd = [IntPtr]$win.hwnd
      $act = [string]$spec.action
      $res = [ordered]@{ ok = $true; op = 'act'; action = $act; windowBefore = $win }
      $targetEl = $null

      if ($spec.PSObject.Properties.Name -contains 'ref' -and $spec.ref) {
        $targetEl = Find-ElementByRef $hwnd ([string]$spec.ref) $maxEl $maxDep
        if ($null -eq $targetEl) { throw "ref not found: $($spec.ref)" }
      }
      elseif ($spec.PSObject.Properties.Name -contains 'name' -and $spec.name) {
        $ctrl = ''
        if ($spec.PSObject.Properties.Name -contains 'ctrl' -and $spec.ctrl) { $ctrl = [string]$spec.ctrl }
        $targetEl = Find-ElementByName $hwnd ([string]$spec.name) $ctrl
        if ($null -eq $targetEl) { throw "element not found by name: $($spec.name)" }
      }

      if ($act -eq 'wait') {
        $ms = 400; if ($spec.PSObject.Properties.Name -contains 'ms' -and $spec.ms) { $ms = [int]$spec.ms }
        Start-Sleep -Milliseconds $ms
      }
      elseif ($act -eq 'invoke') {
        if ($null -eq $targetEl) { throw 'invoke needs ref or name' }
        $res.how = Invoke-Element $targetEl
      }
      elseif ($act -eq 'click') {
        $btn = 'left'; if ($spec.PSObject.Properties.Name -contains 'button' -and $spec.button) { $btn = [string]$spec.button }
        $dbl = $false; if ($spec.PSObject.Properties.Name -contains 'double' -and $spec.double) { $dbl = [bool]$spec.double }
        if ($null -ne $targetEl) {
          $r = Get-Rect $targetEl
          if (-not $r) { throw 'target has no rect' }
          Click-Point ([int]($r[0] + $r[2] / 2)) ([int]($r[1] + $r[3] / 2)) $btn $dbl
          $res.how = 'mouse@center'
        }
        elseif (($spec.PSObject.Properties.Name -contains 'x') -and ($spec.PSObject.Properties.Name -contains 'y')) {
          Click-Point ([int]$spec.x) ([int]$spec.y) $btn $dbl
          $res.how = 'mouse@xy'
        }
        else { throw 'click needs ref/name or x+y' }
      }
      elseif ($act -eq 'setValue') {
        if ($null -eq $targetEl) { throw 'setValue needs ref or name' }
        $p = $null
        if (-not $targetEl.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) { throw 'element has no ValuePattern' }
        $p.SetValue([string]$spec.text)
        $res.how = 'valuePattern'
      }
      elseif ($act -eq 'focus') {
        if ($null -eq $targetEl) { throw 'focus needs ref or name' }
        $targetEl.SetFocus()
        $res.how = 'setFocus'
      }
      elseif ($act -eq 'type') {
        if ($null -ne $targetEl) { try { $targetEl.SetFocus() } catch {} }
        $text = ''
        if ($spec.PSObject.Properties.Name -contains 'text' -and $null -ne $spec.text) { $text = [string]$spec.text }
        if (-not $text) { throw 'type needs text' }
        Set-Clipboard -Value $text
        Start-Sleep -Milliseconds 100
        [System.Windows.Forms.SendKeys]::SendWait('^v')
        $res.how = 'clipboard-paste'
      }
      elseif ($act -eq 'key') {
        $keys = ''
        if ($spec.PSObject.Properties.Name -contains 'keys' -and $spec.keys) { $keys = [string]$spec.keys }
        if (-not $keys) { throw 'key needs keys' }
        Send-Keys $keys
        $res.how = 'sendkeys'
      }
      elseif ($act -eq 'scroll') {
        $dir = 'down'; if ($spec.PSObject.Properties.Name -contains 'dir' -and $spec.dir) { $dir = [string]$spec.dir }
        $amt = 3; if ($spec.PSObject.Properties.Name -contains 'amount' -and $spec.amount) { $amt = [int]$spec.amount }
        $delta = -120 * $amt
        if ($dir -eq 'up') { $delta = 120 * $amt }
        $r = $win.rect
        if ($r) { [void][SkylarkNative]::SetCursorPos([int]($r[0] + $r[2] / 2), [int]($r[1] + $r[3] / 2)) }
        Start-Sleep -Milliseconds 60
        [SkylarkNative]::mouse_event(0x0800, 0, 0, $delta, [UIntPtr]::Zero)
        $res.how = 'mouse-wheel'
      }
      elseif ($act -eq 'open') {
        $app = ''
        if ($spec.PSObject.Properties.Name -contains 'app' -and $spec.app) { $app = [string]$spec.app }
        if (-not $app) { throw 'open needs app (exe name or URL)' }
        if ($app -match '^https?://') { Start-Process $app }
        else {
          $alias = @{ 'notepad' = 'notepad.exe'; '记事本' = 'notepad.exe'; 'calc' = 'calc.exe'; '计算器' = 'calc.exe'; 'explorer' = 'explorer.exe'; '资源管理器' = 'explorer.exe'; 'mspaint' = 'mspaint.exe'; '画图' = 'mspaint.exe' }
          if ($alias.ContainsKey($app.ToLower())) { $app = $alias[$app.ToLower()] }
          Start-Process $app
        }
        $res.how = 'start-process'
      }
      elseif ($act -eq 'window') {
        $mode = 'maximize'
        if ($spec.PSObject.Properties.Name -contains 'mode' -and $spec.mode) { $mode = [string]$spec.mode }
        $sw = @{ 'maximize' = 3; 'minimize' = 6; 'restore' = 9 }
        if (-not $sw.ContainsKey($mode)) { throw "unknown window mode: $mode" }
        [void][SkylarkNative]::ShowWindow($hwnd, $sw[$mode])
        $res.how = 'showwindow'
      }
      else { throw "unknown action: $act" }

      Start-Sleep -Milliseconds 180
      $fgHw = [SkylarkNative]::GetForegroundWindow()
      $after = Get-SnapshotFromHandle $fgHw $maxEl $maxDep
      $res.after = @{ window = $after.window; elements = $after.elements; truncated = $after.truncated; total = $after.total }
      try {
        $fe = $AE::FocusedElement
        if ($null -ne $fe) {
          $fi = Get-ElementInfo $fe 0
          $res.focused = @{ t = $fi.t; n = $fi.n; val = $fi.val }
        }
      } catch {}
      return $res
    }

    return @{ ok = $false; error = "unknown op: $op" }
  }
  catch {
    return @{ ok = $false; error = [string]$_.Exception.Message }
  }
}

if ($Daemon) {
  while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $line = $line.Trim()
    if (-not $line) { continue }
    try {
      $json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line))
      $spec = $json | ConvertFrom-Json
      $result = Invoke-Spec $spec
      [Console]::Out.WriteLine(($result | ConvertTo-Json -Depth 9 -Compress))
      [Console]::Out.Flush()
    } catch {
      $err = @{ ok = $false; error = [string]$_.Exception.Message } | ConvertTo-Json -Compress
      [Console]::Out.WriteLine($err); [Console]::Out.Flush()
    }
  }
  exit 0
}

try {
  $json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($SpecB64))
  $spec = $json | ConvertFrom-Json
  $result = Invoke-Spec $spec
  [Console]::Out.WriteLine(($result | ConvertTo-Json -Depth 9 -Compress))
} catch {
  $err = @{ ok = $false; error = [string]$_.Exception.Message } | ConvertTo-Json -Compress
  [Console]::Out.WriteLine($err)
}
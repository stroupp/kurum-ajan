export * as DesktopDriver from "./desktop-driver.js"

import { spawn, type ChildProcess } from "node:child_process"
import { createInterface } from "node:readline"

/**
 * Windows masaüstü uygulamalarını UI Automation ile yönetir: önce uygulamanın öğe ağacına bakar. Öğe ağacı yetmezse
 * izin verilen pencerenin görüntüsünü alır ve verilen noktaya tıklar; görüntüyü `eye.ts` yorumlar.
 * İşi uzun ömürlü bir PowerShell süreci yapar; istek ve yanıtlar satır başına bir JSON'dur.
 */

/** Dokunulmayan programlar ve nedeni. Kendi onay penceresi de buradadır: ajan kendi isteğini onaylayamaz. */
const BLOCKED: Record<string, string> = {
  "kurum-ajan": "ajanın kendi penceresi",
  msedge: "tarayıcı (browser aracını kullan)", msedgewebview2: "tarayıcı", chrome: "tarayıcı", firefox: "tarayıcı", brave: "tarayıcı", opera: "tarayıcı",
  // VS Code'da hem terminal hem de eklenti olarak çalışırken ajanın kendi onay düğmesi vardır.
  Code: "terminal ve ajanın kendi penceresi", "Code - Insiders": "terminal ve ajanın kendi penceresi", VSCodium: "terminal ve ajanın kendi penceresi",
  cmd: "terminal (shell aracını kullan)", powershell: "terminal", pwsh: "terminal", conhost: "terminal",
  WindowsTerminal: "terminal", OpenConsole: "terminal", mintty: "terminal", wsl: "terminal", putty: "terminal", MobaXterm: "terminal",
  KeePass: "parola yöneticisi", KeePassXC: "parola yöneticisi", "1Password": "parola yöneticisi", Bitwarden: "parola yöneticisi",
  CredentialUIBroker: "kimlik doğrulama penceresi", consent: "yönetici onayı", LogonUI: "oturum açma ekranı", LockApp: "kilit ekranı",
  SecHealthUI: "güvenlik ayarları", SystemSettings: "sistem ayarları", mmc: "yönetim konsolu", regedit: "kayıt defteri",
  Taskmgr: "görev yöneticisi", gpedit: "grup ilkesi", mstsc: "uzak masaüstü",
}
const blockedNames = new Map(Object.entries(BLOCKED).map(([key, value]) => [key.toLowerCase(), value]))
export const blockReason = (process: string) => blockedNames.get(process.toLowerCase())

// PowerShell 5.1 ile gelen .NET kitaplıkları yeter; C# derlenmez, dosya yazılmaz.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false
$stdin = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)
$stdout = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8)
$stdout.AutoFlush = $true
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, UIAutomationClientsideProviders, System.Windows.Forms, System.Drawing
# Fare ve ekran olceklemesi icin Windows Forms'un kendi ic cagrilari kullanilir; C# derlenmez.
$bind = [Reflection.BindingFlags]'NonPublic,Public,Static,Instance'
$forms = [System.Windows.Forms.Form].Assembly
$unsafe = $forms.GetType('System.Windows.Forms.UnsafeNativeMethods')
# UI Automation gercek piksel verir; surec de gercek pikselle calismali, yoksa olcekli ekranda yanlis yere tiklanir.
try { [void]$forms.GetType('System.Windows.Forms.SafeNativeMethods').GetMethod('SetProcessDpiAwarenessContext', $bind).Invoke($null, @([int]-4)) } catch {}
$inputType = $forms.GetType('System.Windows.Forms.NativeMethods+INPUT')
$unionType = $forms.GetType('System.Windows.Forms.NativeMethods+INPUTUNION')
$mouseType = $forms.GetType('System.Windows.Forms.NativeMethods+MOUSEINPUT')
# Eski Win32 denetimlerinin (dugme, metin kutusu) turunu ve desenlerini bu saglayici verir.
# Ilk cagri PowerShell icinde .NET'in bilinen bir hatasiyla duser ama varsayilan yuklemeyi kapatir; ikincisi kaydeder.
$providers = ([AppDomain]::CurrentDomain.GetAssemblies() | Where-Object { $_.GetName().Name -eq 'UIAutomationClientsideProviders' }).GetName()
try { [System.Windows.Automation.ClientSettings]::RegisterClientSideProviderAssembly($providers) } catch {
  try { [System.Windows.Automation.ClientSettings]::RegisterClientSideProviderAssembly($providers) } catch {}
}
$A = [System.Windows.Automation.AutomationElement]
$patterns = @{
  Invoke = [System.Windows.Automation.InvokePattern]::Pattern
  Toggle = [System.Windows.Automation.TogglePattern]::Pattern
  Value = [System.Windows.Automation.ValuePattern]::Pattern
  Select = [System.Windows.Automation.SelectionItemPattern]::Pattern
  Expand = [System.Windows.Automation.ExpandCollapsePattern]::Pattern
  Window = [System.Windows.Automation.WindowPattern]::Pattern
  Scroll = [System.Windows.Automation.ScrollItemPattern]::Pattern
}
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$script:refs = @{}

function Pattern($el, $name) { $found = $null; if ($el.TryGetCurrentPattern($patterns[$name], [ref]$found)) { $found } else { $null } }
function ProcName($id) { try { [System.Diagnostics.Process]::GetProcessById($id).ProcessName } catch { '' } }
function Windows() {
  $out = @()
  $el = $walker.GetFirstChild($A::RootElement)
  while ($el) {
    try {
      $c = $el.Current
      if ($c.Name -and -not $c.IsOffscreen) { $out += @{ handle = $c.NativeWindowHandle; title = $c.Name; process = (ProcName $c.ProcessId) } }
    } catch {}
    $el = $walker.GetNextSibling($el)
  }
  , $out
}
function FromHandle($handle) {
  try { $A::FromHandle([IntPtr][int64]$handle) } catch { throw 'Pencere artik yok; windows eylemiyle listeyi yenile.' }
}
function Visit($el, $depth) {
  if ($script:lines.Count -ge $script:limit -or $script:clock.ElapsedMilliseconds -gt 12000) { $script:cut = $true; return }
  try { $c = $el.Current } catch { return }
  $type = $c.ControlType.ProgrammaticName -replace '^ControlType\.', ''
  $name = ($c.Name -replace '\s+', ' ').Trim()
  if ($name.Length -gt 160) { $name = $name.Substring(0, 160) + '...' }
  $script:n++
  $ref = 'd' + $script:n
  $script:refs[$ref] = $el
  $line = ('  ' * [Math]::Min($depth, 12)) + '- ' + $type
  if ($name) { $line += ' "' + $name + '"' }
  $line += ' [' + $ref + ']'
  if ($c.AutomationId) { $line += ' id=' + $c.AutomationId }
  if ($c.IsPassword) { $line += ' (parola alani)' }
  else {
    $v = Pattern $el 'Value'
    if ($v) {
      $text = [string]$v.Current.Value
      if ($text -and $text -ne $c.Name) {
        if ($text.Length -gt 200) { $text = $text.Substring(0, 200) + '...' }
        $line += ' deger="' + ($text -replace '\s+', ' ') + '"'
      }
    }
  }
  $t = Pattern $el 'Toggle'
  if ($t) { $line += ' ' + $t.Current.ToggleState }
  if (-not $c.IsEnabled) { $line += ' disabled' }
  $keep = $name -or ($type -notin @('Pane', 'Group', 'Custom', 'Thumb', 'Separator'))
  if ($script:filter -and $line.IndexOf($script:filter, [StringComparison]::CurrentCultureIgnoreCase) -lt 0) { $keep = $false }
  if ($keep) { $script:lines.Add($line); $depth++ }
  $child = $walker.GetFirstChild($el)
  while ($child) { Visit $child $depth; $child = $walker.GetNextSibling($child) }
}
function Snapshot($handle, $filter, $limit) {
  $root = FromHandle $handle
  $script:refs = @{}
  $script:lines = New-Object System.Collections.Generic.List[string]
  $script:clock = [System.Diagnostics.Stopwatch]::StartNew()
  $script:n = 0; $script:cut = $false; $script:filter = $filter; $script:limit = $limit
  Visit $root 0
  if ($script:cut) { $script:lines.Add('... pencere buyuk, devami kesildi; filter ile daralt') }
  @{ text = ($script:lines -join [string][char]10) }
}
function Element($ref) {
  $el = $script:refs[$ref]
  if (-not $el) { throw ($ref + ' gecerli degil; yeni bir snapshot al.') }
  try { [void]$el.Current.ProcessId } catch { throw ($ref + ' artik ekranda yok; yeni bir snapshot al.') }
  $el
}
function Info($ref) {
  $c = (Element $ref).Current
  @{ name = $c.Name; type = ($c.ControlType.ProgrammaticName -replace '^ControlType\.', ''); process = (ProcName $c.ProcessId) }
}
function Focus($handle) {
  $el = FromHandle $handle
  $w = Pattern $el 'Window'
  if ($w -and $w.Current.WindowVisualState -eq 'Minimized') { $w.SetWindowVisualState('Normal') }
  try { $el.SetFocus() } catch {}
}
function Click($ref) {
  $el = Element $ref
  if (-not $el.Current.IsEnabled) { throw 'Oge devre disi.' }
  $s = Pattern $el 'Scroll'; if ($s) { try { $s.ScrollIntoView() } catch {} }
  $p = Pattern $el 'Invoke'; if ($p) { $p.Invoke(); return 'invoke' }
  $p = Pattern $el 'Select'; if ($p) { $p.Select(); return 'select' }
  $p = Pattern $el 'Toggle'; if ($p) { $p.Toggle(); return 'toggle' }
  $p = Pattern $el 'Expand'; if ($p) { if ($p.Current.ExpandCollapseState -eq 'Expanded') { $p.Collapse() } else { $p.Expand() }; return 'expand' }
  throw 'Bu oge dogrudan tiklanamiyor. Icindeki bir ogeyi dene ya da focus ve press ile klavyeden ilerle.'
}
function TopWindow($el) {
  $raw = [System.Windows.Automation.TreeWalker]::RawViewWalker
  while ($el) { $up = $raw.GetParent($el); if (-not $up -or $up -eq $A::RootElement) { return $el }; $el = $up }
}
function Area($handle) {
  $el = FromHandle $handle
  $r = [System.Drawing.Rectangle]::Round((New-Object System.Drawing.RectangleF ([single]$el.Current.BoundingRectangle.X), ([single]$el.Current.BoundingRectangle.Y), ([single]$el.Current.BoundingRectangle.Width), ([single]$el.Current.BoundingRectangle.Height)))
  $r = [System.Drawing.Rectangle]::Intersect($r, [System.Windows.Forms.SystemInformation]::VirtualScreen)
  if ($r.Width -lt 20 -or $r.Height -lt 20) { throw 'Pencere ekranda gorunmuyor.' }
  $r
}
# Noktadaki oge gercekten hedef pencerenin mi? Ustune binen baska bir pencereye tiklanmaz ve goruntusu alinmaz.
function At($handle, $x, $y) {
  $el = $A::FromPoint((New-Object System.Windows.Point $x, $y))
  $top = TopWindow $el
  $target = FromHandle $handle
  if ($top.Current.ProcessId -ne $target.Current.ProcessId) { return $null }
  # Ayni programin ayri, basligi olan penceresi de baska pencere sayilir; acilir listeler basliksizdir.
  if ($top.Current.NativeWindowHandle -ne $target.Current.NativeWindowHandle -and $top.Current.Name -and $top.Current.ControlType -eq [System.Windows.Automation.ControlType]::Window) { return $null }
  $el
}
function Capture($handle, $mark) {
  Focus $handle; Start-Sleep -Milliseconds 350
  $r = Area $handle
  foreach ($fx in 0.12, 0.5, 0.88) { foreach ($fy in 0.12, 0.5, 0.88) {
    if (-not (At $handle ($r.X + $r.Width * $fx) ($r.Y + $r.Height * $fy))) { throw 'Pencerenin ustunde baska bir pencere var; goruntu alinmadi. Kullanicidan hedef pencereyi one getirmesini iste.' }
  } }
  $scale = [Math]::Min(1.0, 1600.0 / [Math]::Max($r.Width, $r.Height))
  $full = New-Object System.Drawing.Bitmap $r.Width, $r.Height
  $g = [System.Drawing.Graphics]::FromImage($full)
  $g.CopyFromScreen($r.X, $r.Y, 0, 0, $full.Size)
  if ($mark) { $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::Red), 4; $g.DrawEllipse($pen, [int]($mark.x - $r.X - 22), [int]($mark.y - $r.Y - 22), 44, 44); $pen.Dispose() }
  $g.Dispose()
  $w = [int][Math]::Max(1, $r.Width * $scale); $h = [int][Math]::Max(1, $r.Height * $scale)
  $image = New-Object System.Drawing.Bitmap $full, $w, $h
  $full.Dispose()
  Encode $image @{ x = $r.X; y = $r.Y; width = $r.Width; height = $r.Height }
}
function Encode($image, $rect) {
  $stream = New-Object System.IO.MemoryStream
  $image.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
  $size = @{ width = $image.Width; height = $image.Height }
  $image.Dispose()
  @{ png = [Convert]::ToBase64String($stream.ToArray()); width = $size.width; height = $size.height; area = $rect }
}
# Tiklanacak noktanin yakin cekimi; ortasinda kirmizi arti vardir.
function Zoom($handle, $x, $y) {
  $s = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $r = [System.Drawing.Rectangle]::Intersect((New-Object System.Drawing.Rectangle ([int]$x - 190), ([int]$y - 90), 380, 180), $s)
  $image = New-Object System.Drawing.Bitmap ($r.Width * 2), ($r.Height * 2)
  $part = New-Object System.Drawing.Bitmap $r.Width, $r.Height
  $g = [System.Drawing.Graphics]::FromImage($part); $g.CopyFromScreen($r.X, $r.Y, 0, 0, $part.Size); $g.Dispose()
  $g = [System.Drawing.Graphics]::FromImage($image); $g.DrawImage($part, 0, 0, $image.Width, $image.Height)
  $cx = ([int]$x - $r.X) * 2; $cy = ([int]$y - $r.Y) * 2
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::Red), 2
  $g.DrawLine($pen, $cx - 14, $cy, $cx + 14, $cy); $g.DrawLine($pen, $cx, $cy - 14, $cx, $cy + 14)
  $pen.Dispose(); $g.Dispose(); $part.Dispose()
  Encode $image @{ x = $r.X; y = $r.Y; width = $r.Width; height = $r.Height }
}
function PointInfo($handle, $x, $y) {
  $el = At $handle $x $y
  if (-not $el) { throw 'O noktada baska bir pencere var; tiklanmadi.' }
  $c = $el.Current
  @{ name = [string]$c.Name; type = ($c.ControlType.ProgrammaticName -replace '^ControlType\.', ''); password = [bool]$c.IsPassword }
}
# Olaylar tek cagrida gider; Windows araya kullanicinin fare hareketini sokmaz. Her olay: bayrak, veri, x, y.
function Mouse($events) {
  $list = [Array]::CreateInstance($inputType, $events.Count)
  for ($n = 0; $n -lt $events.Count; $n++) {
    $m = [Activator]::CreateInstance($mouseType)
    $k = 0; foreach ($name in 'dwFlags', 'mouseData', 'dx', 'dy') { $mouseType.GetField($name, $bind).SetValue($m, [int]$events[$n][$k]); $k++ }
    $u = [Activator]::CreateInstance($unionType); $unionType.GetField('mi', $bind).SetValue($u, $m)
    $i = [Activator]::CreateInstance($inputType); $inputType.GetField('type', $bind).SetValue($i, 0); $inputType.GetField('inputUnion', $bind).SetValue($i, $u)
    $list.SetValue($i, $n)
  }
  $size = [System.Runtime.InteropServices.Marshal]::SizeOf([type]$inputType)
  if ($unsafe.GetMethod('SendInput', $bind).Invoke($null, @([uint32]$events.Count, $list, $size)) -ne $events.Count) { throw 'Windows fare hareketini kabul etmedi (yonetici yetkili pencere olabilir).' }
}
# Butun ekranlari kapsayan mutlak hareket (MOVE, ABSOLUTE, VIRTUALDESK); Windows ekrani 65536 parcaya boler.
function MoveEvent($x, $y) {
  $s = [System.Windows.Forms.SystemInformation]::VirtualScreen
  , @(0xC001, 0, [Math]::Ceiling(([int]$x - $s.X) * 65536 / $s.Width), [Math]::Ceiling(([int]$y - $s.Y) * 65536 / $s.Height))
}
function MoveTo($x, $y) { [void]$unsafe.GetMethod('SetCursorPos', $bind).Invoke($null, @([int]$x, [int]$y)); Start-Sleep -Milliseconds 90 }
function ClickAt($handle, $x, $y, $double) {
  Focus $handle; Start-Sleep -Milliseconds 200
  $info = PointInfo $handle $x $y
  MoveTo $x $y
  $press = @(2, 0, 0, 0), @(4, 0, 0, 0)
  Mouse (@(, (MoveEvent $x $y)) + $press + $(if ($double) { $press } else { @() }))
  Start-Sleep -Milliseconds 60
  $info
}
function Wheel($handle, $amount) {
  Focus $handle; Start-Sleep -Milliseconds 150
  $r = Area $handle
  $x = $r.X + $r.Width / 2; $y = $r.Y + $r.Height / 2
  if (-not (At $handle $x $y)) { throw 'Pencerenin ustunde baska bir pencere var.' }
  MoveTo $x $y
  Mouse @((MoveEvent $x $y), @(2048, $amount, 0, 0))
}
# Odaktaki alana yazar: once odagin hedef pencerede oldugu ve parola alani olmadigi denetlenir.
function TypeHere($handle, $text, $append) {
  $el = FromHandle $handle
  Guard $el
  if (-not $append) { [System.Windows.Forms.SendKeys]::SendWait('^a') }
  [System.Windows.Forms.SendKeys]::SendWait((Keys $text))
}
# SendKeys tusa basar; Caps Lock acikken harfler ters cikar. Klavyede tusu olan harfler onceden cevrilir.
function CapsSafe($text, $caps) {
  if (-not $caps) { return $text }
  $scan = $unsafe.GetMethod('VkKeyScan', $bind)
  # Turkce klavyede i ve noktasiz i ayri tuslardir; buyuk harfleri de ayridir.
  $culture = [System.Globalization.CultureInfo]$(if ([int]$scan.Invoke($null, @([char]0x131)) -eq -1) { '' } else { 'tr-TR' })
  -join ($text.ToCharArray() | ForEach-Object {
    if (-not [char]::IsLetter($_) -or [int]$scan.Invoke($null, @([char]$_)) -eq -1) { $_ }
    elseif ([char]::IsUpper($_)) { [char]::ToLower($_, $culture) } else { [char]::ToUpper($_, $culture) }
  })
}
function Keys($text) {
  $text = CapsSafe $text ([System.Windows.Forms.Control]::IsKeyLocked('CapsLock'))
  $keys = $text -replace '([+^%~(){}\[\]])', '{$1}'
  $keys.Replace([string][char]13, '').Replace([string][char]10, '{ENTER}')
}
function Guard($el) {
  $f = $A::FocusedElement
  if (-not $f -or $f.Current.ProcessId -ne $el.Current.ProcessId) { throw 'Klavye odagi hedef pencerede degil; yazma yapilmadi.' }
  if ($f.Current.IsPassword) { throw 'Odak bir parola alaninda; yazma yapilmadi.' }
}
function TypeText($ref, $text, $append) {
  $el = Element $ref
  if ($el.Current.IsPassword) { throw 'Parola alanina yazilmaz; kullanicidan kendisinin girmesini iste.' }
  if (-not $el.Current.IsEnabled) { throw 'Oge devre disi.' }
  $v = Pattern $el 'Value'
  if ($v -and -not $v.Current.IsReadOnly) {
    if ($append) { $text = [string]$v.Current.Value + $text }
    $v.SetValue($text)
    return 'value'
  }
  $el.SetFocus(); Start-Sleep -Milliseconds 120; Guard $el
  if (-not $append) { [System.Windows.Forms.SendKeys]::SendWait('^a') }
  [System.Windows.Forms.SendKeys]::SendWait((Keys $text))
  'keys'
}
function Press($handle, $keys) {
  $el = FromHandle $handle
  Focus $handle; Start-Sleep -Milliseconds 150; Guard $el
  [System.Windows.Forms.SendKeys]::SendWait($keys)
}
$stdout.WriteLine('{"ready":true}')
while ($null -ne ($line = $stdin.ReadLine())) {
  if (-not $line) { continue }
  $id = 0
  try {
    $q = $line | ConvertFrom-Json
    $id = $q.id
    $r = switch ($q.op) {
      'windows' { @{ windows = (Windows) } }
      'snapshot' { Snapshot $q.handle $q.filter $q.limit }
      'capture' { Capture $q.handle $q.mark }
      'zoom' { Zoom $q.handle $q.x $q.y }
      'point' { PointInfo $q.handle $q.x $q.y }
      'clickAt' { ClickAt $q.handle $q.x $q.y $q.double }
      'wheel' { Wheel $q.handle $q.amount; @{ ok = $true } }
      'typeHere' { TypeHere $q.handle $q.text $q.append; @{ ok = $true } }
      'info' { Info $q.ref }
      'focus' { Focus $q.handle; @{ ok = $true } }
      'click' { @{ how = (Click $q.ref) } }
      'type' { @{ how = (TypeText $q.ref $q.text $q.append) } }
      'press' { Press $q.handle $q.keys; @{ ok = $true } }
      default { throw 'bilinmeyen islem' }
    }
    $stdout.WriteLine((@{ id = $id; result = $r } | ConvertTo-Json -Depth 6 -Compress))
  } catch {
    $stdout.WriteLine((@{ id = $id; error = [string]$_.Exception.Message } | ConvertTo-Json -Compress))
  }
}
`

const SPECIAL: Record<string, string> = {
  enter: "{ENTER}", tab: "{TAB}", escape: "{ESC}", esc: "{ESC}", backspace: "{BACKSPACE}", delete: "{DELETE}", space: " ", insert: "{INSERT}",
  home: "{HOME}", end: "{END}", pageup: "{PGUP}", pagedown: "{PGDN}", arrowup: "{UP}", arrowdown: "{DOWN}", arrowleft: "{LEFT}", arrowright: "{RIGHT}",
}

/** "Control+S" gibi bir birleşimi SendKeys biçimine çevirir. Windows tuşu ve Alt+F4 desteklenmez. */
export function toSendKeys(combination: string): string {
  const parts = combination.split("+").map((part) => part.trim().toLowerCase())
  const last = parts.pop() ?? ""
  let prefix = ""
  for (const part of parts) {
    if (part === "control" || part === "ctrl") prefix += "^"
    else if (part === "shift") prefix += "+"
    else if (part === "alt") prefix += "%"
    else throw new Error(`Desteklenmeyen tuş: ${combination}`)
  }
  if (last === "f4" && prefix.includes("%")) throw new Error("Alt+F4 kullanılmaz; pencerenin kendi kapatma düğmesine click yap.")
  const key = SPECIAL[last] ?? (/^f([1-9]|1[0-2])$/.test(last) ? `{${last.toUpperCase()}}` : /^[\p{L}\p{N}]$/u.test(last) ? last : undefined)
  if (key === undefined) throw new Error(`Desteklenmeyen tuş: ${combination}`)
  return prefix + key
}

export interface Shot {
  readonly png: string
  readonly width: number
  readonly height: number
  /** Görüntünün ekrandaki yeri, gerçek piksel. */
  readonly area: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
}
export interface Point {
  readonly x: number
  readonly y: number
}

export interface Window {
  readonly handle: number
  readonly title: string
  readonly process: string
}

class Driver {
  private child?: ChildProcess
  private ready?: Promise<void>
  private next = 1
  private readonly waiting = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>()
  private queue: Promise<unknown> = Promise.resolve()
  /** Snapshot'ı alınmış pencere; ref numaraları buna aittir. */
  current?: Window

  exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work)
    this.queue = next.catch(() => {})
    return next
  }

  private start() {
    return (this.ready ??= new Promise<void>((resolve, reject) => {
      const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Sta", "-Command", SCRIPT], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] })
      this.child = child
      const stop = () => child.kill()
      process.once("exit", stop)
      let errors = ""
      let ended = false
      child.stderr!.on("data", (chunk) => (errors = (errors + chunk).slice(-2000)))
      const end = (message: string) => {
        if (ended) return
        ended = true
        process.off("exit", stop)
        this.ready = undefined
        this.child = undefined
        const error = new Error(
          /ConstrainedLanguage|language mode|dil modu/i.test(errors)
            ? "Kurum politikası PowerShell'i kısıtlı modda tutuyor; masaüstü kontrolü bu bilgisayarda çalışmaz."
            : `${message}${errors ? `: ${errors.trim().split("\n")[0]}` : ""}`,
        )
        reject(error)
        for (const entry of this.waiting.values()) entry.reject(error)
        this.waiting.clear()
      }
      child.once("error", (error) => end(`PowerShell başlatılamadı (${error.message})`))
      child.once("exit", () => end("Masaüstü yardımcısı kapandı"))
      createInterface({ input: child.stdout! }).on("line", (line) => {
        let message: any
        try {
          message = JSON.parse(line)
        } catch {
          return
        }
        if (message.ready) return resolve()
        const entry = this.waiting.get(message.id)
        this.waiting.delete(message.id)
        if (message.error) entry?.reject(new Error(message.error))
        else entry?.resolve(message.result)
      })
    }))
  }

  private async send(op: string, params: Record<string, unknown> = {}): Promise<any> {
    await this.start()
    const id = this.next++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        // Yanıt vermeyen bir uygulama UI Automation'ı kilitleyebilir; yardımcı sonraki çağrıda yeniden başlar.
        this.child?.kill()
        reject(new Error("Uygulama yanıt vermedi (20 sn)."))
      }, 20_000)
      this.waiting.set(id, {
        resolve: (value) => (clearTimeout(timer), resolve(value)),
        reject: (error) => (clearTimeout(timer), reject(error)),
      })
      this.child!.stdin!.write(JSON.stringify({ id, op, ...params }) + "\n")
    })
  }

  async windows(): Promise<Window[]> {
    const { windows } = await this.send("windows")
    return ([] as Window[]).concat(windows ?? [])
  }

  /** Başlığa ya da program adına göre tek bir pencere bulur. */
  async find(query: string): Promise<Window> {
    const list = await this.windows()
    const lower = (value: string) => value.toLocaleLowerCase("tr")
    const exact = list.filter((item) => lower(item.title) === lower(query) || String(item.handle) === query)
    const found = exact.length ? exact : list.filter((item) => lower(item.title).includes(lower(query)) || lower(item.process) === lower(query))
    if (found.length === 0) throw new Error(`"${query}" penceresi yok. windows eylemiyle listeye bak.`)
    if (found.length > 1) throw new Error(`"${query}" birden çok pencereye uyuyor: ${found.map((item) => `"${item.title}" (${item.handle})`).join(", ")}. Numarasıyla seç.`)
    return found[0]!
  }

  async snapshot(window: Window, filter?: string, limit = 220): Promise<string> {
    const result = await this.send("snapshot", { handle: window.handle, filter: filter ?? "", limit })
    this.current = window
    return result.text
  }

  info = (ref: string): Promise<{ name: string; type: string; process: string }> => this.send("info", { ref })
  click = (ref: string) => this.send("click", { ref })
  type = (ref: string, text: string, append: boolean) => this.send("type", { ref, text, append })
  focus = (window: Window) => this.send("focus", { handle: window.handle })
  press = async (window: Window, combination: string) => this.send("press", { handle: window.handle, keys: toSendKeys(combination) })
  capture = (window: Window, mark?: Point): Promise<Shot> => this.send("capture", { handle: window.handle, mark })
  zoom = (window: Window, point: Point): Promise<Shot> => this.send("zoom", { handle: window.handle, ...point })
  point = (window: Window, point: Point): Promise<{ name: string; type: string; password: boolean }> => this.send("point", { handle: window.handle, ...point })
  clickAt = (window: Window, point: Point, double: boolean) => this.send("clickAt", { handle: window.handle, ...point, double })
  wheel = (window: Window, amount: number) => this.send("wheel", { handle: window.handle, amount })
  typeHere = (window: Window, text: string, append: boolean) => this.send("typeHere", { handle: window.handle, text, append })
}

let driver: Driver | undefined
export const get = () => (driver ??= new Driver())

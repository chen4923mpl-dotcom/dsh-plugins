import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { createPac } from './routing.js';
// Run fixed PowerShell code. Registry values and the PAC URL travel only as JSON on stdin/stdout.
const registryScript = String.raw `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey(
  'Software\Microsoft\Windows\CurrentVersion\Internet Settings', $true)
if ($null -eq $key) { throw 'HKCU Internet Settings key unavailable' }

try {
  if ($request.action -eq 'snapshot') {
    $snapshot = @{}
    foreach ($name in @('ProxyEnable', 'ProxyServer', 'AutoConfigURL')) {
      if ($key.GetValueNames() -contains $name) {
        $kind = $key.GetValueKind($name).ToString()
        $value = $key.GetValue($name, $null, 'DoNotExpandEnvironmentNames')
        if ($kind -eq 'DWord' -or $kind -eq 'QWord') { $value = [string]$value }
        $snapshot[$name] = @{ kind = $kind; value = $value }
      } else {
        $snapshot[$name] = $null
      }
    }
    ConvertTo-Json -InputObject $snapshot -Depth 5 -Compress
    exit 0
  }

  Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class ProxyToggleWinInet {
  [DllImport("wininet.dll", SetLastError=true)]
  private static extern bool InternetSetOption(IntPtr handle, int option, IntPtr buffer, int length);
  public static void Refresh() {
    foreach (int option in new int[] { 95, 37 }) {
      if (!InternetSetOption(IntPtr.Zero, option, IntPtr.Zero, 0))
        throw new Win32Exception(Marshal.GetLastWin32Error());
    }
  }
}
'@

  if ($request.action -eq 'enable') {
    $key.SetValue('AutoConfigURL', [string]$request.url, 'String')
    $key.SetValue('ProxyEnable', 0, 'DWord')
  } elseif ($request.action -eq 'restore') {
    $failures = @()
    foreach ($name in @('AutoConfigURL', 'ProxyServer', 'ProxyEnable')) {
      try {
        $entry = $request.snapshot.$name
        if ($null -eq $entry) {
          $key.DeleteValue($name, $false)
          continue
        }
        $value = switch ($entry.kind) {
          'DWord'       { [int]$entry.value }
          'QWord'       { [long]$entry.value }
          'MultiString' { ,([string[]]$entry.value) }
          'Binary'      { ,([byte[]]$entry.value) }
          'None'        { ,([byte[]]$entry.value) }
          default       { [string]$entry.value }
        }
        $key.SetValue($name, $value, $entry.kind)
      } catch { $failures += ($name + ': ' + $_.Exception.Message) }
    }
    if ($failures.Count -gt 0) { throw ($failures -join ', ') }
  } else {
    throw 'Unknown registry operation'
  }
  [ProxyToggleWinInet]::Refresh()
} finally {
  $key.Dispose()
}
`;
function registry(action, fields = {}) {
    const args = ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(registryScript, 'utf16le').toString('base64')];
    return new Promise((resolve, reject) => {
        const child = execFile('powershell.exe', args, { windowsHide: true, timeout: 15000 }, (error, stdout, stderr) => {
            if (error) {
                const detail = stderr.trim().replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
                reject(new Error(detail.slice(0, 500) || String(error.code ?? error.signal ?? 'unknown error')));
            }
            else {
                resolve(stdout.trim());
            }
        });
        // execFile settles after the process exits, including when stdin closes early.
        child.stdin?.on('error', () => { });
        child.stdin?.end(JSON.stringify({ action, ...fields }));
    });
}
export async function servePac(proxy) {
    const pac = createPac(proxy);
    const server = createServer((request, response) => {
        if (request.url !== '/proxy.pac' || (request.method !== 'GET' && request.method !== 'HEAD')) {
            response.writeHead(404).end();
            return;
        }
        response.writeHead(200, {
            'Content-Type': 'application/x-ns-proxy-autoconfig',
            'Cache-Control': 'no-store',
        }).end(pac);
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            server.off('error', reject);
            resolve();
        });
    });
    server.unref();
    const address = server.address();
    if (!address || typeof address === 'string')
        throw new Error('PAC listener has no TCP address');
    return {
        url: 'http://127.0.0.1:' + address.port + '/proxy.pac',
        close: () => new Promise(resolve => {
            server.close(() => resolve());
            server.closeAllConnections();
        }),
    };
}
export async function installWindowsProxy(proxy) {
    const snapshot = JSON.parse(await registry('snapshot'));
    const pac = await servePac(proxy);
    const restore = async () => {
        try {
            await registry('restore', { snapshot });
        }
        finally {
            await pac.close();
        }
    };
    try {
        await registry('enable', { url: pac.url });
    }
    catch (error) {
        try {
            await restore();
        }
        catch (rollbackError) {
            throw new AggregateError([error, rollbackError], 'PAC setup and registry rollback failed');
        }
        throw error;
    }
    return restore;
}

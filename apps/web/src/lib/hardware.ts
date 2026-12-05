import 'server-only';
import { execFile } from 'node:child_process';
import { availableParallelism, cpus, freemem, totalmem } from 'node:os';
import { promisify } from 'node:util';
import type { Hardware } from './local-catalog';

/**
 * What this computer has for running models: the graphics card and its memory
 * (any make), system memory and its speed, and the processor. NVIDIA cards
 * report through nvidia-smi; other cards through the Windows registry, whose
 * 64-bit memory size is right where WMI's 32-bit one stops at 4 GB; a Mac's
 * chip through sysctl.
 */

const exec = promisify(execFile);
const vendorOf = (name: string): NonNullable<Hardware['gpu']>['vendor'] =>
  /nvidia|geforce|quadro|rtx/i.test(name) ? 'nvidia' : /amd|radeon/i.test(name) ? 'amd' : /intel|arc/i.test(name) ? 'intel' : /^apple/i.test(name) ? 'apple' : 'other';

async function nvidia(): Promise<Hardware['gpu']> {
  try {
    const { stdout } = await exec('nvidia-smi', ['--query-gpu=name,memory.total,memory.free', '--format=csv,noheader,nounits'], { timeout: 5000, windowsHide: true });
    const [name, total, free] = stdout.trim().split('\n')[0]!.split(',').map((x) => x.trim());
    return { name: name!, vendor: 'nvidia', vramGB: Math.round(Number(total) / 1024), freeGB: Math.round((Number(free) / 1024) * 10) / 10 };
  } catch {
    return null;
  }
}

const PS = (script: string) => exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 10000, windowsHide: true });

/** The card with the most dedicated memory, from the display adapters' registry keys. */
async function windowsGpu(): Promise<Hardware['gpu']> {
  try {
    const { stdout } = await PS(
      "Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | ForEach-Object { '{0}|{1}' -f $_.DriverDesc, $_.'HardwareInformation.qwMemorySize' }",
    );
    const cards = stdout
      .trim()
      .split(/\r?\n/)
      .map((l) => l.split('|'))
      .filter(([name]) => name)
      .map(([name, bytes]) => ({ name: name!.trim(), vramGB: Math.round(Number(bytes || 0) / 1024 ** 3) }))
      .sort((a, b) => b.vramGB - a.vramGB);
    const best = cards[0];
    return best ? { name: best.name, vendor: vendorOf(best.name), vramGB: best.vramGB } : null;
  } catch {
    return null;
  }
}

const RAM_KIND: Record<string, NonNullable<Hardware['ram']>['kind']> = { '24': 'DDR3', '26': 'DDR4', '34': 'DDR5' };

async function windowsRam(): Promise<Hardware['ram']> {
  try {
    const { stdout } = await PS("Get-CimInstance Win32_PhysicalMemory | ForEach-Object { '{0}|{1}' -f $_.ConfiguredClockSpeed, $_.SMBIOSMemoryType }");
    const sticks = stdout.trim().split(/\r?\n/).filter(Boolean).map((l) => l.split('|').map(Number) as [number, number]);
    if (!sticks.length) return undefined;
    return { mts: Math.min(...sticks.map(([s]) => s || 0)), sticks: sticks.length, kind: RAM_KIND[String(sticks[0]![1])] };
  } catch {
    return undefined;
  }
}

/**
 * A Mac's chip. On Apple silicon the graphics share system memory: macOS lets
 * them use about two thirds of it on smaller machines and three quarters on
 * larger ones, which is the "graphics memory" models can count on. Intel Macs
 * get no usable graphics here; models run on the processor.
 */
async function macGpu(ramGB: number): Promise<Hardware['gpu']> {
  try {
    const { stdout } = await exec('sysctl', ['-n', 'machdep.cpu.brand_string'], { timeout: 5000 });
    const chip = stdout.trim();
    if (!/^Apple/i.test(chip)) return null;
    return { name: chip, vendor: 'apple', vramGB: Math.floor(ramGB * (ramGB > 36 ? 0.75 : 0.67)) };
  } catch {
    return null;
  }
}

let cache: { at: number; hw: Omit<Hardware, 'freeRamGB'> } | null = null;

export async function hardware(): Promise<Hardware> {
  // The parts do not change while the app runs; free memory does, and is read each time.
  if (!cache || Date.now() - cache.at > 10 * 60_000) {
    const win = process.platform === 'win32';
    const mac = process.platform === 'darwin';
    const ramGB = Math.round(totalmem() / 1024 ** 3);
    const [nv, ram] = await Promise.all([mac ? Promise.resolve(null) : nvidia(), win ? windowsRam() : Promise.resolve(undefined)]);
    const gpu = mac ? await macGpu(ramGB) : (nv ?? (win ? await windowsGpu() : null));
    cache = {
      at: Date.now(),
      hw: { gpu, ramGB, ram, cpu: { name: cpus()[0]?.model.trim() ?? 'Unknown processor', threads: availableParallelism() } },
    };
  } else if (cache.hw.gpu?.vendor === 'nvidia') {
    // Free graphics memory changes as other apps use the card.
    cache.hw.gpu = (await nvidia()) ?? cache.hw.gpu;
  }
  return { ...cache.hw, freeRamGB: Math.round((freemem() / 1024 ** 3) * 10) / 10 };
}

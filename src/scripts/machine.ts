// neofetch about the visitor's own machine: only what the browser gives without a permission prompt. Nothing leaves the page.
// Loaded on demand by the shell's neofetch command.

const LOGOS: Record<string, string[]> = {
  windows: ["████████  ████████", "████████  ████████", "████████  ████████", "", "████████  ████████", "████████  ████████", "████████  ████████"],
  apple: ["        .:'", "    __ :'__", " .'`  `-'  ``.", ":          .-'", ":         :", " :         `-;", "  `.__.-.__.'"],
  android: ["  ;,           ,;", "   ';,.-----.,;'", "  ,'           ',", " /    O     O    \\", "|                 |", "'-----------------'"],
  linux: ["    ___", "   (.. \\", "   (<> |", "  //  \\ \\", " ( |  | /|", "_/\\ __)/_)", "\\/-____\\/"],
};

type Hints = { platformVersion?: string; architecture?: string; fullVersionList?: { brand: string; version: string }[] };
type Nav = Navigator & {
  userAgentData?: { platform: string; getHighEntropyValues(h: string[]): Promise<Hints> };
  deviceMemory?: number;
  connection?: { effectiveType?: string; downlink?: number; rtt?: number };
  getBattery?: () => Promise<{ level: number; charging: boolean }>;
};

const nav = navigator as Nav;
const ua = navigator.userAgent;

// First match wins: Android UAs also say Linux, ChromeOS UAs say X11.
const OSES: [RegExp, string, (version?: string) => string][] = [
  [/Android/i, "android", () => ua.match(/Android [\d.]+/)?.[0] ?? "Android"],
  // Microsoft's rule: platformVersion 13+ is Windows 11.
  [/Win/i, "windows", (v) => (v ? `Windows ${parseInt(v) >= 13 ? 11 : 10}` : "Windows")],
  [/iPhone|iPad/i, "apple", () => "iOS"],
  [/Mac/i, "apple", (v) => `macOS ${v ?? ""}`.trim()],
  [/CrOS/i, "linux", () => "ChromeOS"],
  [/Linux|X11/i, "linux", () => "Linux"],
];

// Chromium gives the real GPU name inside an ANGLE string; Firefox gives a generic one.
const gpu = () => {
  const gl = document.createElement("canvas").getContext("webgl");
  if (!gl) return "";
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return name.match(/ANGLE \([^,]+, ([^,(]+)/)?.[1].trim() ?? name;
};

// Refresh rate from the median of 10 frame gaps.
const refresh = () =>
  new Promise<number>((done) => {
    const t: number[] = [];
    const frame = (now: number) => {
      if (t.push(now) < 11) return requestAnimationFrame(frame);
      const gaps = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b);
      done(Math.round(1000 / gaps[5]));
    };
    requestAnimationFrame(frame);
  });

// cols: output width in characters; a narrow screen gets the logo above the info.
export async function machine(cols: number) {
  const [hints, hz, battery] = await Promise.all([
    nav.userAgentData?.getHighEntropyValues(["platformVersion", "architecture", "fullVersionList"]).catch(() => undefined),
    refresh(),
    nav.getBattery?.().catch(() => undefined),
  ]);
  const [, logo, osName] = OSES.find(([re]) => re.test(`${nav.userAgentData?.platform ?? ""} ${ua}`)) ?? [/$/, "linux", () => "unknown"];
  const arch = { x86: "x86_64", arm: "arm64" }[hints?.architecture ?? ""] ?? ua.match(/x86_64|aarch64/)?.[0] ?? "";
  // Prefer the real brand over the generic Chromium and the fake "Not A Brand" entry.
  const brand = hints?.fullVersionList?.filter((b) => !/Not.?A.?Brand/i.test(b.brand)).sort((a, b) => +(a.brand === "Chromium") - +(b.brand === "Chromium"))[0];
  const ff = ua.match(/Firefox\/(\d+)/);
  const safari = ua.match(/Version\/(\d+).*Safari/);
  const browser = brand ? `${brand.brand} ${brand.version.split(".")[0]}` : ff ? `Firefox ${ff[1]}` : safari ? `Safari ${safari[1]}` : "unknown";
  const net = nav.connection;
  const dpr = devicePixelRatio;
  const theme = document.documentElement.dataset.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const card = gpu();

  const lines = [
    "guest@k1en.me",
    "-------------",
    `OS: ${osName(hints?.platformVersion)} ${arch}`.trim(),
    `Browser: ${browser}`,
    `CPU: ${navigator.hardwareConcurrency} threads`,
    // The browser rounds memory down to a power of 2 and caps it.
    nav.deviceMemory && `Memory: ~${nav.deviceMemory} GB`,
    card && `GPU: ${card}`,
    `Display: ${Math.round(screen.width * dpr)}x${Math.round(screen.height * dpr)} @ ${hz}Hz`,
    battery && `Battery: ${Math.round(battery.level * 100)}%${battery.charging ? (battery.level === 1 ? " (plugged in)" : " (charging)") : ""}`,
    // Chromium caps downlink at 10 Mbps.
    net?.effectiveType && `Network: ${net.effectiveType}, ${net.downlink! >= 10 ? "10+" : net.downlink} Mbps, ${net.rtt} ms`,
    `Locale: ${navigator.language}, ${Intl.DateTimeFormat().resolvedOptions().timeZone}`,
    `Theme: ${theme}`,
    "Shell: fish",
    "Terminal: k1en.me",
    `Uptime: ${Math.floor(performance.now() / 60000)} mins (this tab)`,
  ].filter((l): l is string => !!l);

  const art = LOGOS[logo];
  const w = Math.max(...art.map((l) => l.length)) + 3;
  if (w + Math.max(...lines.map((l) => l.length)) > cols) return [...art, "", ...lines].join("\n");
  return Array.from({ length: Math.max(art.length, lines.length) }, (_, i) => ((art[i] ?? "").padEnd(w) + (lines[i] ?? "")).trimEnd()).join("\n");
}

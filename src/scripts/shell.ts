// Fish-like prompt at the bottom of the terminal window. Directories are the TABS paths (~, ~/projects, ...).
// On phones cd closes the keyboard so the new tab shows; desktop keeps the prompt focused.
import { TABS } from "../data/tabs";

const KEYS = "tab completes, → accepts the suggestion, ↑ ↓ search history, alt+c fuzzy cd, esc closes";
const COW = String.raw`
        \   ^__^
         \  (oo)\_______
            (__)\       )\/\
                ||----w |
                ||     ||`;
const TRAIN = String.raw`      ( )  (@@)  (  )
     _||_
  __|____|_________   ___________   ___________
 |  _  |    k1en   |-|   ships   |-|   small   |
 |_|_|_|___________| |___________| |___________|
   (O)(O)     (O)(O)   (O)    (O)    (O)    (O)`.split("\n");
const FORTUNES = [
  "There are only two hard things in Computer Science: cache invalidation and naming things.\n  -- Phil Karlton",
  "Talk is cheap. Show me the code.\n  -- Linus Torvalds",
  "Premature optimization is the root of all evil.\n  -- Donald Knuth",
  "Simplicity is prerequisite for reliability.\n  -- Edsger W. Dijkstra",
  "Programs must be written for people to read, and only incidentally for machines to execute.\n  -- Harold Abelson",
  "Any fool can write code that a computer can understand. Good programmers write code that humans can understand.\n  -- Martin Fowler",
  "It works on my machine.\n  -- every developer, at some point",
];

const end = document.querySelector<HTMLElement>(".term-end");
if (end) shell(end);

function shell(end: HTMLElement) {
  end.removeAttribute("aria-hidden");
  end.insertAdjacentHTML("afterbegin", `<div class="shell-out" role="log"></div><ul class="shell-fzf" hidden></ul>`);
  end.querySelector(".cursor")!.outerHTML =
    `<span class="shell-line"><span class="shell-ghost" aria-hidden="true"></span><input class="shell-in" aria-label="Shell, type help for commands" placeholder="help" spellcheck="false" autocomplete="off" autocapitalize="off" autocorrect="off" enterkeyhint="go"></span>`;
  const out = end.querySelector<HTMLElement>(".shell-out")!;
  const list = end.querySelector("ul")!;
  const ghost = end.querySelector(".shell-ghost")!;
  // The ghost keeps its 2 text nodes (typed part, hidden; suggestion rest) and only changes their data:
  // swapping a node (textContent) costs a style recalc and layout tree rebuild per keystroke.
  const typed = ghost.appendChild(document.createElement("i")).appendChild(new Text());
  const rest = ghost.appendChild(new Text());
  const input = end.querySelector("input")!;
  const ps1 = end.querySelector(".ps1")!;
  const pathEl = document.querySelector("[data-term-path]")!;
  const fine = matchMedia("(pointer: fine)");

  // History, last directory (cd -) and focus survive the page loads that cd causes.
  // sessionStorage's first touch is a sync load, so read it on first use (or when idle) and write it once, on pagehide.
  type State = { hist: string[]; old?: string; focus?: boolean };
  let state: State | undefined;
  const st = () => (state ??= (() => { try { return JSON.parse(sessionStorage.shell); } catch {} })() ?? { hist: [] });
  addEventListener("pagehide", () => { try { if (state) sessionStorage.shell = JSON.stringify(state); } catch {} });

  const cwd = () => "~" + pathEl.textContent;
  const parent = (p: string) => p.slice(0, p.lastIndexOf("/"));
  const children = (dir: string) => TABS.filter((t) => parent(t.path) === dir).map((t) => t.path.slice(dir.length + 1) + "/");
  const known = (dir: string) => dir === cwd() || TABS.some((t) => t.path === dir);
  const resolve = (arg: string) => {
    const segs = /^[~/]/.test(arg) ? [] : cwd().split("/").slice(1);
    for (const s of arg.replace(/^~?\/?/, "").split("/")) {
      if (s === "..") segs.pop();
      else if (s && s !== ".") segs.push(s);
    }
    return ["~", ...segs].join("/");
  };

  // One block per write: appending lays out only the new block, and offscreen blocks skip rendering (CSS content-visibility).
  // A block filled in later (animation, async info) keeps its place above later output.
  const slot = () => {
    // shortcut: scrollback keeps the last 500 writes, like a terminal's scrollback limit.
    if (out.childElementCount >= 500) out.firstElementChild!.remove();
    return out.appendChild(document.createElement("div"));
  };
  // Output width in characters; JetBrains Mono advance is 0.6em.
  const cols = () => Math.floor(out.clientWidth / (parseFloat(getComputedStyle(out).fontSize) * 0.6));
  // Every write goes through fill: the output follows its newest line, scrolled once per frame instead of a forced layout per write.
  let scrolling = 0;
  const fill = (el: HTMLElement, text: string) => {
    el.textContent = text;
    scrolling ||= requestAnimationFrame(() => {
      scrolling = 0;
      out.scrollTop = out.scrollHeight;
    });
  };
  const print = (text: string) => text && fill(slot(), text);

  // Leaving the prompt (Esc, exit, a click or window switch elsewhere) clears the output; the blur handler does it.
  let moving = false;
  // On home a tab link switches in place (the tab script handles its click); elsewhere cd is a page load.
  const go = (path: string) => {
    if (path === cwd()) return true;
    const tab = TABS.find((t) => t.path === path);
    if (!tab) return false;
    st().old = cwd();
    const link = document.querySelector<HTMLAnchorElement>(`.term-tab[href="${tab.href}"][data-id]`);
    if (link) {
      // The tab takes focus for a moment; on desktop that is not leaving the prompt, so the output stays.
      moving = fine.matches;
      link.click();
      moving = false;
      if (fine.matches) input.focus();
      else input.blur();
    } else {
      st().focus = fine.matches;
      location.href = tab.href;
    }
    return true;
  };

  const close = () => input.blur();
  // Flags like ls -la are accepted and ignored.
  const first = (args: string[]) => args.find((a) => !a.startsWith("-"));

  // sl: the train crosses the output once; a still train for reduced motion.
  const sl = () => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return print(TRAIN.join("\n"));
    const node = slot();
    const w = cols();
    const width = Math.max(...TRAIN.map((l) => l.length));
    let x = w;
    const tick = () => {
      fill(node, TRAIN.map((l) => (x > 0 ? " ".repeat(x) + l : l.slice(-x)).slice(0, w)).join("\n"));
      if (--x > -width) requestAnimationFrame(tick);
      else node.remove();
    };
    tick();
  };

  // One entry per command; aliases share an entry and help lists them together.
  type Cmd = { help: string; run: (args: string[], cmd: string) => void };
  const edit: Cmd = {
    help: "edit files",
    run: (_, cmd) => print(cmd === "emacs" ? "emacs: a great operating system, lacking only a decent editor." : `${cmd}: you are in vim now. there is no way out.`),
  };
  const files: Cmd = {
    help: "change files",
    run: (args, cmd) => print(args.some((a) => ["/", "/*", "~", "~/", "*"].includes(a)) ? "nice try." : `${cmd}: Read-only file system`),
  };
  const pkg: Cmd = {
    help: "install packages",
    run: (_, cmd) => print(cmd === "yay" ? "I use Arch btw." : "error: you cannot perform this operation unless you are root."),
  };
  // Loaded on first use so the shell stays small.
  const fetch: Cmd = {
    help: "info about your machine",
    run: () => {
      const node = slot();
      import("./machine")
        .then(({ machine }) => machine(cols()))
        .then((text) => fill(node, text));
    },
  };
  const commands: Record<string, Cmd> = {
    help: {
      help: "list commands",
      run: () => {
        const names = new Map<Cmd, string[]>();
        for (const [n, c] of Object.entries(commands)) names.set(c, [...(names.get(c) ?? []), n]);
        print([...names].map(([c, ns]) => ns.join(", ").padEnd(22) + c.help).join("\n") + "\n\n" + KEYS);
      },
    },
    cd: {
      help: "open a tab: cd writing, cd .., cd -, cd ~",
      run: (args) => {
        const arg = first(args) ?? "~";
        if (arg === "-" && !st().old) return print("cd: Hit end of history");
        // CDPATH=~: a relative dir also resolves from home, so `cd writing` works from any tab.
        const relative = !/^[~/.-]/.test(arg);
        if (!go(arg === "-" ? st().old! : resolve(arg)) && !(relative && go(resolve("~/" + arg)))) print(`cd: The directory '${arg}' does not exist`);
      },
    },
    ls: {
      help: "list tabs",
      run: (args) => {
        const arg = first(args) ?? ".";
        print(known(resolve(arg)) ? children(resolve(arg)).join("  ") : `ls: cannot access '${arg}': No such file or directory`);
      },
    },
    pwd: { help: "print the current directory", run: () => print("/home/k1en" + cwd().slice(1)) },
    history: { help: "list past commands", run: () => print(st().hist.toReversed().join("\n")) },
    clear: { help: "clear the screen (ctrl+l)", run: () => (out.textContent = "") },
    exit: { help: "close the shell (esc)", run: close },
    // shortcut: no quote parsing, echo prints words as typed; fine for a toy shell.
    echo: { help: "print text", run: (args) => print(args.join(" ")) },
    date: { help: "print the date", run: () => print(new Date().toString()) },
    whoami: {
      help: "who is this",
      run: () => {
        print("k1en");
        go("~");
      },
    },
    hostname: { help: "print the host name", run: () => print("vietnam") },
    uname: { help: "print system name", run: (args) => print(args.includes("-a") ? "Linux vietnam 6.12.10-arch1-1 #1 SMP PREEMPT_DYNAMIC x86_64 GNU/Linux" : "Linux") },
    man: {
      help: "read a manual: man k1en",
      run: (args) => {
        const arg = first(args);
        if (arg === "k1en") return void go("~");
        print(arg ? `No manual entry for ${arg}` : "What manual page do you want?\nFor example, try 'man k1en'.");
      },
    },
    neofetch: fetch,
    fastfetch: fetch,
    cowsay: {
      // shortcut: one line bubble, no wrapping; long text wraps in the output.
      help: "a cow says it",
      run: (args) => {
        const text = args.join(" ") || "moo";
        print(` ${"_".repeat(text.length + 2)}\n< ${text} >\n ${"-".repeat(text.length + 2)}${COW}`);
      },
    },
    fortune: { help: "a random dev quote", run: () => print(FORTUNES[Math.floor(Math.random() * FORTUNES.length)]) },
    sl: { help: "you meant ls", run: sl },
    hire: {
      help: "hire k1en",
      run: () => {
        print("good choice. opening ~/contact");
        go("~/contact");
      },
    },
    coffee: { help: "make coffee", run: () => print("418 I'm a teapot") },
    sudo: { help: "run as root", run: () => print("k1en is not in the sudoers file. This incident will be reported.") },
    rm: files,
    mv: files,
    touch: files,
    mkdir: files,
    vim: edit,
    nvim: edit,
    emacs: edit,
    pacman: pkg,
    yay: pkg,
  };

  const run = (line: string) => {
    print(`${ps1.textContent} ${line}`);
    const [cmd, ...args] = line.trim().split(/\s+/);
    if (!cmd) return;
    st().hist = [...st().hist.filter((h) => h !== line), line].slice(-100);
    // hasOwn: names like "constructor" are not commands.
    if (Object.hasOwn(commands, cmd)) commands[cmd].run(args, cmd);
    else print(`fish: Unknown command: ${cmd}`);
  };

  // Completions for the last word: commands for the first word, directories after it.
  const complete = (text: string) => {
    const head = text.slice(0, text.lastIndexOf(" ") + 1);
    const word = text.slice(head.length);
    if (!head.trim()) return { head, opts: Object.keys(commands).filter((c) => c.startsWith(word)).map((c) => c + " ") };
    const base = word.slice(0, word.lastIndexOf("/") + 1);
    const dirs = children(base ? resolve(base) : cwd());
    if (head.trim() === "cd" && !/^[~/.]/.test(base)) dirs.push(...children(resolve("~/" + base)));
    const opts = [...new Set(dirs)].filter((n) => n.startsWith(word.slice(base.length)));
    return { head, opts: opts.map((n) => base + n) };
  };

  let sug = "";
  let search: { q: string; i: number } | null = null;
  let fzf: { line: string; i: number; hits: string[] } | null = null;

  // Autosuggestion: newest matching history entry, else the only completion. Typed part is hidden so the rest lines up.
  const suggest = () => {
    const v = input.value;
    const { head, opts } = complete(v);
    sug = !v ? "" : st().hist.findLast((h) => h.startsWith(v) && h !== v) ?? (opts.length === 1 ? head + opts[0] : "");
    // shortcut: no ghost once it would not fit the input (counted in chars), fine for short commands.
    if (sug.length > fit) sug = "";
    const t = sug ? v : "";
    const r = sug.slice(v.length);
    if (typed.data !== t) typed.data = t;
    if (rest.data !== r) rest.data = r;
  };

  // fzf style picker: fuzzy (subsequence) match over every directory, best match nearest the prompt.
  const draw = () => {
    const q = input.value.toLowerCase();
    const hits = TABS.map((t) => t.path).filter((p) => {
      let i = 0;
      for (const c of p.toLowerCase()) if (c === q[i]) i++;
      return i === q.length;
    });
    fzf!.hits = hits;
    fzf!.i = Math.min(fzf!.i, Math.max(hits.length - 1, 0));
    list.dataset.count = `${hits.length}/${TABS.length}`;
    list.replaceChildren(...hits.map((p, i) => Object.assign(document.createElement("li"), { textContent: p, className: i === fzf!.i ? "on" : "" })));
  };

  const refresh = () => (fzf ? draw() : suggest());
  const set = (v: string) => {
    input.value = v;
    input.setSelectionRange(v.length, v.length);
    refresh();
  };
  const sync = () => (ps1.textContent = fzf ? ">" : `${cwd()} $`);

  // Up/down walk older/newer history entries that contain what was typed.
  const step = (d: number) => {
    search ??= { q: input.value, i: -1 };
    const hits = st().hist.filter((h) => h.includes(search!.q)).reverse();
    search.i = Math.min(Math.max(search.i + d, -1), hits.length - 1);
    set(search.i < 0 ? search.q : hits[search.i]);
  };

  const accept = () => {
    if (!sug || input.selectionStart !== input.value.length) return false;
    set(sug);
  };

  const closeFzf = (path?: string) => {
    const line = fzf!.line;
    fzf = null;
    list.hidden = true;
    sync();
    set(line);
    if (path) go(path);
  };
  const moveFzf = (d: number) => {
    fzf!.i = Math.min(Math.max(fzf!.i + d, 0), Math.max(fzf!.hits.length - 1, 0));
    draw();
  };

  // A handler returning false lets the browser's default happen.
  type Keys = Record<string, (e: KeyboardEvent) => unknown>;
  const lineKeys: Keys = {
    Enter: () => {
      const v = input.value;
      set("");
      run(v);
    },
    // Empty line or shift: Tab moves focus as usual, so keyboard users are never trapped.
    Tab: (e) => {
      if (!input.value || e.shiftKey) return false;
      const { head, opts } = complete(input.value);
      if (!opts.length) return;
      const common = opts.reduce((a, b) => {
        let i = 0;
        while (i < a.length && a[i] === b[i]) i++;
        return a.slice(0, i);
      });
      if (head + common !== input.value) set(head + common);
      else print(opts.join("  "));
    },
    ArrowUp: () => step(1),
    ArrowDown: () => step(-1),
    ArrowRight: accept,
    End: accept,
    "C-l": () => (out.textContent = ""),
    "C-c": () => {
      if (input.selectionStart !== input.selectionEnd) return false; // copy
      print(`${ps1.textContent} ${input.value}^C`);
      set("");
    },
    "M-c": () => {
      fzf = { line: input.value, i: 0, hits: [] };
      list.hidden = false;
      sync();
      set("");
    },
  };
  const fzfKeys: Keys = {
    Enter: () => closeFzf(fzf!.hits[fzf!.i]),
    "C-c": () => closeFzf(),
    "C-g": () => closeFzf(),
    ArrowUp: () => moveFzf(1),
    "C-p": () => moveFzf(1),
    "C-k": () => moveFzf(1),
    ArrowDown: () => moveFzf(-1),
    "C-n": () => moveFzf(-1),
    "C-j": () => moveFzf(-1),
  };

  input.addEventListener("keydown", (e) => {
    // Physical key for alt+c: macOS Option+C types "ç".
    const key = e.ctrlKey && !e.altKey && !e.metaKey ? `C-${e.key.toLowerCase()}` : e.altKey && e.code === "KeyC" ? "M-c" : e.key;
    const action = (fzf ? fzfKeys : lineKeys)[key];
    if (action && action(e) !== false) e.preventDefault();
  });
  // Esc on keyup by physical key: an IME (fcitx unikey) eats the Esc keydown as "Process" to drop its preedit, the keyup still comes.
  // Closes the picker, else leaves the prompt.
  input.addEventListener("keyup", (e) => {
    if (e.code !== "Escape") return;
    if (fzf) closeFzf();
    else close();
  });
  input.addEventListener("blur", () => {
    if (moving) return;
    if (fzf) closeFzf();
    out.textContent = "";
  });
  input.addEventListener("input", () => {
    search = null;
    refresh();
  });
  // Tab switches on home rewrite the title bar path; the prompt follows it.
  new MutationObserver(sync).observe(pathEl, { childList: true, characterData: true, subtree: true });
  sync();

  // How many chars fit in the input, kept by a ResizeObserver so typing never reads layout.
  let fit = Infinity;
  new ResizeObserver(([e]) => (fit = e.contentRect.width / (parseFloat(getComputedStyle(input).fontSize) * 0.6))).observe(input);

  // After a cd page load, refocus the prompt once the page is idle (Safari has no requestIdleCallback).
  (window.requestIdleCallback ?? setTimeout)(() => {
    if (!st().focus) return;
    st().focus = false;
    input.focus({ preventScroll: true });
  });
}

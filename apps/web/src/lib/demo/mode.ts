export const DEMO_KEY = "better-ttb:demo:v1";
export const TOOLS_KEY = "better-ttb:developer-tools";

export function tabFlag(key: string): boolean {
  try {
    return typeof window !== "undefined" && window.sessionStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

// Fixed for the lifetime of the page. Switching reloads all stores together,
// so an in-flight sync can never start reading from the other workspace.
export const DEMO_MODE = tabFlag(DEMO_KEY);

export function workspaceStorage(): Storage {
  return DEMO_MODE ? window.sessionStorage : window.localStorage;
}

const ARROWS = [
  "ArrowUp",
  "ArrowUp",
  "ArrowDown",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowLeft",
  "ArrowRight",
];

// Keep only arrow keys. A capture listener also works in the auto-focused
// course search, which stops propagation of its navigation keys.
export function konamiListener(unlock: () => void) {
  let recent: string[] = [];
  let last = 0;
  return (event: KeyboardEvent) => {
    if (event.repeat) return;
    if (event.timeStamp - last > 2000) recent = [];
    last = event.timeStamp;
    if (
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.isComposing ||
      !ARROWS.includes(event.key)
    ) {
      recent = [];
      return;
    }
    recent.push(event.key);
    if (recent.length > ARROWS.length) recent.shift();
    if (ARROWS.every((key, i) => recent[i] === key)) {
      recent = [];
      unlock();
    }
  };
}

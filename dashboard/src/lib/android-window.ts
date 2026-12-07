import type { ScreenRect } from "./screen-pointer";

export type AndroidWindow = ScreenRect & { id: string };

function readRect(block: string): ScreenRect | undefined {
  const bounds = block.match(/^\s*(?:Window)?Frames:.*?\bframe=\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/m);
  if (!bounds) return;
  const [left, top, right, bottom] = bounds.slice(1).map(Number);
  if (left > right || top > bottom) return;
  return { left, top, right, bottom };
}

function overlaps(a: ScreenRect, b: ScreenRect) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function excludeSystemBars(rect:ScreenRect,bars:ScreenRect[]){
  const area={...rect};
  for(const bar of bars){
    if(bar.left>area.left||bar.right<area.right)continue;
    if(bar.top<=area.top&&bar.bottom>area.top)area.top=bar.bottom;
    else if(bar.bottom>=area.bottom&&bar.top<area.bottom)area.bottom=bar.top;
  }
  if(area.top<area.bottom)return area;
}

export function visibleAndroidWindow(dump: string, packageName: string): AndroidWindow | undefined {
  const visible: (ScreenRect | undefined)[] = [];
  const bars:ScreenRect[]=[];
  const headers = [...dump.matchAll(/^\s*Window #\d+ Window\{([\da-f]+) u\d+ ([^\r\n}]+)\}:\s*$/gmi)];
  for (let index = 0; index < headers.length; index++) {
    const header = headers[index];
    const block = dump.slice(header.index + header[0].length, headers[index + 1]?.index);
    if (!/\bmDisplayId=0\b/.test(block) || !/\bmHasSurface=true\b/.test(block) ||
        !/^\s*isVisible=true\b/m.test(block)) continue;
    const id = header[1], owner = header[2].split("/")[0];
    const rect = readRect(block);
    if (rect && (rect.left === rect.right || rect.top === rect.bottom)) continue;
    const safe = owner===packageName&&rect&&excludeSystemBars(rect,bars);
    if (safe && safe.left >= 0 && safe.top >= 0 &&
        !visible.some(window => !window || overlaps(window, safe))) return { id, ...safe };
    if(rect&&["StatusBar","NavigationBar"].includes(owner))bars.push(rect);
    visible.push(rect);
  }
}

export function sameAndroidWindow(a: AndroidWindow, b?: AndroidWindow) {
  return !!b && a.id === b.id && a.left === b.left && a.top === b.top &&
    a.right === b.right && a.bottom === b.bottom;
}

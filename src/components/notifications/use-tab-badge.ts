"use client";

import { useEffect } from "react";

// The unread count where people look when the app is in a background tab:
// "(3) " in front of the tab's title, and a red dot on its icon.

const PREFIX = /^\(\d+\+?\) /;
const ICON_SIZE = 64;

function withCount(title: string, count: number) {
  const bare = title.replace(PREFIX, "");
  return count > 0 ? `(${count > 99 ? "99+" : count}) ${bare}` : bare;
}

let baseIcon: Promise<HTMLImageElement> | null = null;
function loadBaseIcon() {
  baseIcon ??= new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = "/icon.svg";
  });
  return baseIcon;
}

async function badgedIconUrl() {
  const img = await loadBaseIcon();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = ICON_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, ICON_SIZE, ICON_SIZE);
  const r = ICON_SIZE * 0.22;
  ctx.beginPath();
  ctx.arc(ICON_SIZE - r - 1, r + 1, r, 0, Math.PI * 2);
  ctx.fillStyle = "#dc2626";
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  return canvas.toDataURL("image/png");
}

/** Keeps the tab title and icon showing `count` (0 clears both). */
export function useTabBadge(count: number) {
  // Title: Next sets document.title on navigation, so re-apply after it does.
  useEffect(() => {
    const apply = () => {
      const next = withCount(document.title, count);
      if (next !== document.title) document.title = next;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      document.title = withCount(document.title, 0);
    };
  }, [count]);

  // Icon: our own <link rel="icon"> added last, which browsers prefer over
  // the app's own; removed when nothing's unread.
  useEffect(() => {
    if (count === 0) return;
    let link: HTMLLinkElement | null = null;
    let cancelled = false;
    badgedIconUrl()
      .then((href) => {
        if (cancelled || !href) return;
        link = document.createElement("link");
        link.rel = "icon";
        link.type = "image/png";
        link.href = href;
        link.dataset.unreadBadge = "";
        document.head.appendChild(link);
      })
      .catch(() => {
        // No icon to draw on: the title still shows the count.
      });
    return () => {
      cancelled = true;
      link?.remove();
    };
  }, [count > 0]); // eslint-disable-line react-hooks/exhaustive-deps -- only on/off matters for the dot
}

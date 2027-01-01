"use client";

import * as React from "react";

export const STUDIO_CURSOR_STORAGE_KEY = "studio_custom_cursor";
export const STUDIO_CURSOR_EVENT = "studio-cursor-setting-change";

const TEXT_INPUT_SELECTOR =
  'input[type="text"], input[type="search"], input[type="email"], input[type="password"], input[type="number"], textarea, [contenteditable="true"]';

const CLICKABLE_SELECTOR =
  'a, button, [role="button"], select, label[for], .cursor-pointer';

export function getStudioCursorEnabled(): boolean {
  if (typeof window === "undefined") return true;
  const saved = window.localStorage.getItem(STUDIO_CURSOR_STORAGE_KEY);
  return saved === null ? true : saved === "true";
}

export function setStudioCursorEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(
    STUDIO_CURSOR_STORAGE_KEY,
    enabled ? "true" : "false"
  );
  window.dispatchEvent(
    new CustomEvent(STUDIO_CURSOR_EVENT, { detail: { enabled } })
  );
}

/**
 * Zero-lag Direct-DOM Custom Studio Cursor:
 * - No React state updates on mousemove; no spring lag on the dart.
 * - Pitch-black notched dart with crisp white outline anchored so tip (3, 3) sits at exact (0, 0).
 * - Soft 50x50 borderless radial circular shade centered behind the dart body (zero border/ring).
 */
export function StudioCustomCursor() {
  const cursorRef = React.useRef<HTMLDivElement>(null);
  const innerRef = React.useRef<HTMLDivElement>(null);
  const shadeRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const html = document.documentElement;
    let settingEnabled = getStudioCursorEnabled();
    let isHoveringClickable = false;
    let isPressed = false;
    let isVisible = false;

    const applyInnerTransform = () => {
      if (innerRef.current) {
        innerRef.current.style.transform = isPressed
          ? "scale(0.92)"
          : "scale(1)";
      }
      if (shadeRef.current) {
        const scale = isPressed ? 0.92 : isHoveringClickable ? 1.18 : 1;
        shadeRef.current.style.transform = `translate(-50%, -50%) scale(${scale})`;
        shadeRef.current.style.opacity = isHoveringClickable ? "1" : "0.86";
      }
    };

    const setCursorOpacity = (val: "0" | "1") => {
      if (cursorRef.current) {
        cursorRef.current.style.opacity = val;
      }
    };

    const syncHtmlClass = () => {
      if (settingEnabled) {
        html.classList.add("studio-cursor-enabled");
      } else {
        html.classList.remove("studio-cursor-enabled");
        isVisible = false;
        setCursorOpacity("0");
      }
    };

    // Run immediately on app mount whenever Custom Studio Cursor is ON (default: true)
    syncHtmlClass();

    const handlePointerMove = (e: PointerEvent) => {
      if (!settingEnabled) return;

      if (e.pointerType !== "mouse") {
        html.classList.remove("studio-cursor-enabled");
        isVisible = false;
        setCursorOpacity("0");
        return;
      }

      if (!html.classList.contains("studio-cursor-enabled")) {
        html.classList.add("studio-cursor-enabled");
      }

      if (cursorRef.current) {
        cursorRef.current.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0)`;
      }

      const target = e.target as HTMLElement | null;
      const inTextInput = Boolean(target?.closest(TEXT_INPUT_SELECTOR));
      if (inTextInput) {
        isVisible = false;
        setCursorOpacity("0");
        return;
      }

      if (!isVisible) {
        isVisible = true;
        setCursorOpacity("1");
      }

      const clickable = Boolean(target?.closest(CLICKABLE_SELECTOR));
      if (clickable !== isHoveringClickable) {
        isHoveringClickable = clickable;
        applyInnerTransform();
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (!settingEnabled || e.pointerType !== "mouse") return;
      isPressed = true;
      applyInnerTransform();
    };

    const handlePointerUp = () => {
      if (!isPressed) return;
      isPressed = false;
      applyInnerTransform();
    };

    const handleHide = () => {
      isVisible = false;
      isPressed = false;
      isHoveringClickable = false;
      setCursorOpacity("0");
      applyInnerTransform();
    };

    const handleSettingChange = (e: Event) => {
      const custom = e as CustomEvent<{ enabled?: boolean }>;
      settingEnabled =
        typeof custom.detail?.enabled === "boolean"
          ? custom.detail.enabled
          : getStudioCursorEnabled();
      syncHtmlClass();
    };

    window.addEventListener("pointermove", handlePointerMove, {
      passive: true,
    });
    window.addEventListener("pointerdown", handlePointerDown, {
      passive: true,
    });
    window.addEventListener("pointerup", handlePointerUp, { passive: true });
    window.addEventListener("blur", handleHide);
    document.addEventListener("mouseleave", handleHide);
    window.addEventListener(STUDIO_CURSOR_EVENT, handleSettingChange);

    return () => {
      html.classList.remove("studio-cursor-enabled");
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("blur", handleHide);
      document.removeEventListener("mouseleave", handleHide);
      window.removeEventListener(STUDIO_CURSOR_EVENT, handleSettingChange);
    };
  }, []);

  return (
    <div
      ref={cursorRef}
      aria-hidden="true"
      style={{
        opacity: 0,
        transform: "translate3d(-100px, -100px, 0)",
        transition: "opacity 120ms ease-out",
      }}
      className="pointer-events-none fixed left-0 top-0 z-[2147483647] will-change-transform"
    >
      <div
        ref={innerRef}
        style={{
          position: "relative",
          transformOrigin: "0px 0px",
          transition: "transform 110ms ease-out",
        }}
      >
        {/* Soft Borderless Circular Shade (50x50 centered behind dart body — ZERO border/ring) */}
        <div
          ref={shadeRef}
          style={{
            position: "absolute",
            left: "9px",
            top: "9px",
            width: "50px",
            height: "50px",
            borderRadius: "9999px",
            border: "none",
            outline: "none",
            transform: "translate(-50%, -50%) scale(1)",
            opacity: 0.86,
            background:
              "radial-gradient(circle, rgba(226, 232, 240, 0.36) 0%, rgba(148, 163, 184, 0.20) 38%, rgba(148, 163, 184, 0.06) 62%, rgba(15, 23, 42, 0) 76%)",
            filter: "blur(2.5px)",
            transition: "transform 160ms ease-out, opacity 120ms ease-out",
            pointerEvents: "none",
          }}
        />

        {/* Crisp Notched Black-and-White Dart SVG — tip at (3, 3) offset by (-3, -3) = exact (0, 0) */}
        <svg
          width="26"
          height="26"
          viewBox="0 0 26 26"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          style={{
            position: "absolute",
            left: "-3px",
            top: "-3px",
            display: "block",
            filter: "drop-shadow(0 1.5px 4px rgba(0, 0, 0, 0.5))",
          }}
        >
          <path
            d="M3 3L21 10.2L12.9 12.9L10.2 21L3 3Z"
            fill="#090D16"
            stroke="#FFFFFF"
            strokeWidth="1.9"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </svg>
      </div>
    </div>
  );
}

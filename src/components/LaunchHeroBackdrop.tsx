"use client";

import * as React from "react";

interface LaunchHeroBackdropProps {
  hasHeroVideo: boolean;
  hasHeroWebm: boolean;
}

export function LaunchHeroBackdrop({
  hasHeroVideo,
  hasHeroWebm,
}: LaunchHeroBackdropProps) {
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const [reducedMotion, setReducedMotion] = React.useState(false);
  const [videoFailed, setVideoFailed] = React.useState(false);

  React.useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const showVideo = hasHeroVideo && !reducedMotion && !videoFailed;

  // Pause background video when browser tab is hidden to keep GPU usage quiet
  React.useEffect(() => {
    if (!showVideo) return;
    const onVisibilityChange = () => {
      const vid = videoRef.current;
      if (!vid) return;
      if (document.hidden) {
        vid.pause();
      } else {
        vid.play().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [showVideo]);

  return (
    <>
      {showVideo ? (
        <video
          ref={videoRef}
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          poster="/hero/launch-backdrop.jpg"
          aria-hidden="true"
          onError={() => setVideoFailed(true)}
          className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover object-center opacity-95"
        >
          {hasHeroWebm && (
            <source src="/hero/launch-backdrop.webm" type="video/webm" />
          )}
          <source src="/hero/launch-backdrop.mp4" type="video/mp4" />
        </video>
      ) : (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/hero/launch-backdrop.jpg"
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover object-center opacity-95"
          />
          {!reducedMotion && (
            <div
              aria-hidden="true"
              className="hero-mist-drift pointer-events-none absolute inset-0 opacity-60 will-change-transform"
              style={{
                background:
                  "radial-gradient(ellipse 55% 42% at 50% 62%, rgba(96, 165, 250, 0.22) 0%, rgba(30, 64, 175, 0.1) 48%, transparent 74%)",
              }}
            />
          )}
        </>
      )}

      {/* 1. Top-to-Bottom Seamless Mask fading cleanly into #07090F */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "linear-gradient(to bottom, rgba(4, 11, 28, 0.45) 0%, transparent 55%, #07090F 100%)",
        }}
      />

      {/* 2. Subtle Center Radial Contrast Shield behind title & upload card */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse at 50% 45%, rgba(6, 11, 24, 0.28) 0%, transparent 65%)",
        }}
      />
    </>
  );
}

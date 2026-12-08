"use client";
import { useRef, useCallback } from "react";

// 3D mouse-tracking tilt card. Neon glow + sheen driven by CSS vars.
export default function TiltCard({
  children,
  className = "",
  maxTilt = 8,
  onClick,
}: {
  children: React.ReactNode;
  className?: string;
  maxTilt?: number;
  onClick?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  const onMove = useCallback((e: React.MouseEvent) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    const rx = (py - 0.5) * -2 * maxTilt;
    const ry = (px - 0.5) * 2 * maxTilt;
    el.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) translateZ(0)`;
    el.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
    el.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
    el.style.setProperty("--sheen-x", `${px < 0.5 ? "-120%" : "120%"}`);
  }, [maxTilt]);

  const onLeave = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.transform = "rotateX(0deg) rotateY(0deg)";
  }, []);

  return (
    <div className="tilt-wrap">
      <div ref={ref} className={`tilt ${className}`} onMouseMove={onMove} onMouseLeave={onLeave} onClick={onClick}>
        <div className="tilt-sheen" />
        {children}
      </div>
    </div>
  );
}

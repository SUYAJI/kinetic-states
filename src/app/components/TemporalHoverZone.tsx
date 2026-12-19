import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { usePrefersReducedMotion } from "../usePrefersReducedMotion";
import { kineticImage } from "../imagery";

export function TemporalHoverZone() {
  const [hovered, setHovered] = useState(false);
  const [progress, setProgress] = useState(0);
  const [activated, setActivated] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const reduceMotion = usePrefersReducedMotion();
  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };
  const start = () => {
    stop();
    setHovered(true);
    setProgress(0);
    setActivated(false);
    if (reduceMotion) {
      setProgress(100);
      setActivated(true);
      return;
    }
    let value = 0;
    timer.current = setInterval(() => {
      value += 5;
      setProgress(value);
      if (value >= 100) {
        stop();
        setActivated(true);
      }
    }, 50);
  };
  const end = () => {
    stop();
    setHovered(false);
    setProgress(0);
    setActivated(false);
  };
  const activate = () => {
    stop();
    setHovered(true);
    setProgress(100);
    setActivated(true);
  };
  const endPointerHover = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!event.currentTarget.matches(":focus")) end();
  };
  useEffect(() => stop, []);
  return (
    <section
      className="relative w-full aspect-square overflow-hidden border border-[#222] bg-[#0A0A0A] flex items-center justify-center group"
      aria-labelledby="temporal-hover-title"
    >
      <div className="absolute top-0 left-0 p-6 pointer-events-none z-30">
        <h3
          id="temporal-hover-title"
          className="text-[11px] font-mono text-white/90 uppercase tracking-[0.2em] mb-3"
        >
          09: Temporal Hover
        </h3>
        <p className="text-[10px] font-mono text-white/40 max-w-[240px] uppercase leading-relaxed tracking-wider">
          Fills up while you hover and activates once it's full, telling a real
          hover from a pass-by.
        </p>
      </div>
      <motion.button
        type="button"
        aria-label="Hold focus, hover, or activate to start temporal hover"
        className="relative w-40 h-40 flex items-center justify-center rounded-full border border-white/20 bg-white/5 z-10"
        onPointerEnter={start}
        onPointerLeave={endPointerHover}
        onFocus={start}
        onBlur={end}
        onClick={activate}
        animate={{
          scale: activated ? 1.4 : hovered ? 1.05 : 1,
          borderColor: activated
            ? "rgba(255,255,255,1)"
            : "rgba(255,255,255,0.2)",
        }}
        transition={{ duration: reduceMotion ? 0 : 0.4 }}
      >
        <svg
          className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none"
          viewBox="0 0 100 100"
        >
          <circle
            cx="50"
            cy="50"
            r="48"
            fill="none"
            stroke="white"
            strokeWidth="4"
            strokeDasharray="301"
            strokeDashoffset={301 - (301 * progress) / 100}
            className="opacity-80"
          />
        </svg>
        <img
          src={kineticImage(400)}
          alt=""
          className="w-24 h-24 rounded-full object-cover hue-rotate-[-90deg] saturate-[3] mix-blend-screen"
        />
        <span className="absolute font-mono text-[10px] tracking-[.3em] font-bold z-20 mix-blend-difference text-white">
          {activated
            ? "LOCKED"
            : hovered
              ? `${Math.floor(progress)}%`
              : "DWELL"}
        </span>
      </motion.button>
    </section>
  );
}

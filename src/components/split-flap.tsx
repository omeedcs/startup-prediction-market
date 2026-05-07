"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Split-flap (Solari board) display.
 *
 * Renders a string of fixed-width "flap" cells. When the value changes,
 * each character whose previous value differs runs the card-flip animation:
 *   - The old character is on the front of a card, sitting on a hinge at
 *     the horizontal midline
 *   - The card rotates -180deg on X. The hidden back face shows the new
 *     character right-side-up, so by the time the rotation completes
 *     the new char is in place
 *   - Characters that change are staggered by ~40ms so we get the
 *     classic clack-clack-clack cascade left to right
 *
 * Pass `value` as a string. To animate counts, format the number first
 * (e.g. v.toLocaleString()).
 */

type Props = {
  value: string;
  className?: string;
  /** width per character in em (defaults to 0.65em) */
  charWidth?: number;
  /** stagger delay between adjacent char animations, ms */
  stagger?: number;
};

const FLIP_DURATION_MS = 440;

export function SplitFlap({ value, className, charWidth = 0.65, stagger = 40 }: Props) {
  const [chars, setChars] = useState<string[]>(() => value.split(""));
  const [flipKeys, setFlipKeys] = useState<number[]>(() => value.split("").map(() => 0));
  const prevRef = useRef<string[]>(value.split(""));

  useEffect(() => {
    const next = value.split("");
    const prev = prevRef.current;

    // Reconcile lengths: if the new value is shorter or longer, just
    // re-render. We only animate when the character at position i differs.
    setChars(next);

    if (next.length !== prev.length) {
      setFlipKeys(next.map((_, i) => Date.now() + i));
      prevRef.current = next;
      return;
    }

    setFlipKeys((curr) =>
      next.map((c, i) => (c !== prev[i] ? Date.now() + i : (curr[i] ?? 0))),
    );
    prevRef.current = next;
  }, [value]);

  return (
    <span className={`split-flap ${className ?? ""}`}>
      {chars.map((c, i) => (
        <FlapChar
          key={`${i}-${flipKeys[i]}`}
          char={c}
          width={charWidth}
          delayMs={i * stagger}
          prev={prevRef.current[i] !== c ? findPreviousChar(c, prevRef.current[i] ?? c) : c}
        />
      ))}
    </span>
  );
}

function findPreviousChar(current: string, prev: string): string {
  // For the back/front display we just want SOME old face. If prev is
  // the same as current (initial render) just show current.
  return prev || current;
}

type FlapCharProps = {
  char: string;
  width: number;
  delayMs: number;
  prev: string;
};

function FlapChar({ char, width, delayMs, prev }: FlapCharProps) {
  const isFlipping = char !== prev;
  return (
    <span
      className={`split-flap-char ${isFlipping ? "flipping" : ""}`}
      style={{
        width: `${width}em`,
        animationDelay: `${delayMs}ms`,
      }}
    >
      <span className="flap-static-bg" aria-hidden>
        {/* The "background" face. When idle, shows the current char. */}
        {char}
      </span>
      {isFlipping && (
        <span
          className="flap-card"
          style={{
            animationDelay: `${delayMs}ms`,
            animationDuration: `${FLIP_DURATION_MS}ms`,
          }}
          aria-hidden
        >
          <span className="flap-card-front">{prev}</span>
          <span className="flap-card-back">{char}</span>
        </span>
      )}
      <span className="sr-only">{char}</span>
    </span>
  );
}

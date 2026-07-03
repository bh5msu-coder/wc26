"use client";

import * as React from "react";
import { useFormStatus } from "react-dom";

/**
 * Submit button for server-action <form>s: disables itself and shows a
 * spinner while the action is pending, so taps always get feedback.
 */
export function SubmitButton({
  children, pendingLabel, className, style,
}: {
  children: React.ReactNode;
  pendingLabel?: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-busy={pending} className={className} style={style}>
      {pending ? (
        <>
          <span className="h-3.5 w-3.5 animate-spin-slow rounded-full" style={{ border: "2px solid currentColor", borderTopColor: "transparent", opacity: 0.7 }} />
          {pendingLabel ?? "Working…"}
        </>
      ) : (
        children
      )}
    </button>
  );
}

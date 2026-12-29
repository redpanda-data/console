import { type ReactNode, Suspense, ViewTransition } from 'react';
import './loading-boundary.css';

/**
 * Fades the fallback out when lazy content arrives. The transition wraps only the fallback, because one around the
 * content also runs on every deferred update inside it, and React ignores clicks while it captures the old frame.
 */
export function LoadingBoundary({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  return (
    <Suspense
      fallback={
        <ViewTransition default="none" exit="console-content-reveal">
          {fallback}
        </ViewTransition>
      }
    >
      {children}
    </Suspense>
  );
}

'use client';

import { lazy, type ReactNode, Suspense, useEffect, useRef, useState } from 'react';

import { useBooleanFlagValue } from '../../../custom-feature-flag-provider';
import { NullFallbackBoundary } from '../../misc/null-fallback-boundary';
import { useInheritedDirection } from '../lib/use-inherited-direction';
import { PortalContainerProvider } from '../lib/use-portal-container';
import { DirectionProvider } from './direction-provider';

const WebMcpControls = lazy(() => import('./webmcp-controls'));

export function ConsoleWebMcp({ enabled, children }: { enabled: boolean; children?: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const direction = useInheritedDirection(root);
  const allowed = useBooleanFlagValue('enableUiAgentTools', true);
  const active = enabled && allowed;
  const [container, setContainer] = useState<HTMLElement>();
  const [requested, setRequested] = useState(false);

  // Keep the same operation lease on a quick disable/re-enable without remounting the application.
  useEffect(() => {
    if (active && 'modelContext' in document) setRequested(true);
  }, [active]);

  return (
    <DirectionProvider direction={direction}>
      <div className="contents" data-console-agent-root="true" ref={root}>
        <PortalContainerProvider value={active ? container : undefined}>
          {children}
          {requested ? (
            <NullFallbackBoundary>
              <Suspense fallback={null}>
                <WebMcpControls enabled={active} registered={!!container} root={root} setContainer={setContainer} />
              </Suspense>
            </NullFallbackBoundary>
          ) : null}
        </PortalContainerProvider>
      </div>
    </DirectionProvider>
  );
}

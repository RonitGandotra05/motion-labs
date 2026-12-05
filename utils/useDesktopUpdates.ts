import { useEffect, useState } from 'react';

export function useDesktopUpdates() {
  const [state, setState] = useState<DesktopUpdateState>();
  const bridge = window.motionLabsDesktop?.updates;
  useEffect(() => {
    if (!bridge) return;
    let active = true;
    let received = false;
    const unsubscribe = bridge.subscribe(snapshot => { received = true; if (active) setState(snapshot); });
    void bridge.get().then(snapshot => { if (active && !received) setState(snapshot); }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, [bridge]);
  return { bridge, state };
}
